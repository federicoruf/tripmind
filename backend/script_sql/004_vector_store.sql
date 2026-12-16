-- 004_vector_store.sql
--
-- Vector store for RAG on PostgreSQL + pgvector. Replaces the Chroma
-- collections "tripmind_guides" and "tripmind_user_docs" (Chroma Cloud is
-- read-only since 2026-12-07).
--
-- Notes:
-- - Embeddings come from gemini-embedding-2-preview (3072 dimensions). The
--   dimension must match the vectors copied from Chroma.
-- - pgvector cannot build HNSW/IVFFlat indexes on vector columns above 2000
--   dimensions, so similarity search is exact. Private searches are narrowed
--   by user_id first; the volume is small (max 5 documents x 200 chunks per user).
-- - Private chunk text is stored encrypted (AES-256-GCM, see
--   backend/src/utils/textCrypto.ts), never as plaintext.
-- - Document expiry lives only in user_documents.expires_at; retrieval joins it.
-- - Deleting a user_documents row deletes its chunks (ON DELETE CASCADE).

CREATE EXTENSION IF NOT EXISTS vector;

-- Public travel-guide chunks, shared by all users.
CREATE TABLE IF NOT EXISTS guide_chunks (
  id         TEXT PRIMARY KEY,              -- `${file}-${chunkIndex}`
  source     TEXT        NOT NULL,
  content    TEXT        NOT NULL,          -- plain public guide text
  embedding  vector(3072) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Private chunks of documents uploaded by users.
CREATE TABLE IF NOT EXISTS user_document_chunks (
  document_id       UUID         NOT NULL REFERENCES user_documents (id) ON DELETE CASCADE,
  chunk_index       INTEGER      NOT NULL,
  user_id           TEXT         NOT NULL,
  encrypted_content TEXT         NOT NULL,  -- output of encryptText()
  embedding         vector(3072) NOT NULL,
  PRIMARY KEY (document_id, chunk_index)
);

-- Every private search is scoped to the current user.
CREATE INDEX IF NOT EXISTS idx_user_document_chunks_user_id
  ON user_document_chunks (user_id);
