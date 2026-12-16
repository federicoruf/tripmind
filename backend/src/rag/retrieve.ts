// src/rag/retrieve.ts
//
// Semantic search over the public travel guides, stored in the guide_chunks
// table (PostgreSQL + pgvector, see script_sql/004_vector_store.sql).
import { embed } from "./embed.js";
import { toVectorLiteral, type Queryable } from "./userDocsStore.js";
import { pool } from "../db";
import { logStep, previewTexto } from "../utils/logger";

// Maximum accepted cosine distance when the caller does not pass one
// (promptBuilder always passes DEFAULT_MAX_DISTANCE from constans.ts).
const DEFAULT_MAX_DISTANCE = 0.5;

export const SEARCH_GUIDE_CHUNKS_SQL = `
  SELECT content, source, embedding <=> $1::vector AS distance
  FROM guide_chunks
  ORDER BY distance
  LIMIT $2`;

export interface RetrievedChunk {
  content: string;
  source: string;
  distance: number;
}

export async function retrieveContext(
  query: string,
  // queryVector: the query's embedding when the caller already computed it
  // (one embedding per request, shared with retrieveUserContext).
  options: { topK?: number; maxDistance?: number; queryVector?: number[] } = {},
  db: Queryable = pool,
): Promise<RetrievedChunk[]> {
  const { topK = 4, maxDistance = DEFAULT_MAX_DISTANCE } = options;
  const queryVector = options.queryVector ?? (await embed(query, "RETRIEVAL_QUERY"));

  const result = await db.query(SEARCH_GUIDE_CHUNKS_SQL, [toVectorLiteral(queryVector), topK * 2]);
  const candidates = result.rows.map((row) => ({
    content: String(row.content ?? ""),
    source: (row.source as string) ?? "desconocido",
    distance: Number(row.distance),
  }));

  if (process.env.DEBUG_RAG === "true") {
    logStep("rag:retrieve", "Distancias crudas de los candidatos (antes de filtrar)", {
      maxDistance,
      candidatos: candidates.map((c) => ({
        source: c.source,
        distance: Number(c.distance.toFixed(4)),
      })),
    });
  }

  const seen = new Set<string>();
  const chunks: RetrievedChunk[] = [];

  for (const candidate of candidates) {
    const content = candidate.content.trim();
    const { distance, source } = candidate;

    if (!content) continue;

    // Similarity threshold
    if (distance > maxDistance) continue;

    // Exact dedup, normalizing whitespace
    const key = content.replace(/\s+/g, " ").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    chunks.push({ content, source, distance });

    if (chunks.length >= topK) break;
  }

  if (process.env.DEBUG_RAG === "true") {
    logStep("rag:retrieve", "Búsqueda semántica resuelta", {
      query: previewTexto(query),
      chunksRetenidos: chunks.length,
      candidatos: candidates.length,
    });
    chunks.forEach((c, i) =>
      logStep("rag:retrieve", `Chunk ${i}`, {
        fuente: c.source,
        distancia: Number(c.distance.toFixed(4)),
        preview: c.content.slice(0, 60),
      }),
    );
  }

  return chunks;
}