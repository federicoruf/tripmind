// src/rag/retrieveUserDocs.ts
//
// Semantic search over the user's private documents (private RAG), parallel
// to retrieveContext (which searches the public guides).
//
// The chunk text in user_document_chunks is encrypted (see
// services/userDocuments.ts); only the chunks returned for this query are
// decrypted, never the whole table.

import { embed } from "./embed.js";
import { searchUserChunks } from "./userDocsStore.js";
import { type RetrievedChunk } from "./retrieve";
import { decryptText } from "../utils/textCrypto";
import { logStep, previewTexto } from "../utils/logger";
import { DEFAULT_MAX_DISTANCE } from "../constans";

/**
 * Finds chunks of the user's own documents relevant to `query`. Returns the
 * same type as retrieveContext (RetrievedChunk) so promptBuilder can merge
 * both results without caring about their origin.
 *
 * The search isolates data per user and ignores expired documents, as a
 * second safeguard besides the cleanup job.
 */
export async function retrieveUserContext(
  userId: string,
  query: string,
  // queryVector: the query's embedding when the caller already computed it
  // (one embedding per request, shared with retrieveContext).
  options: { topK?: number; maxDistance?: number; queryVector?: number[] } = {},
): Promise<RetrievedChunk[]> {
  const { topK = 4, maxDistance = DEFAULT_MAX_DISTANCE } = options;

  const queryVector = options.queryVector ?? (await embed(query, "RETRIEVAL_QUERY"));

  // Owner and expiry filters are part of the SQL (see userDocsStore.ts), so
  // other users' chunks and expired documents never leave the database.
  const rows = await searchUserChunks(userId, queryVector, topK * 2);

  interface Candidato {
    content: string;
    distance: number;
    documentId: string;
    filename: string;
  }
  const candidatos: Candidato[] = [];

  for (const row of rows) {
    const { encryptedContent, distance, documentId, filename } = row;

    if (!encryptedContent || !documentId) continue;
    if (distance > maxDistance) continue;

    let content: string;
    try {
      content = decryptText(encryptedContent, userId).trim();
    } catch (err) {
      // Should only happen on data corruption or a master-key rotation without
      // migration; the chunk is skipped instead of failing the whole itinerary.
      logStep("rag:retrieveUserDocs", "No se pudo descifrar un fragmento, se descarta", {
        userId,
        documentId,
      });
      continue;
    }
    if (!content) continue;

    candidatos.push({ content, distance, documentId, filename });
    if (candidatos.length >= topK) break;
  }

  if (candidatos.length === 0) return [];

  // The filename comes from the same query (join with user_documents).
  const chunks: RetrievedChunk[] = candidatos.map((c) => ({
    content: c.content,
    distance: c.distance,
    source: `Tu documento: ${c.filename || "documento subido"}`,
  }));

  if (process.env.DEBUG_RAG === "true") {
    // Ojo: a propósito NO se loguea el contenido de estos fragmentos (son
    // privados del usuario), a diferencia de retrieveContext que sí muestra
    // preview de las guías públicas.
    logStep("rag:retrieveUserDocs", "Búsqueda en documentos de usuario resuelta", {
      userId,
      query: previewTexto(query),
      chunksRetenidos: chunks.length,
      documentosDistintos: new Set(candidatos.map((c) => c.documentId)).size,
    });
  }

  return chunks;
}