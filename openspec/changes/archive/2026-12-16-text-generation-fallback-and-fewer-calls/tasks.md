# Tasks

## 1. LLM foundation (app still runs on Gemini)

- [x] 1.1 Add `@mistralai/mistralai` to `backend/package.json` (keep `@google/genai`) and verify `npm install` and `npx tsc --noEmit` succeed
- [x] 1.2 Create `backend/src/llm/llmErrors.ts` with `LlmError`, `LlmErrorCode` and `classifyLlmError()` for the Mistral and Gemini error shapes and the quota keyword list (design D2), plus `backend/src/llm/llmErrors.test.ts` covering 429, quota 429, 5xx, other 4xx, network errors, an existing `LlmError` and an unknown value; verify `npm test` passes
- [x] 1.3 Create `backend/src/utils/llmRetry.ts` with `withRetry()` (3 attempts, `Retry-After` / `RetryInfo`, 15 s total cap, injectable `sleep`) and port `backend/src/utils/geminiRetry.test.ts` to `backend/src/utils/llmRetry.test.ts`: success without retry, 429 then success, 429 exhausted → `rate_limited`, quota → one attempt, `Retry-After` honored, cap respected, non-retryable 4xx; verify `npm test` passes
- [x] 1.4 Switch `backend/src/services/imageIdentifier.ts` to `withRetry`, delete `backend/src/utils/geminiRetry.ts` and its test, and verify `npm test` and `npx tsc --noEmit` pass
- [x] 1.5 Update `backend/src/utils/costLogger.ts` (normalized usage, Mistral pricing with source URL, `LLM_MAX_BUDGET_USD` with `GEMINI_MAX_BUDGET_USD` fallback, `LlmError("budget_exhausted")`, `hasPricing()`), adapt the image-identification caller, and update `backend/src/utils/constLogger.test.ts` for the fallback variable, the budget error code and an unknown model; verify `npm test` passes
- [x] 1.6 Create `backend/src/llm/providers/mistral.ts` and `backend/src/llm/providers/gemini.ts` with `generate()` (JSON Schema, JSON object or text output, normalized usage) as in design D1; verify `npx tsc --noEmit` passes
- [x] 1.7 Create `backend/src/llm/textGeneration.ts` with `generateText()` (budget check, retry, Mistral then Gemini, cost logging with the answering model, one Langfuse generation per provider attempt) as in design D1 and D11, plus `backend/src/llm/textGeneration.test.ts` with mocked providers: Mistral succeeds (Gemini not called); Mistral 429 exhausted then Gemini succeeds; Mistral quota then Gemini at once; both fail → last provider's code; budget reached → no provider called; cost logged with the answering model; verify `npm test` passes
- [x] 1.8 In `backend/src/index.ts`, fail at startup when `MISTRAL_API_KEY`, `MISTRAL_MODEL`, `GEMINI_API_KEY` or `GEMINI_MODEL` is missing and warn for each model without pricing; add the new variables to `backend/.env.example` with comments describing the provider roles; verify by starting `npm run dev` without `MISTRAL_MODEL` (error naming it) and with it (server starts)

## 2. Move independent calls to Mistral with Gemini fallback

- [x] 2.1 Migrate `backend/src/services/memoryUpdater.ts` to `generateText()` (text output, `MAX_OUTPUT_TOKENS_MEMORY`, errors still swallowed); verify `npm test` and `npx tsc --noEmit` pass and a manual generation updates `user_memory`
- [x] 2.2 Migrate the LLM call in `backend/src/orchestrator/nodes/validador.ts` to `generateText()` with JSON output and `MAX_OUTPUT_TOKENS_VALIDATOR`, keeping the Zod check and the accept-by-default fallback; verify `npm test` passes and a manual generation logs the judge result and the answering provider

## 3. Reduce calls per request

- [x] 3.1 Let `retrieveContext` (`backend/src/rag/retrieve.ts`) and `retrieveUserContext` (`backend/src/rag/retrieveUserDocs.ts`) accept an optional precomputed `queryVector`, and in `backend/src/services/promptBuilder.ts` embed the prompt once and pass the vector to both; verify `npm test` passes and the logs of one manual generation show a single embedding request
- [x] 3.2 Create `backend/src/schemas/tripExtractionSchema.ts` (JSON Schema) and add `TripExtractionSchema` to the Zod schemas (design D4), with a Zod test for valid, empty-city and invalid-interest inputs in `backend/src/schemas/tripExtraction.test.ts`; verify `npm test` passes
- [x] 3.3 Create `backend/src/services/tripContext.ts` (extraction through `generateText()`, deterministic `getWeather` within the 5-day window capped at 5 dates, `getPlaces` per interest, tool errors skipped, `truncateToolData`, empty result on extraction failure) as in design D13, with `backend/src/services/tripContext.test.ts` mocking `generateText` and the tools: city and interests found; dates beyond the window; no city; extraction failure; one tool failing; verify `npm test` passes
- [x] 3.4 Split `backend/src/services/promptBuilder.ts` into `buildTripContext()` (uses `tripContext.ts` plus the single embedding) and `buildPromptFromContext()`, delete `backend/src/services/toolLoop.ts` and `backend/src/tools/tripDeclarations.ts`, rename `MAX_OUTPUT_TOKENS_TOOL_LOOP` to `MAX_OUTPUT_TOKENS_TRIP_EXTRACTION` and remove `MAX_TOOL_LOOP_ITERATIONS` in `backend/src/constans.ts`, and fix the comment in `backend/src/services/imageIdentifier.ts` that points to `toolLoop.ts`; verify `npm test` and `npx tsc --noEmit` pass and a manual request for "3 días en Lisboa la semana que viene, me gusta la comida" includes weather and places data in the planner prompt
- [x] 3.5 Add `tripContext` to `backend/src/orchestrator/state.ts`, compute it on the first pass in `backend/src/orchestrator/nodes/planificador.ts` and reuse it on retries, and let `generateItinerary` in `backend/src/services/itinerary.ts` accept an optional `tripContext` (built internally when missing, so `backend/src/eval/eval-runner.ts` keeps working); verify `npm test` and `npx tsc --noEmit` pass, the trip context never appears in `logStep` output, and a manually forced validator rejection makes no new extraction or embedding call on the retry

## 4. Migrate the planner with the summary

- [x] 4.1 Run `npm run eval` on the current planner and save the scores as `eval-before.md` in this change folder, to compare after 4.3
- [x] 4.2 Convert `backend/src/schemas/itinerarySchema.ts` to plain JSON Schema with `summary`, all properties required and `additionalProperties: false`, and add `summary` (optional) to `backend/src/schemas/itinerarySchema.zod.ts` (design D4); verify `npx tsc --noEmit` and `backend/src/schemas/Validateitinerary.test.ts` pass, with a new case for a missing `summary`
- [x] 4.3 Migrate the planner call in `generateItinerary` (`backend/src/services/itinerary.ts`) to `generateText()` with the itinerary schema and `MAX_OUTPUT_TOKENS_ITINERARY`, add the summary instructions to the system instruction (design D14), save the history with the planner's summary (fallback: truncated prompt), keep `tracePrompt` and `OUTPUT_PRIVADO_OCULTO`, and remove `streamItinerary`; verify `npm test` and `npx tsc --noEmit` pass, the cost log has a planner entry, and `npm run eval` scores are comparable to `eval-before.md`
- [x] 4.4 Delete `backend/src/services/itinerarySummary.ts` and `backend/src/services/itinerarySummary.test.ts`, and make sure the history tests in `backend/src/services/itineraryHistory*.test.ts` still cover saving a summary of at most 500 characters; verify `npm test` passes
- [x] 4.5 Verify the call budget: `grep -rn "@google/genai" backend/src` lists only `llm/providers/gemini.ts`, `rag/embed.ts`, `services/imageIdentifier.ts` and `eval/`; the logs of one manual generation accepted on the first pass show at most 5 model calls, and one with a forced validator retry at most 7

## 5. Typed SSE errors in the route

- [x] 5.1 Add the pure helper `toSseError()` and update the `catch` in `backend/src/routes/itinerary.ts` to send one typed `error` followed by `done` with `status: "failed"`, remove the duplicated `error` event, and add `code: "validation"` and `retryable: false` to the validation error (design D6), with `backend/src/routes/itineraryErrors.test.ts` covering each code; verify `npm test` passes
- [x] 5.2 Verify manually: with `LLM_MAX_BUDGET_USD=0` the stream returns `budget_exhausted`, `retryable: false`, then `done` `failed`, and no provider call is logged; with an invalid `MISTRAL_API_KEY` the itinerary is still generated through Gemini and the fallback warning is logged
- [x] 5.3 Update `documentation/api-spec.yml` (`ItineraryErrorEvent`: `code`, `retryable`, `stage: "llm"`, `done` after fatal errors) following `documentation/document-standards.md`; verify the YAML parses (`npx @redocly/cli lint documentation/api-spec.yml` or an equivalent YAML parse)

## 6. Frontend error banner and retry

- [x] 6.1 Create `frontend/src/generationErrors.js` with the code → message map and `toGenerationError()` (design D9), plus `frontend/src/generationErrors.test.js` covering every code, a missing code and an unknown code (message and `retryable`); verify `npm test` passes
- [x] 6.2 Update `frontend/src/useItineraryStream.ts`: structured `error` from `toGenerationError()`, the invalid-days suffix kept for `validation`, the last prompt stored, `retry()` exposed, fetch failures treated as `unexpected`; verify `npm run lint` and `npm run build` pass
- [x] 6.3 Update `frontend/src/App.tsx` and `frontend/src/App.css`: banner with `role="alert"`, "Volver a intentar" only when retryable and disabled while loading, wrapping layout on narrow screens; verify `npm run lint`, `npm test` and `npm run build` pass, and manually that the button resends the failed prompt, works with Tab and Enter, and that already shown days stay visible

## 7. Documentation and integration check

- [x] 7.1 Update `documentation/deployment.md` (new variables, Mistral primary and Gemini fallback for text, Gemini only for embeddings and images) and `README.md` (stack badge, architecture diagram and text, calls per request, retries and fallback bullet) and `documentation/herramientas-ia.md` (the function-calling section that describes `services/toolLoop.ts`) following `documentation/document-standards.md`; verify every variable in `backend/.env.example` appears in `deployment.md`
- [x] 7.2 Run the full checks: `cd backend && npm test && npx tsc --noEmit` and `cd frontend && npm test && npm run lint && npm run build`; verify all pass
- [x] 7.3 Run the manual end-to-end check: generate "3 días en Lisboa en octubre, ritmo tranquilo" (days stream, activities have `source`, history entry saved with a summary); upload a document (private RAG still works); identify a photo; budget at 0 (no retry button); invalid Mistral key (Gemini answers); both providers failing, for example with invalid keys (message and working retry)

## Workflow follow-up

- Before deploying, add `MISTRAL_API_KEY`, `MISTRAL_MODEL` and `LLM_MAX_BUDGET_USD` to the Render environment and confirm `GEMINI_MODEL` is set. The backend will not start without them.
- Open the PR with `/create-pr`, which moves SCRUM-8 to In Review.
- After merge, archive the change and close the ticket with `/archive-change-and-close-jira`.

## 8. Replace Mistral with Groq (decision 2026-12-14)

- [x] 8.1 Revise `proposal.md`, `design.md` and `specs/itinerary/generation-errors/spec.md` for Gemini as the primary provider and an optional OpenAI-compatible fallback (Groq), rename the change folder, and verify `openspec validate --strict` passes
- [x] 8.2 Create `backend/src/llm/providers/openaiCompatible.ts` (`fetch` to `{GRK_BASE_URL}/chat/completions`, strict `json_schema` or `json_object`, 60 s timeout, injectable `fetch`) and `fromOpenAiUsage` in `backend/src/llm/usage.ts`, with tests for the request body, the parsed text and usage, and the error thrown on 429 with `retry-after`; verify `npm test` passes
- [x] 8.3 Make `generateText` use `[gemini, groq]` and skip the fallback when `GRK_API_KEY` is not set; update `backend/src/llm/llmErrors.ts` (OpenAI-compatible error shape, daily-limit keywords), `backend/src/llm/config.ts` (only Gemini required, log fallback status), and `backend/src/utils/costLogger.ts` (`openai/gpt-oss-120b` at 0); adapt their tests; verify `npm test` and `npx tsc --noEmit` pass
- [x] 8.4 Remove Mistral: `@mistralai/mistralai` and the `overrides` entry in `backend/package.json` (regenerate the lock file), `backend/src/llm/providers/mistral.ts`, `fromMistralUsage`, the Mistral pricing and keywords; verify `grep -rni mistral backend/src backend/package.json` finds nothing and `npm run build` passes
- [x] 8.5 Update `backend/.env.example` (`GRK_API_KEY`, `GRK_BASE_URL`, `GRK_MODEL`; remove the Mistral variables), `documentation/deployment.md`, `README.md` and `documentation/herramientas-ia.md` for Gemini primary and Groq fallback with Zero Data Retention; verify every variable in `.env.example` appears in `deployment.md` and no document still calls Mistral the primary provider
- [x] 8.6 Verify live: one direct call to the fallback with a JSON schema, one itinerary with an invalid `GEMINI_API_KEY` generated entirely through Groq with the fallback warning logged, and `npm run eval` again with the result saved in `eval-after.md`

