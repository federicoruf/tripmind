Jira: SCRUM-12

# Proposal

## Why

Chroma Cloud has been read-only since 2026-12-07, so every document upload fails with `ChromaClientError`. Reads stop on 2026-12-22, after which both the public travel guides and the users' private documents disappear from itinerary generation. The vector store must move to Postgres (Neon, pgvector), which the backend already uses for document metadata, before that date.

## What Changes

- Add a SQL migration that enables the `vector` extension and creates two tables: one for public guide chunks and one for private user-document chunks (encrypted text, linked to `user_documents` with `ON DELETE CASCADE`).
- Store and search private document chunks in Postgres instead of the Chroma `tripmind_user_docs` collection: upload, retrieval, user deletion and expiry cleanup.
- Store and search public guide chunks in Postgres instead of the Chroma `tripmind_guides` collection; `npm run ingest` loads guides into Postgres and is idempotent.
- Add a one-off script that copies the existing user-document chunks (vectors and already-encrypted text) and guide chunks from Chroma into Postgres, so users keep their uploaded documents. It must run in production before 2026-12-22.
- Remove every runtime use of `chromadb`; only the copy script keeps it.
- The HTTP API, the embedding model, chunking, encryption and the distance threshold do not change.

## Out of scope

- Removing the `chromadb` dependency, `chromaClient.ts`, the copy script and the `CHROMA_*` variables (follow-up after the production copy is done).
- Changing the embedding model or dimension, chunk size, or `DEFAULT_MAX_DISTANCE`.
- Approximate nearest-neighbour indexes (HNSW / IVFFlat).
- Any frontend change: upload, list and delete keep the same API contract.
- Running `npm run db:migrate:prod`, `ingest:prod` or the production copy; the user runs them manually.

## Capabilities

### New Capabilities
- `rag/vector-storage`: how public guide chunks and private user-document chunks are stored, searched, isolated per user, expired and deleted, and how existing chunks are preserved when the store changes.

### Modified Capabilities
None. No main spec covers the document vector store today.

## Impact

- **Database:** new migration `backend/script_sql/004_vector_store.sql` (pgvector extension, two tables).
- **Backend code:** `backend/src/rag/` (`userDocsChroma.ts` replaced by a Postgres store, `retrieve.ts`, `retrieveUserDocs.ts`, `ingest.ts`, new copy script), `backend/src/services/userDocuments.ts`, `backend/src/services/cleanupExpiredDocuments.ts`, `backend/src/routes/documents.ts`, `backend/package.json`, `backend/.env.example`.
- **APIs:** none changed.
- **Dependencies:** no new npm package; `chromadb` stays only for the copy script.
- **Operations:** production steps (migrate, ingest, copy) must run before 2026-12-22.
- **Affected documents in `documentation/`:** `data.model.md`, `backend-standards.md`, `deployment.md`, `testing-standards.md`, `herramientas-ia.md`; also the root `README.md`. `api-spec.yml` is not affected.
