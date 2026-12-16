// src/rag/userDocsStore.ts
//
// PostgreSQL + pgvector store for the chunks of documents uploaded by users
// (private RAG). Replaces the Chroma collection "tripmind_user_docs".
// Table: user_document_chunks (see script_sql/004_vector_store.sql).
//
// - The chunk text is stored ENCRYPTED (see utils/textCrypto.ts).
// - Every query filters by user_id, so a user never reads or deletes
//   another user's chunks.
// - Expiry lives only in user_documents.expires_at: searches join that table.
// - Deleting a user_documents row deletes its chunks (ON DELETE CASCADE), so
//   deleteDocumentChunks is only needed to roll back a failed upload.
//
// Every function takes an optional `db` (defaults to the shared pool) so unit
// tests can pass a fake one without a real connection.

import { pool } from "../db";
import { logStep } from "../utils/logger";

export interface EncryptedChunk {
  index: number;
  vector: number[];
  encryptedContent: string;
}

export interface StoredUserChunk {
  documentId: string;
  encryptedContent: string;
  filename: string;
  distance: number;
}

export interface QueryResultLike {
  rows: any[];
  rowCount?: number | null;
}

export interface Queryable {
  query(text: string, params?: any[]): Promise<QueryResultLike>;
}

export interface TransactionalDb {
  connect(): Promise<Queryable & { release(): void }>;
}

// Rows per INSERT statement. Each 3072-dim vector is ~60 KB as text, so
// batching keeps statements small while avoiding one round trip per chunk.
export const INSERT_BATCH_SIZE = 25;

/** pgvector text literal: "[0.1,0.2,...]". Cast with ::vector in SQL. */
export function toVectorLiteral(vector: number[]): string {
  if (vector.length === 0 || vector.some((v) => !Number.isFinite(v))) {
    throw new Error("Invalid embedding: empty or non-finite values");
  }
  return `[${vector.join(",")}]`;
}

/**
 * Builds one multi-row INSERT for a batch of chunks of the same document.
 * `skipExisting` adds ON CONFLICT DO NOTHING (used by the Chroma copy script
 * so it can be re-run).
 */
export function buildInsertChunksQuery(
  userId: string,
  documentId: string,
  chunks: EncryptedChunk[],
  skipExisting = false,
): { text: string; values: unknown[] } {
  const values: unknown[] = [];
  const rows = chunks.map((c) => {
    const base = values.length;
    values.push(documentId, c.index, userId, c.encryptedContent, toVectorLiteral(c.vector));
    return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}::vector)`;
  });
  const text =
    `INSERT INTO user_document_chunks (document_id, chunk_index, user_id, encrypted_content, embedding) VALUES ` +
    rows.join(", ") +
    (skipExisting ? " ON CONFLICT (document_id, chunk_index) DO NOTHING" : "");
  return { text, values };
}

/**
 * Stores the (already encrypted) chunks of a document in one transaction:
 * either all chunks are stored or none.
 */
export async function addDocumentChunks(
  userId: string,
  documentId: string,
  chunks: EncryptedChunk[],
  db: TransactionalDb = pool,
): Promise<void> {
  if (chunks.length === 0) return;

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    for (let i = 0; i < chunks.length; i += INSERT_BATCH_SIZE) {
      const { text, values } = buildInsertChunksQuery(
        userId,
        documentId,
        chunks.slice(i, i + INSERT_BATCH_SIZE),
      );
      await client.query(text, values);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  logStep("rag:userDocsStore", "Chunks stored", { documentId, chunks: chunks.length });
}

/**
 * Deletes every chunk of a document, scoped by owner so a known documentId
 * cannot be used to delete another user's chunks.
 */
export async function deleteDocumentChunks(
  userId: string,
  documentId: string,
  db: Queryable = pool,
): Promise<void> {
  await db.query(
    `DELETE FROM user_document_chunks WHERE document_id = $1 AND user_id = $2`,
    [documentId, userId],
  );
  logStep("rag:userDocsStore", "Chunks deleted", { documentId });
}

export const SEARCH_USER_CHUNKS_SQL = `
  SELECT c.document_id, c.encrypted_content, d.filename,
         c.embedding <=> $1::vector AS distance
  FROM user_document_chunks c
  JOIN user_documents d ON d.id = c.document_id
  WHERE c.user_id = $2
    AND d.user_id = $2
    AND d.expires_at > now()
  ORDER BY distance
  LIMIT $3`;

/**
 * Nearest chunks (cosine distance) among the user's own, unexpired documents.
 * Returns encrypted text: the caller decrypts only what it uses.
 */
export async function searchUserChunks(
  userId: string,
  queryVector: number[],
  limit: number,
  db: Queryable = pool,
): Promise<StoredUserChunk[]> {
  const result = await db.query(SEARCH_USER_CHUNKS_SQL, [
    toVectorLiteral(queryVector),
    userId,
    limit,
  ]);
  return result.rows.map((row) => ({
    documentId: row.document_id,
    encryptedContent: row.encrypted_content,
    filename: row.filename,
    distance: Number(row.distance),
  }));
}
