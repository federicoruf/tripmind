// src/rag/copyChromaToPg.ts
//
// TEMPORARY one-off script: copies the existing chunks from Chroma into
// PostgreSQL + pgvector, so users keep the documents they uploaded before
// the switch. Chroma Cloud stops serving reads on 2026-12-22, so it must run
// in production before that date.
//
//   npm run copy:chroma        (dev, backend/.env)
//   npm run copy:chroma:prod   (production, backend/.env.production)
//
// - tripmind_user_docs -> user_document_chunks. Text is copied still
//   encrypted and vectors are copied as they are: nothing is decrypted or
//   re-embedded.
// - tripmind_guides -> guide_chunks, so production has guides even before
//   `npm run ingest:prod`.
// - Chunks of missing or expired documents, and ids that do not match
//   `<uuid>-<int>`, are skipped (orphans would also violate the FK).
// - Safe to re-run: every insert uses ON CONFLICT DO NOTHING.
// - Logs only counts, never chunk text or ids.
//
// Remove this file (with chromaClient.ts, the chromadb dependency and the
// CHROMA_* variables) once the production copy is done.

import { type EmbeddingFunction } from "chromadb";
import { getChromaClient } from "./chromaClient";
import { buildInsertChunksQuery, toVectorLiteral, type EncryptedChunk } from "./userDocsStore";
import { pool } from "../db";
import { logStep } from "../utils/logger";

const USER_DOCS_COLLECTION = "tripmind_user_docs";
const GUIDES_COLLECTION = "tripmind_guides";

// Each 3072-dim vector is ~60 KB as JSON, so pages stay at a few MB.
const PAGE_SIZE = 100;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class NoopEmbeddingFunction implements EmbeddingFunction {
  async generate(_texts: string[]): Promise<number[][]> {
    throw new Error("Must not be called: vectors are copied, not generated.");
  }
}

/**
 * Parses a private chunk id from Chroma (`<documentId>-<chunkIndex>`).
 * The document id is a UUID (it contains hyphens), so the split is on the
 * last hyphen. Returns null for any id that does not match exactly.
 */
export function parseChunkId(id: string): { documentId: string; chunkIndex: number } | null {
  const cut = id.lastIndexOf("-");
  if (cut <= 0) return null;

  const documentId = id.slice(0, cut);
  const indexText = id.slice(cut + 1);
  if (!UUID_RE.test(documentId) || !/^\d+$/.test(indexText)) return null;

  const chunkIndex = Number(indexText);
  if (!Number.isSafeInteger(chunkIndex)) return null;

  return { documentId, chunkIndex };
}

async function getCollection(name: string) {
  return getChromaClient().getCollection({
    name,
    embeddingFunction: new NoopEmbeddingFunction(),
  });
}

/** Owner of every existing, unexpired document: id -> user_id. */
async function loadLiveDocumentOwners(): Promise<Map<string, string>> {
  const result = await pool.query<{ id: string; user_id: string }>(
    `SELECT id, user_id FROM user_documents WHERE expires_at > now()`,
  );
  return new Map(result.rows.map((row) => [row.id, row.user_id]));
}

async function copyUserDocs() {
  const owners = await loadLiveDocumentOwners();
  const collection = await getCollection(USER_DOCS_COLLECTION);
  let read = 0;
  let copied = 0;
  let skipped = 0;

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await collection.get({
      limit: PAGE_SIZE,
      offset,
      include: ["embeddings", "documents", "metadatas"],
    });
    if (page.ids.length === 0) break;
    read += page.ids.length;

    // Group the page's chunks by document so each INSERT has one owner.
    const byDocument = new Map<string, { userId: string; chunks: EncryptedChunk[] }>();

    page.ids.forEach((id, i) => {
      const parsed = parseChunkId(id);
      const owner = parsed ? owners.get(parsed.documentId) : undefined;
      const metadataUserId = page.metadatas[i]?.user_id;
      const encryptedContent = page.documents[i];
      const vector = page.embeddings[i];

      // Skip malformed ids, missing/expired documents, owner mismatches and
      // incomplete records.
      if (
        !parsed ||
        !owner ||
        metadataUserId !== owner ||
        !encryptedContent ||
        !vector ||
        vector.length === 0
      ) {
        skipped++;
        return;
      }

      const group = byDocument.get(parsed.documentId) ?? { userId: owner, chunks: [] };
      group.chunks.push({ index: parsed.chunkIndex, vector: Array.from(vector), encryptedContent });
      byDocument.set(parsed.documentId, group);
    });

    for (const [documentId, { userId, chunks }] of byDocument) {
      const { text, values } = buildInsertChunksQuery(userId, documentId, chunks, true);
      const result = await pool.query(text, values);
      copied += result.rowCount ?? 0;
    }

    if (page.ids.length < PAGE_SIZE) break;
  }

  logStep("rag:copyChromaToPg", "User document chunks", { read, copied, skipped });
}

const INSERT_GUIDE_CHUNK_SQL = `
  INSERT INTO guide_chunks (id, source, content, embedding)
  VALUES ($1, $2, $3, $4::vector)
  ON CONFLICT (id) DO NOTHING`;

async function copyGuides() {
  const collection = await getCollection(GUIDES_COLLECTION);
  let read = 0;
  let copied = 0;
  let skipped = 0;

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await collection.get({
      limit: PAGE_SIZE,
      offset,
      include: ["embeddings", "documents", "metadatas"],
    });
    if (page.ids.length === 0) break;
    read += page.ids.length;

    for (let i = 0; i < page.ids.length; i++) {
      const source = page.metadatas[i]?.source;
      const content = page.documents[i];
      const vector = page.embeddings[i];
      if (typeof source !== "string" || !content || !vector || vector.length === 0) {
        skipped++;
        continue;
      }
      const result = await pool.query(INSERT_GUIDE_CHUNK_SQL, [
        page.ids[i],
        source,
        content,
        toVectorLiteral(Array.from(vector)),
      ]);
      copied += result.rowCount ?? 0;
    }

    if (page.ids.length < PAGE_SIZE) break;
  }

  logStep("rag:copyChromaToPg", "Guide chunks", { read, copied, skipped });
}

async function main() {
  await copyUserDocs();
  await copyGuides();
  logStep("rag:copyChromaToPg", "Copy complete");
}

// Only run when executed as a script, not when imported by the tests.
if (require.main === module) {
  main()
    .catch((err) => {
      console.error("Copy failed:", err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
