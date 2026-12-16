// src/rag/ingest.ts
//
// Loads the public travel guides from src/rag/docs/ into the guide_chunks
// table (PostgreSQL + pgvector). Safe to re-run: chunks are upserted by id
// (`${file}-${chunkIndex}`), so a second run updates rows instead of
// duplicating them.
import path from "path";
import fs from "fs/promises";
import { extractText } from "./extract.js";
import { chunkText } from "./chunk.js";
import { embed } from "./embed.js";
import { toVectorLiteral } from "./userDocsStore.js";
import { pool } from "../db";
import { logStep } from "../utils/logger.js";

const DOCS_DIR = path.resolve("src/rag/docs");

const UPSERT_GUIDE_CHUNK_SQL = `
  INSERT INTO guide_chunks (id, source, content, embedding)
  VALUES ($1, $2, $3, $4::vector)
  ON CONFLICT (id) DO UPDATE
  SET source = EXCLUDED.source,
      content = EXCLUDED.content,
      embedding = EXCLUDED.embedding`;

async function ingest() {
  const files = await fs.readdir(DOCS_DIR);

  for (const file of files) {
    const filePath = path.join(DOCS_DIR, file);
    const rawText = await extractText(filePath);
    const chunks = chunkText(rawText, file);

    logStep("rag:ingest", `Procesando ${file}`, { chunks: chunks.length });

    for (const chunk of chunks) {
      const vector = await embed(chunk.content, "RETRIEVAL_DOCUMENT");
      await pool.query(UPSERT_GUIDE_CHUNK_SQL, [
        `${file}-${chunk.index}`,
        chunk.source,
        chunk.content,
        toVectorLiteral(vector),
      ]);
    }
  }

  logStep("rag:ingest", "Ingesta completa");
}

ingest()
  .catch((err) => {
    console.error("Ingest failed:", err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
