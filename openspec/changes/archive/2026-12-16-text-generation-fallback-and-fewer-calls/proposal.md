Jira: SCRUM-8

# Proposal

## Why

Itinerary generation fails too often because of Gemini free-tier rate limits and quota. One `POST /api/itinerary/stream` request makes 7 to 21 LLM calls (tool loop of up to 5 calls, two query embeddings, planner, summary and validator on every planner pass, plus the memory updater), and a validator-triggered retry repeats almost all of them. Per-minute limits are reached quickly. When a call fails, the user only sees "Error generando el itinerario", cannot tell a temporary rate limit from an exhausted quota or budget, and has no way to retry except retyping the prompt.

Product decisions:
- 2026-12-11: move text generation to the Mistral API (La Plateforme) and show a specific message per error type with a "Try again" button.
- 2026-12-13 (revises the earlier decision): two providers for every text-generation call, so a request fails only when both fail. Reducing the number of calls per request is now **in scope** for this change.
- 2026-12-14 (revises the provider choice): Mistral is dropped because its free plan no longer includes API access (every call returned HTTP 402). Both providers must be free and must fail, not charge, when their limit is reached. **Gemini (free tier) is the primary provider** and **Groq (free tier, Zero Data Retention enabled) is the optional fallback**, reached through a generic OpenAI-compatible adapter so it can be swapped by configuration.

## What Changes

**Providers**
- Every text-generation call (trip extraction, planner, validator, memory updater) goes to Gemini first (`GEMINI_MODEL`).
- When Gemini still fails after its retries and `GRK_API_KEY` is set, the same call is sent to an OpenAI-compatible endpoint: `GRK_BASE_URL` (default `https://api.groq.com/openai/v1`) with `GRK_MODEL` (default `openai/gpt-oss-120b`). It is called with `fetch`, without a new SDK. Without `GRK_API_KEY` there is no fallback. The fallback is not used when the USD budget is exhausted, because the budget is shared.
- Embeddings and image identification stay on Gemini only.

**Fewer calls per request (from 7–21 down to 5 without a retry and 7 with one)**
- One query embedding per request, reused for the public-guide and the private-document collections.
- The trip context (tool data and retrieved fragments) is computed once per request and reused when the validator sends the itinerary back to the planner.
- The itinerary summary for the history comes from the planner response (`summary` field), and the separate summary call is removed.
- The tool loop (up to 5 LLM calls) is replaced by one structured-extraction call (city, start date, number of days, interests). The code then calls the weather and places tools directly.
- The memory update stays as one separate call per request.

**Errors and retries**
- A provider-neutral retry: retries 429, 5xx and network errors with exponential backoff, honors `Retry-After`, at most 3 attempts and 15 s of total wait per provider (30 s per call including the fallback).
- LLM failures are classified as `rate_limited`, `quota_exhausted`, `budget_exhausted` or `unexpected`.
- **BREAKING (SSE contract, additive for clients that ignore unknown fields):** the `error` event of `POST /api/itinerary/stream` gains `code` and `retryable`. The validation error gets `code: "validation"` and `retryable: false`. A fatal error is followed by `done` with `status: "failed"`. The duplicated `error` event in the route's `catch` block is removed.

**Cost and configuration**
- Every text-generation call is cost-logged with the pricing of the model that answered (the free Groq model is priced at 0). Today the planner call is not cost-logged at all.
- `LLM_MAX_BUDGET_USD` replaces `GEMINI_MAX_BUDGET_USD`, which is still read as a fallback during the transition.
- The backend refuses to start without `GEMINI_API_KEY` or `GEMINI_MODEL`, logs whether the fallback is enabled, and warns when a configured model has no pricing entry.

**Frontend**
- The error banner shows a specific Spanish message per code and a "Volver a intentar" button for retryable codes that resends the last prompt.

**Cleanup**
- Remove the unused `streamItinerary`, the tool loop (`services/toolLoop.ts`) and the separate summary service (`services/itinerarySummary.ts`).

## Capabilities

### New Capabilities

- `itinerary/generation-errors`: How itinerary generation chooses the text-generation provider and falls back, retries calls, classifies failures, enforces the budget and the required configuration, and reports failures to the client as typed SSE error events.
- `itinerary/generation-efficiency`: The limits on how many LLM and embedding calls one itinerary request makes, and which work is reused instead of repeated.
- `frontend/generation-error-banner`: How the itinerary form shows a generation failure, with a message per error code and a "Try again" action for retryable failures.

### Modified Capabilities

None. The existing specs (`itinerary/history`, `frontend/document-*`, `frontend/privacy-message`) do not cover generation, and their requirements do not change. The history entry is still saved with a summary of at most 500 characters.

## Out of scope

- Moving embeddings or image identification to another provider, or adding a fallback for them. Other embedding models live in a different vector space, so the ChromaDB collections would need a full re-index.
- Data-retention settings for Gemini: tracked separately in SCRUM-11.
- The LLM-as-judge eval runner (`src/eval/eval-runner.ts`): the judge stays on Gemini.
- Merging the memory update into the planner call.
- Per-user rate limiting.
- Real incremental streaming of days while the model writes them (the route still emits after the graph finishes).
- Database changes: none.

## Impact

- **Backend code:**
  - New `src/llm/` module: provider adapters for Gemini and OpenAI-compatible endpoints (Groq), fallback, and error classes.
  - `utils/geminiRetry.ts` is replaced by a provider-neutral `utils/llmRetry.ts`.
  - New trip-context step replaces `services/toolLoop.ts`. `services/itinerarySummary.ts` is removed.
  - Modified: `services/promptBuilder.ts`, `services/itinerary.ts`, `services/memoryUpdater.ts`, `orchestrator/state.ts`, `orchestrator/nodes/planificador.ts`, `orchestrator/nodes/validador.ts`, `rag/retrieve.ts`, `rag/retrieveUserDocs.ts`, `schemas/itinerarySchema.ts`, `schemas/itinerarySchema.zod.ts`, `tools/tripDeclarations.ts`, `utils/costLogger.ts`, `routes/itinerary.ts`, `index.ts`.
  - `services/imageIdentifier.ts` only changes its retry import.
- **Frontend code:** `useItineraryStream.ts`, `App.tsx`, `App.css`, and a new error-mapping module with tests.
- **Dependencies:** no new dependency. Keeps `@google/genai`.
- **Configuration:** new `GRK_API_KEY` (optional), `GRK_BASE_URL` and `GRK_MODEL` (optional, with defaults), `LLM_MAX_BUDGET_USD`. Render's environment must be updated before deploying for the fallback to be active.
- **Affected documents in `documentation/`:**
  - `api-spec.yml`: SSE `error` event fields.
  - `deployment.md`: environment variables and the provider roles.
  - `herramientas-ia.md`: its function-calling section describes the tool loop that this change removes.
  - Outside that folder: `README.md` and `backend/.env.example`.
  - `data.model.md` is not affected.
