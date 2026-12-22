# Design

## Context

See proposal.md (Why) for the motivation and specs/rag/vector-storage/spec.md for the required behaviour.

Current state (observed in code):
- `backend/src/rag/userDocsChroma.ts` writes and deletes private chunks in the Chroma collection `tripmind_user_docs` (metadata `user_id`, `document_id`, `expires_at` in ms). `retrieveUserDocs.ts` queries it with a `where` filter, decrypts results and then resolves filenames with a second Postgres query (`getUserDocumentFilenames`).
- `retrieve.ts` queries `tripmind_guides`; `ingest.ts` fills it from `backend/src/rag/docs/` (`add`, not upsert).
- `services/userDocuments.ts` (upload), `routes/documents.ts` (DELETE) and `services/cleanupExpiredDocuments.ts` call `deleteDocumentChunks` before deleting the Postgres row.
- Both collections use cosine space; `DEFAULT_MAX_DISTANCE` (0.6) is calibrated for cosine distance.
- `promptBuilder.ts` computes one query embedding per request and wraps both retrievals with `settledOrEmpty`, so retrieval errors already degrade to empty context.
- Postgres access goes through the shared `pool` in `backend/src/db.ts` (`pg`, parameterized queries). Migrations are numbered files in `backend/script_sql/` applied by `scripts/migrate.mjs`; the last numbers are two `003_*` files.
- Embeddings come from `gemini-embedding-2-preview` with the default output size (3072 dimensions).
- testing-standards.md forbids unit tests that call PostgreSQL, Chroma or Gemini.

## Goals / Non-Goals

**Goals:**
- Keep every exported signature used outside `rag/` stable so callers change only their import path.
- Make isolation and expiry part of the SQL itself, not a post-filter in TypeScript.
- Make the store code unit-testable without a database.

**Non-Goals:**
- Approximate nearest-neighbour indexing or query tuning beyond what the current volume needs.
- Refactoring the upload pipeline (extract, chunk, embed, encrypt) or `promptBuilder.ts`.

## Decisions

### 1. Two tables in the existing Neon database with pgvector
`guide_chunks (id TEXT PK, source, content, embedding vector(3072), created_at)` and `user_document_chunks (document_id UUID FK → user_documents ON DELETE CASCADE, chunk_index, user_id, encrypted_content, embedding vector(3072), PK (document_id, chunk_index))`, plus an index on `user_document_chunks(user_id)`. Created in `backend/script_sql/004_vector_store.sql` with `CREATE EXTENSION IF NOT EXISTS vector` and `IF NOT EXISTS` on every object.
- Why: the backend already depends on this database, so there is no new service, credential or network hop, and a real foreign key replaces the cross-store consistency logic.
- Alternatives: another hosted vector database (new vendor and secret, same lock-in risk that caused this ticket); self-hosted Chroma (needs a persistent server not present in the Cloud Run deployment).

### 2. Expiry stays in `user_documents` only
Private retrieval joins `user_documents` and filters `d.user_id = $user AND c.user_id = $user AND d.expires_at > now()`. `expires_at` is not copied into chunk rows.
- Why: one source of truth; no risk of chunk and document expiry drifting.
- Bonus: the same join returns `d.filename`, so the separate `getUserDocumentFilenames` query is no longer needed. `retrieveUserDocs.ts` is its only caller, so it is removed from `documents.ts`.

### 3. Keep 3072 dimensions and use exact search
pgvector cannot build HNSW or IVFFlat indexes on `vector` columns above 2000 dimensions. Search runs `ORDER BY embedding <=> $1::vector LIMIT $n` without an ANN index. Private searches are first narrowed by `user_id` (at most 5 documents × 200 chunks per user); guides are a handful of files.
- Why: copying existing vectors without re-embedding (decided on 2026-12-16) requires the same dimension. `<=>` is cosine distance, the same metric as the Chroma collections, so `DEFAULT_MAX_DISTANCE` stays valid.
- Alternatives: `outputDimensionality: 768` + HNSW (requires re-embedding everything and losing existing user documents, since originals are not stored); `halfvec(3072)` + HNSW (possible later if volume grows; not needed now).

### 4. Vectors sent as text, no new dependency
Vectors are serialised with `JSON.stringify(vector)` and cast in SQL (`$1::vector`). Read paths never select the embedding column.
- Why: the `pg` driver handles it; backend-standards.md asks not to add libraries when the need is already covered.
- Alternative: the `pgvector` npm package (only adds type helpers).

### 5. New module `backend/src/rag/userDocsStore.ts` replaces `userDocsChroma.ts`
Exports `addDocumentChunks(userId, documentId, chunks)`, `deleteDocumentChunks(userId, documentId)` and `searchUserChunks(userId, queryVector, limit)`. `EncryptedChunk` keeps its shape. `addDocumentChunks` inserts all chunks inside one transaction (`BEGIN` / `COMMIT`, `ROLLBACK` on error) on a client taken from `pool`.
- The `expiresAt` argument of the current `addDocumentChunks` is dropped (Decision 2); `userDocuments.ts` updates its call.
- Testability: each function takes an optional last parameter `db` (an object with `query`, or a `connect()` for the transaction) defaulting to the shared `pool`. SQL text and parameter building live in small exported pure helpers (`toVectorLiteral`, query builders) so unit tests can assert that every private query contains the `user_id` and `expires_at` predicates, with a fake `db` and no real connection.
- Guide search stays in `retrieve.ts`, using the same pattern.

### 6. Deletion relies on the foreign key
`routes/documents.ts` (DELETE) and `cleanupExpiredDocuments.ts` delete only the `user_documents` row; `ON DELETE CASCADE` removes the chunks in the same statement. `deleteDocumentChunks` remains for the upload rollback path in `userDocuments.ts` (chunks written, `markDocumentReady` fails).
- Why: one atomic statement replaces the "delete vectors first, then metadata" ordering rule, which existed only because the two stores were separate. backend-standards.md is updated accordingly.

### 7. Idempotent guide ingestion
`ingest.ts` uses `INSERT ... ON CONFLICT (id) DO UPDATE SET source, content, embedding` and calls `pool.end()` when done so the script exits.

### 8. One-off copy script `backend/src/rag/copyChromaToPg.ts`
Run with `npm run copy:chroma` (dev, `.env`) and `npm run copy:chroma:prod` (`dotenv -e .env.production`, same pattern as `ingest:prod`). It:
1. Reads `tripmind_user_docs` page by page with `collection.get({ limit, offset, include: embeddings, documents, metadatas })`.
2. Loads the set of existing, unexpired `user_documents.id` values, and skips chunks whose `document_id` is not in it (orphans would also violate the foreign key).
3. Parses `chunk_index` from the Chroma id (`<documentId>-<index>`, splitting on the last hyphen), then inserts with `ON CONFLICT (document_id, chunk_index) DO NOTHING`. Encrypted text is copied as is; nothing is decrypted or re-embedded.
4. Copies `tripmind_guides` into `guide_chunks` with `ON CONFLICT (id) DO NOTHING`, so production has guides even before `ingest:prod`.
5. Logs only counts (read, copied, skipped).
- It is the only place that still imports `chromadb` / `chromaClient.ts`; both are removed in a follow-up.

### 9. Documentation updates
- data.model.md: replace "Vector Model (Chroma)" with the two pgvector tables, the cascade, expiry via join and the real foreign key; update "Cross-Store Relationships", the retention section and the "Chroma/PostgreSQL deletion order" row of the integrity table.
- backend-standards.md: vector storage is PostgreSQL + pgvector; replace the vector-then-metadata deletion rule with the cascade rule; isolation is enforced by `user_id` predicates.
- deployment.md: remove Chroma Cloud as a runtime dependency; document the production steps and the 2026-12-22 deadline; `CHROMA_*` only for the copy script.
- testing-standards.md, herramientas-ia.md, README.md: replace Chroma mentions.
- api-spec.yml: no change (no endpoint changes).

## Risks / Trade-offs

- [Production copy not run before 2026-12-22] → Existing users lose their private documents. Mitigation: the copy is the first production step in the migration plan and is safe to re-run.
- [Embedding size is not 3072 in practice] → Inserts fail. Mitigation: the first dev upload validates it; the dimension is defined only in the migration, so a mismatch is caught before production.
- [pgvector extension not allowed on a Neon branch] → Migration fails. Mitigation: running `npm run db:migrate:dev` first shows it; the user enables the extension in the Neon console if needed.
- [Exact search becomes slow as data grows] → Accepted for current volume; move to `halfvec` + HNSW in a later change if needed.
- [Cosine distances differ slightly from Chroma's] → Check with `DEBUG_RAG=true` that Lisbon guide distances stay under 0.6 after the switch.
- [Copy script relies on the Chroma id format] → Ids not matching `<uuid>-<int>` are counted as skipped, never guessed.

## Migration Plan

1. Dev: `npm run db:migrate:dev`, deploy code locally, `npm run ingest`, `npm run copy:chroma`, manual checks.
2. Production (run by the user, before 2026-12-22): `npm run db:migrate:prod` → `npm run copy:chroma:prod` → `npm run ingest:prod` → deploy the backend.
3. Rollback: redeploy the previous backend version. It still reads Chroma until 2026-12-22 (uploads keep failing as today). The new tables can stay; they are unused by the old code.
4. Follow-up ticket after the production copy: remove `chromadb`, `chromaClient.ts`, `copyChromaToPg.ts`, the `copy:chroma*` scripts and the `CHROMA_*` variables.
