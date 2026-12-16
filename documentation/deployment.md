# Production Deployment

## Overview

TripMind's production deployment uses Render for the backend, Neon for
PostgreSQL and vector storage (pgvector), and Firebase Hosting for the
frontend. The backend production URL is:

```text
https://tripmind-c2dm.onrender.com
```

This replaced the former Railway backend and database deployment. The migration
was made because the Railway trial was ending. No data migration was required:
there was no existing production data to move.

## Production Topology

| Component | Service | Notes |
| --- | --- | --- |
| Backend API | Render Web Service, Free instance | Node.js runtime |
| Relational database | Neon PostgreSQL | `main` is production; `dev` is development |
| Vector storage | Neon PostgreSQL with pgvector | Tables `guide_chunks` and `user_document_chunks`; replaced Chroma Cloud (see [Vector Store Migration](#vector-store-migration)) |
| Frontend | Firebase Hosting | Unchanged by the migration |
| Authentication | Auth0 | Unchanged by the migration |
| LLM observability | Langfuse | Unchanged by the migration |
| Scheduled cleanup | GitHub Actions | Calls the backend cleanup endpoint daily |

The Neon databases contain the tables created by the SQL scripts in
`backend/script_sql/`, including the RAG vector tables from
`004_vector_store.sql`.

## Render Service Configuration

Configure the backend service with the following values:

| Setting | Value |
| --- | --- |
| Runtime | Node.js |
| Instance | Free |
| Region | A region close to Neon |
| Build command | `npm install && npm run build` |
| Start command | `node dist/index.js` |
| Public URL | `https://tripmind-c2dm.onrender.com` |
| Health-check path | `/health` |

The server must bind to `0.0.0.0` and the port provided in `process.env.PORT`.

> **Current repository status:** `GET /health` is not registered by the
> backend source at the time of writing. Add it before depending on the Render
> health check. It must return HTTP `200` and must not call external services.

On the Free instance, the service may sleep after roughly 15 minutes without
traffic. The first request after wake-up can be slow; clients and operational
checks should allow for this cold-start behaviour.

## Environment Variables

Set the following variables in Render. Keep their values in the relevant
secret-management systems; do not commit them to the repository.

| Group | Required variables |
| --- | --- |
| Database | `DATABASE_URL` (Neon) |
| Auth | `AUTH0_DOMAIN`, `AUTH0_AUDIENCE` |
| Gemini (primary text generation, embeddings, images) | `GEMINI_API_KEY`, `GEMINI_MODEL` |
| Text fallback (optional, OpenAI-compatible; Groq by default) | `GRK_API_KEY`; optional `GRK_BASE_URL` (default `https://api.groq.com/openai/v1`) and `GRK_MODEL` (default `openai/gpt-oss-120b`) |
| LLM budget | `LLM_MAX_BUDGET_USD` (optional; falls back to the legacy `GEMINI_MAX_BUDGET_USD`, then 5) |
| Document security | `DOCS_MASTER_KEY`, `CRON_SECRET` |
| Observability | `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_HOST` |
| External data | `OPENWEATHER_API_KEY`, `GEOAPIFY_API_KEY` |
| HTTP | `FRONTEND_URL`, `PORT` |
| Debugging | `DEBUG_RAG` (optional; logs raw RAG distances, keep unset in production) |

The backend refuses to start when `GEMINI_API_KEY` or `GEMINI_MODEL` is
missing or blank. Without `GRK_API_KEY` it starts with no text fallback and
logs that at startup.

### LLM providers

Both providers run on free tiers: neither charges, and each one fails with
HTTP 429 when its limit is reached.

- **Text generation** (trip extraction, planner, validator, travel memory)
  uses Gemini first. When Gemini still fails after its retries (rate limit,
  daily quota, server error, network error) and `GRK_API_KEY` is set, the same
  request goes to the OpenAI-compatible fallback. Only an exhausted USD budget
  stops both at once.
- **Embeddings and image identification** use Gemini only.
- **Groq setup:** create the key at https://console.groq.com (no card) and
  enable **Zero Data Retention** in Settings → Data Controls, because prompts
  can contain decrypted fragments of users' private documents. Gemini's free
  tier may use prompts to improve Google's products; see SCRUM-11.
- **Another fallback provider:** any OpenAI-compatible endpoint works by
  changing `GRK_BASE_URL`, `GRK_MODEL` and `GRK_API_KEY`. A paid model needs
  a pricing entry in `backend/src/utils/costLogger.ts`.
- Each provider attempt is retried at most 3 times with at most 15 seconds of
  total waiting. The free tiers are small (Gemini: 15 requests per minute per
  model; Groq: about 30 per minute and 1,000 per day per model, being reduced
  during 2026), so bursts can end in `rate_limited` and the daily limits in
  `quota_exhausted`.

`DOCS_MASTER_KEY` must retain its established value so previously encrypted
user-document chunks remain decryptable. `FRONTEND_URL` must be
`https://mytripmind-io.web.app` in production.

## Frontend, CORS, and Scheduled Cleanup

The Firebase frontend uses:

```text
VITE_API_URL=https://tripmind-c2dm.onrender.com
```

The backend CORS configuration permits the Firebase origin for `GET`, `POST`,
and `DELETE` requests (and `OPTIONS` for preflight requests). Do not use a
wildcard origin for authenticated API routes.

The daily GitHub Actions cleanup workflow calls:

```text
POST https://tripmind-c2dm.onrender.com/internal/cleanup
```

Set GitHub Actions `BACKEND_URL` to the Render URL and set its `CRON_SECRET`
to exactly the same value configured in Render. The cleanup endpoint is not
protected by Auth0; it uses the `x-cron-secret` header. The workflow is working
after the migration.

## Vector Store Migration

Chroma Cloud became read-only on 2026-12-07 and stops serving reads on
2026-12-22. The backend no longer uses Chroma at runtime: guide and private
document chunks are stored in Neon with pgvector. The following steps must be
run by the project owner against production **before 2026-12-22**, in this
order, from `backend/`:

1. `npm run db:migrate:prod` - creates the pgvector extension and the two
   vector tables.
2. `npm run copy:chroma:prod` - copies the existing private chunks (still
   encrypted, not re-embedded) and guide chunks from Chroma. It skips chunks of
   missing or expired documents, logs only counts and is safe to re-run.
3. `npm run ingest:prod` - loads the public guides; re-runs update rows instead
   of duplicating them.
4. Deploy the backend.

`CHROMA_API_KEY`, `CHROMA_TENANT` and `CHROMA_DATABASE` are needed only in
`backend/.env.production` for step 2; they are not Render variables. The copy
script, `chromaClient.ts`, the `chromadb` dependency and these variables are
removed in a follow-up once the production copy is done.

Rollback: redeploy the previous backend version. It reads Chroma until
2026-12-22 (uploads keep failing, as before the change); the new tables are
ignored by the old code.

## Database Changes

Apply schema changes using versioned scripts in `backend/script_sql/`. Test
them in Neon `dev` before applying them to `main`. Treat a branch promotion or
production schema change as an operational change: confirm the target branch,
the applied script, and rollback or recovery steps before proceeding.
