# Tasks

## 1. Database

- [x] 1.1 Create `backend/script_sql/004_vector_store.sql` (`CREATE EXTENSION IF NOT EXISTS vector`, `guide_chunks`, `user_document_chunks` with FK `ON DELETE CASCADE` to `user_documents`, index on `user_document_chunks(user_id)`, all `IF NOT EXISTS`, header comment in English) as in design Decision 1; run `npm run db:migrate:dev` from `backend/` (or the migration-checker agent) and verify both tables exist in dev and a second run applies nothing
- [x] 1.2 Update `documentation/data.model.md` (replace "Vector Model (Chroma)" with the two tables, cascade, expiry via join, real FK; update "Cross-Store Relationships", retention and the integrity table) following `documentation/document-standards.md`; verify no remaining "Chroma" mention describes runtime storage

## 2. Private document store (uploads work again)

- [x] 2.1 Create `backend/src/rag/userDocsStore.ts` with `toVectorLiteral`, `addDocumentChunks(userId, documentId, chunks, db?)` (one transaction, rollback on error), `deleteDocumentChunks(userId, documentId, db?)` and `searchUserChunks(userId, queryVector, limit, db?)` (join `user_documents`, `user_id` on both tables, `expires_at > now()`, returns encrypted text, document id, filename and distance) as in design Decisions 2, 4 and 5; verify `npx tsc --noEmit` passes
- [x] 2.2 Create `backend/src/rag/userDocsStore.test.ts` with a fake `db` (no real connection, per `documentation/testing-standards.md`): vector literal format; all chunks inserted in one transaction with COMMIT; ROLLBACK and rethrow when an insert fails; delete query scoped by `user_id` and `document_id`; search query contains the `user_id` and `expires_at` predicates and passes the limit; empty chunk list makes no query; verify `npm test` passes
- [x] 2.3 Switch `backend/src/services/userDocuments.ts` to `userDocsStore` (drop the `expiresAt` argument, update header comments); verify `npm test` and `npx tsc --noEmit` pass and a manual upload of `backend/src/rag/docs/guia-lisboa.md` returns success with `chunk_count` rows in `user_document_chunks` whose `encrypted_content` is not plaintext
- [x] 2.4 In `backend/src/routes/documents.ts` and `backend/src/services/cleanupExpiredDocuments.ts`, stop calling `deleteDocumentChunks` and rely on the FK cascade (design Decision 6); update their comments; verify `npm test` and `npx tsc --noEmit` pass and a manual DELETE `/api/documents/:id` leaves no rows in `user_document_chunks` for that document
- [x] 2.5 Delete `backend/src/rag/userDocsChroma.ts` and verify `grep -rn "userDocsChroma" backend/src` returns nothing and `npm run build` passes
- [x] 2.6 Update `documentation/backend-standards.md` (vector storage = PostgreSQL + pgvector; replace the "delete vectors before metadata" rules with the cascade rule; isolation by `user_id` predicates); verify the document no longer prescribes Chroma

## 3. Retrieval on Postgres

- [x] 3.1 Rewrite `backend/src/rag/retrieveUserDocs.ts` on `searchUserChunks` (keep decrypt-and-skip, `RetrievedChunk` shape, `Tu documento: <filename>` source, debug logs without content) and remove `getUserDocumentFilenames` from `backend/src/documents.ts`; verify `npm test` and `npx tsc --noEmit` pass and a manual Lisbon itinerary for the uploader shows a `Tu documento: guia-lisboa.md` source while another user's does not
- [x] 3.2 Rewrite `backend/src/rag/retrieve.ts` to query `guide_chunks` with `embedding <=> $1::vector` (optional `db` parameter, same threshold, dedup and debug logs) and remove its `chromadb` import; add a case to a new `backend/src/rag/retrieve.test.ts` with a fake `db` for threshold filtering, dedup and `topK`; verify `npm test` passes
- [x] 3.3 Update the Chroma comments in `backend/src/constans.ts` and `backend/src/services/promptBuilder.ts`, and the error text in `backend/src/services/promptBuilder.test.ts`; verify `npm test` passes

## 4. Guide ingestion

- [x] 4.1 Rewrite `backend/src/rag/ingest.ts` to upsert into `guide_chunks` (`ON CONFLICT (id) DO UPDATE`) and call `pool.end()` at the end (design Decision 7); run `npm run ingest` twice against dev and verify the `guide_chunks` row count is the same after both runs and a Lisbon itinerary logs guide distances ≤ 0.6 with `DEBUG_RAG=true`

## 5. Copy existing chunks from Chroma

- [x] 5.1 Create `backend/src/rag/copyChromaToPg.ts` (paged `collection.get`, skip missing/expired documents and malformed ids, parse `chunk_index` from the last hyphen, `ON CONFLICT DO NOTHING` for user chunks and guides, count-only logs, `pool.end()`) as in design Decision 8, with the id-parsing helper exported and covered in `backend/src/rag/copyChromaToPg.test.ts` (valid id, id without index, non-numeric index); verify `npm test` passes
- [x] 5.2 Add `copy:chroma` (`tsx --env-file=.env src/rag/copyChromaToPg.ts`) and `copy:chroma:prod` (`dotenv -e .env.production -- tsx src/rag/copyChromaToPg.ts`) to `backend/package.json`, and mark `CHROMA_*` in `backend/.env.example` as needed only by this script; run `npm run copy:chroma` twice against dev and verify the second run copies 0 new rows and an old document is retrieved in a manual itinerary
- [x] 5.3 Mark `backend/src/rag/chromaClient.ts` as temporary (comment) and verify `grep -rln "chromadb\|chromaClient" backend/src` lists only `chromaClient.ts` and `copyChromaToPg.ts`

## 6. Remaining docs and final checks

- [x] 6.1 Update `documentation/deployment.md` (no runtime Chroma; production steps migrate → copy → ingest → deploy before 2026-12-22; `CHROMA_*` only for the copy), `documentation/testing-standards.md`, `documentation/herramientas-ia.md` and `README.md`; verify `grep -rn "Chroma" documentation README.md` shows only historical or copy-script mentions
- [x] 6.2 Run the full suites (`cd backend && npm test && npm run build`; `cd frontend && npm test && npm run lint`) and verify all pass
- [x] 6.3 Manual end-to-end check in the browser: upload, list, generate a Lisbon itinerary with both guide and private sources, delete; verify each step works with no frontend change

## Workflow follow-up

- The user runs, before 2026-12-22: `npm run db:migrate:prod`, `npm run copy:chroma:prod`, `npm run ingest:prod`, then deploys the backend.
- Create a follow-up ticket to remove `chromadb`, `chromaClient.ts`, `copyChromaToPg.ts`, the `copy:chroma*` scripts and the `CHROMA_*` variables.
- Archive the change after the PR is merged.
