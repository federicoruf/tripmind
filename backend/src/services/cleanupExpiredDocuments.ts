// services/cleanupExpiredDocuments.ts
//
// Cleanup job: deletes user documents and itineraries whose `expires_at` has
// passed. Deleting a user_documents row also deletes its chunks
// (ON DELETE CASCADE on user_document_chunks), so no orphan vectors remain.
// If a delete fails, the row stays expired and the next run retries it.
//
// Solo se loguean contadores, nunca nombres de archivo ni contenido.

import { deleteDocumentById, listExpiredDocuments } from "../documents";
import { listExpiredItineraries, deleteItineraryById } from "./itineraryHistory";
import { logStep, logWarn } from "../utils/logger";

export interface CleanupResult {
  found: number;
  deleted: number;
  failed: number;
}

export async function cleanupExpiredDocuments(): Promise<CleanupResult> {
  const expiredDocs = await listExpiredDocuments();
  const expiredItineraries = await listExpiredItineraries();
  let deleted = 0;
  let failed = 0;

  // Limpiar documentos de usuario
  for (const { id } of expiredDocs) {
    try {
      await deleteDocumentById(id);
      deleted++;
    } catch (err) {
      failed++;
      // Solo el id del documento y el tipo de error; sin contenido.
      logWarn("services:cleanup", "No se pudo borrar un documento vencido", {
        documentId: id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Limpiar itinerarios
  for (const { id, userId } of expiredItineraries) {
    try {
      await deleteItineraryById(id);
      deleted++;
    } catch (err) {
      failed++;
      // Solo el id del itinerario y el tipo de error; sin contenido.
      logWarn("services:cleanup", "No se pudo borrar un itinerario vencido", {
        itineraryId: id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const result = { found: expiredDocs.length + expiredItineraries.length, deleted, failed };
  logStep("services:cleanup", "Limpieza de documentos e itinerarios vencidos finalizada", result);
  return result;
}
