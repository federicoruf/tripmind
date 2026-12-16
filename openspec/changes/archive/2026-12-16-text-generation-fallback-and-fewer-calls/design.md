# Design

## Context

See proposal.md - Why. Current state that shapes the approach:

- Five modules each create their own `GoogleGenAI` client and call `generateContent`:
  - `services/toolLoop.ts`
  - `services/itinerary.ts` (planner)
  - `orchestrator/nodes/validador.ts`
  - `services/itinerarySummary.ts`
  - `services/memoryUpdater.ts`

  `rag/embed.ts` and `services/imageIdentifier.ts` also use Gemini and stay on it.
- Calls per planner pass today:
  - tool loop: 1–5
  - embeddings: 2 (`retrieveContext` and `retrieveUserContext` each embed the same prompt)
  - planner: 1
  - summary: 1
  - validator: 0–1

  Plus 1 memory update per request. A validator retry re-runs the whole pass, because `generateItinerary` calls `buildFinalPrompt` itself.
- `utils/geminiRetry.ts` (`conReintento`) reads only the Gemini error shape, has no total-wait cap, and throws a plain `Error` for quota.
- `utils/costLogger.ts` is typed on Gemini usage, reads `GEMINI_MAX_BUDGET_USD` and throws a plain `Error`. The planner call is not cost-logged, so the budget cap undercounts.
- `routes/itinerary.ts` sends two `error` events on failure and no `done`.
- `getWeather` only has data up to 5 days ahead and returns a "no forecast" result otherwise.
- `@google/genai` accepts standard JSON Schema through `responseJsonSchema`, so one schema can serve both providers.
- `eval/eval-runner.ts` calls `generateItinerary(input)` directly, outside the graph.
- The frontend test runner is `node --test src/**/*.test.js`, with no TypeScript loader.

## Goals / Non-Goals

**Goals:**
- Services call one provider-neutral function. Provider choice, fallback, retries, budget checks and cost logging live in `src/llm/`.
- One error type (`LlmError`) reaches the route, so the SSE mapping is in one place.
- Reach the call limits in specs/itinerary/generation-efficiency without lowering itinerary quality.
- Every task leaves the app working.

**Non-Goals:**
- A generic plugin system for more providers. There are exactly two adapters: Gemini and one OpenAI-compatible endpoint.
- Changing prompt wording beyond what the new call shapes need. Prompts stay in Spanish.
- Changing the graph topology or `ORCHESTRATOR_MAX_INTENTOS`.

## Decisions

### D1. `src/llm/` owns providers, fallback and accounting

- `src/llm/providers/gemini.ts` and `src/llm/providers/openaiCompatible.ts`. Each one exposes `generate(request): Promise<{ text, usage, model }>` for a provider-neutral request `{ system, user, jsonSchema?, schemaName?, json?, maxTokens, temperature? }`. Shared types live in `src/llm/types.ts` and usage normalizers in `src/llm/usage.ts`.
  - OpenAI-compatible (Groq by default): `POST {GRK_BASE_URL}/chat/completions` with `fetch`, `Authorization: Bearer {GRK_API_KEY}`, model `GRK_MODEL`, and `response_format: { type: "json_schema", json_schema: { name, schema, strict: true } }`, or `{ type: "json_object" }`. No SDK: the request is small and `fetch` is injectable for tests. A 60 s timeout through `AbortSignal.timeout`.
  - Gemini: `generateContent` with `responseMimeType: "application/json"` and `responseJsonSchema`.
- `src/llm/textGeneration.ts` exposes `generateText(request, { callName, trace? })`. For each provider in order `[gemini, groq]` (Groq only when `GRK_API_KEY` is set), it:
  1. checks `assertBudgetOk()`;
  2. runs `withRetry(() => provider.generate(request))`;
  3. on success, logs cost with the answering model and returns;
  4. on failure, applies the fallback rules in D11.

  `usage` is normalized to `{ input, output, total }`, the shape Langfuse and `costLogger` use.

*Provider choice (2026-12-14):* Mistral was the first choice for the primary provider, but its free plan no longer serves the API (HTTP 402 `billing_no_api_budget_configured`). Free alternatives compared for the fallback: Groq (free without a card, strict JSON schema on `gpt-oss-120b`, Zero Data Retention available) was chosen; OpenRouter `:free` models allow only 50 requests a day in total; Cerebras and GitHub Models now require a card or are meant for prototyping only.

*Alternative considered:* call each SDK directly in each service, as Gemini is called today. Rejected: retry, fallback, budget and cost code would be repeated in four places. This is how the planner ended up with no cost logging.

*Alternative considered:* LangChain chat models with `.withFallbacks()`, since LangGraph is already a dependency. Rejected: it adds a second abstraction layer for two plain calls, and its error objects would still need our own classification for the SSE codes.

### D2. `LlmError` and `classifyLlmError`

`src/llm/llmErrors.ts` defines `class LlmError extends Error { code; retryable; provider?; cause }` and `classifyLlmError(err: unknown): LlmError`. It understands the Gemini shape (`status`, `error.details`) and the OpenAI-compatible shape that `openaiCompatible.ts` throws (`status`, JSON `error.message`, `retry-after` header).

| Condition | Code | Retried on the same provider |
| --- | --- | --- |
| 429 that reports a daily or account limit (Gemini `QuotaFailure` with a `PerDay` id; Groq messages about requests or tokens per day) | `quota_exhausted` | No |
| Other 429 | `rate_limited` | Yes |
| 500, 502, 503, 504, network error | `unexpected` | Yes |
| Other status or anything else | `unexpected` | No |
| Budget reached | `budget_exhausted` | No |

`retryable` on the error means "the user can retry": `true` for `rate_limited` and `unexpected`.

Quota detection for the OpenAI-compatible provider is a keyword match in one constant (`per day`, `RPD`, `TPD`, `daily`, `quota`), covered by tests, because the exact message is not documented. A miss shows a quota error as `rate_limited`, which is the safe direction.

### D3. Provider-neutral `withRetry` in `utils/llmRetry.ts`

`withRetry(fn, { maxAttempts = 3, maxTotalWaitMs = 15_000, sleep })` retries only the retryable rows of D2. The delay is the `Retry-After` header or Gemini's `RetryInfo` when present, otherwise `2 ** attempt` seconds, plus 250 ms. It stops early when the next delay would exceed `maxTotalWaitMs`. It always throws an `LlmError`.

`sleep` is injectable, so tests run with 0 ms delays.

The 15 s cap per provider keeps a full call, including the fallback, within 30 s. `services/imageIdentifier.ts` also uses `withRetry`, and `geminiRetry.ts` is deleted.

### D4. One JSON Schema for both providers

- `schemas/itinerarySchema.ts` becomes plain JSON Schema:
  - lowercase types and `additionalProperties: false`;
  - every property listed in `required`, because strict structured-output mode needs it;
  - a new top-level `summary` string next to `days`;
  - `location` and `source` become required strings, and their descriptions tell the model to use `""` when unknown.
- `schemas/tripExtractionSchema.ts` (new) defines `{ city: string, startDate: string, days: integer, interests: ("naturaleza" | "comida" | "cultura")[] }`. Unknown values are `""` or `0`.
- Zod remains the final gate:
  - `ItinerarySchema` gains `summary: z.string().optional()`;
  - `location` and `source` keep their current optional and default rules;
  - a new `TripExtractionSchema` validates the extraction.

The same JSON Schema objects are passed to Gemini (`responseJsonSchema`) and to the OpenAI-compatible provider (`json_schema`, strict).

### D5. `tools/tripDeclarations.ts` is removed

With D13 no model calls tools, so the function declarations are no longer needed. `tools/tripTools.ts` (the implementations) stays.

### D6. Route maps `LlmError` to the SSE contract

`routes/itinerary.ts` uses a pure helper, `toSseError(err)`, that returns the `error` payload `{ stage, code, message, retryable }`:

- `stage` is `"llm"` for `rate_limited`, `quota_exhausted` and `budget_exhausted`, and `"unexpected"` otherwise.
- `message` is a short Spanish server message for logs and older clients.

The `catch` sends that payload, then `done` with `{ status: "failed", ok: false, emittedDays: 0 }`. The duplicated `error` event is removed. The validation error gains `code: "validation"` and `retryable: false`.

### D7. Cost logging and budget

- `costLogger.ts` takes the normalized usage.
- `PRICING` keeps the Gemini entries and adds the default fallback model `openai/gpt-oss-120b` at 0, because the Groq free tier does not charge.
- `getMaxBudget()` reads `LLM_MAX_BUDGET_USD`, then `GEMINI_MAX_BUDGET_USD`, then the default of 5.
- `assertBudgetOk()` throws `LlmError("budget_exhausted")`.
- `hasPricing(model)` supports the startup warning.

The budget stays in memory per process, as today.

### D8. Startup validation in `index.ts`

`src/llm/config.ts` throws when `GEMINI_API_KEY` or `GEMINI_MODEL` is missing or blank. It logs whether the fallback is enabled and with which model, and warns for each configured model where `hasPricing` is false. Key values are never logged.

### D9. Frontend error mapping in a plain JS module

`frontend/src/generationErrors.js` exports `GENERATION_ERROR_MESSAGES` and `toGenerationError(payload) → { code, message, retryable }`. It is plain JavaScript with JSDoc types because the test runner cannot import TypeScript, so `generationErrors.test.js` tests the real mapping instead of a copy.

`useItineraryStream`:
- stores `error` as that object, keeping the invalid-days suffix for `validation`;
- keeps the last prompt in a ref and exposes `retry()`;
- treats fetch failures as `unexpected`.

`App.tsx` renders the banner with `role="alert"` and, when `retryable`, a `<button type="button">Volver a intentar</button>` that is disabled while loading. `App.css` makes the banner a wrapping flex row.

### D10. Migration order

1. Build the foundation (`src/llm/`, retry, costs).
2. Move the memory updater and the validator to `generateText`.
3. Reduce calls: embedding, trip context, extraction.
4. Migrate the planner with `summary`.
5. Update the route and the frontend.

Run `npm test` after each step. Until step 4, some calls are still on Gemini only. This is safe because every call is independent.

### D11. Fallback rules

In `generateText`, a provider failure moves to the next provider unless the error is `budget_exhausted`, which is thrown at once. A non-retryable 4xx also moves to the fallback. A bad request can be specific to one provider's schema support, and trying the other provider costs one call.

When the last provider fails, its `LlmError` is thrown. Each provider attempt gets its own Langfuse generation (`<callName>:gemini`, `<callName>:groq`) with the model and usage. A fallback is logged with `logWarn` naming the call, the providers and the code.

*Alternative considered:* fall back only on `rate_limited` and `quota_exhausted`. Rejected: 5xx outages and schema rejections are the cases where a second provider helps most.

### D12. Trip context computed once and stored in graph state

- `services/promptBuilder.ts` splits in two:
  - `buildTripContext(prompt, userId, trace)` returns `{ toolData, chunks }`. It runs the extraction and tools (D13), and in parallel embeds the prompt once, then searches both collections.
  - `buildPromptFromContext(prompt, context)` builds `{ prompt, tracePrompt, usedPrivate }` with `buildAugmentedPrompt`.
- `retrieveContext` and `retrieveUserContext` take an optional precomputed `queryVector`. When it is given, they skip `embed()`.
- `orchestrator/state.ts` gains `tripContext: TripContext | null`.
- On the first pass, `planificadorNode` calls `buildTripContext` with the original prompt and returns it in the state update. Later passes reuse it.
- `generateItinerary(prompt, userId, options)` accepts an optional `options.tripContext` and builds it itself when it is missing. This keeps `eval-runner.ts` working unchanged.

Privacy: the state lives in memory for one graph invocation. `tripContext` is never passed to `logStep` or to Langfuse. Traces keep using `tracePrompt` and `OUTPUT_PRIVADO_OCULTO`.

### D13. Structured extraction instead of the tool loop

`services/tripContext.ts` (new) replaces `services/toolLoop.ts`:

1. One `generateText` call with `tripExtractionSchema`, `MAX_OUTPUT_TOKENS_TOOL_LOOP` and the existing "today is…" instruction, so relative dates resolve to the next occurrence.
2. If `city` is empty, return no tool data.
3. In code, request `getWeather(city, date)` for each trip date between today and today + 5 days, capped at 5 dates, and `getPlaces(city, category)` for each interest, in parallel. A tool error is logged and skipped.
4. Join the results as `[tool_name] {json}` entries and apply the existing `truncateToolData` with `MAX_TOOL_DATA_CHARS`.

When the extraction fails on both providers or Zod rejects it, the function logs the failure and returns empty tool data. Extraction must never fail the request.

`MAX_TOOL_LOOP_ITERATIONS` is removed. `MAX_OUTPUT_TOKENS_TOOL_LOOP` is renamed `MAX_OUTPUT_TOKENS_TRIP_EXTRACTION`.

*Alternative considered:* keep model-driven function calling with a cap of 2 iterations. Rejected: it still costs 2 calls, needs a third tool-message format for the fallback, and today the model only ever asks for weather and places for one city.

### D14. Summary from the planner

The planner system instruction asks for a `summary` of at most 500 characters in the user's language, covering destination, duration, trip type and main interests. These are the same rules `itinerarySummary.ts` uses today.

`generateItinerary` saves the history entry with `summary.slice(0, 500)`, or with the truncated original prompt when the summary is missing. `services/itinerarySummary.ts` and its test are removed. The history spec's behavior is unchanged.

## Risks / Trade-offs

- **The fallback's strict JSON schema rejects a construct, or the model ignores the schema.** Every property is required and `additionalProperties: false` is set. Groq's forum reports that `gpt-oss-120b` sometimes ignores the schema; Zod stays the final gate and the call then fails like any other error.
- **Groq keeps cutting its free tier** (reported: 10 requests per minute and 100 per day per model from 2026-12-14). It is only used when Gemini fails, so that is enough. Moving to another OpenAI-compatible provider only needs `GRK_BASE_URL`, `GRK_MODEL` and `GRK_API_KEY`.
- **Private document fragments reach the providers.** Groq has Zero Data Retention enabled. Gemini's free tier may use prompts to improve Google's products; this is tracked in SCRUM-11.
- **Itineraries differ in style depending on the provider that answered.** The validator judges every itinerary the same way, and the Langfuse generation name records the provider. Accepted.
- **Output quality changes with prompts tuned for Gemini, or with `summary` added to the planner.** Run `npm run eval` (judge stays on Gemini) before and after the planner migration and compare scores.
- **Extraction misses multi-city trips or unusual interests.** Only the first city is used and interests are limited to the 3 categories `getPlaces` supports, as the tool loop effectively did. The planner still has RAG and model knowledge.
- **Quota keyword detection misses the real message.** The error is shown as `rate_limited`, which is safe, and the keyword list is one constant.
- **Worst-case latency grows with the fallback.** Each call waits at most 30 s. With 5 calls, the worst case is still long, but it is rare and bounded.
- **The pricing entry does not match the configured model.** A startup warning (D8) catches it.
- **The budget variable is renamed in production.** `GEMINI_MAX_BUDGET_USD` stays as a fallback until Render is updated.
- **Graph state holds decrypted private fragments.** They live in memory only for one request, and the D12 rules keep them out of logs and traces.

## Migration Plan

1. Create a Groq API key (free, no card) and enable Zero Data Retention in its Data Controls. Add `GRK_API_KEY` and `LLM_MAX_BUDGET_USD` to Render and check that `GEMINI_API_KEY` and `GEMINI_MODEL` are set. The server starts without `GRK_API_KEY`, but then has no fallback.
2. Deploy the backend. The frontend is backward compatible in both directions: the new frontend treats a missing `code` as `unexpected`, and the old frontend ignores the new fields.
3. Deploy the frontend.
4. Rollback: redeploy the previous backend commit. There is no database or data migration. Keep `GEMINI_MAX_BUDGET_USD` in Render until the fallback variable is removed.

## Open Questions

- Should the eval judge use the fallback provider when Gemini is rate limited, or stay on Gemini only?

## Documentation updates

- `documentation/api-spec.yml`:
  - add `code` (`rate_limited`, `quota_exhausted`, `budget_exhausted`, `unexpected`, `validation`) and `retryable` to `ItineraryErrorEvent`;
  - add `stage: "llm"`;
  - state that a fatal error is followed by `done` with `status: "failed"`.
- `documentation/deployment.md`:
  - add `GRK_API_KEY`, `GRK_BASE_URL`, `GRK_MODEL` and `LLM_MAX_BUDGET_USD`;
  - describe Gemini as primary and Groq as the optional fallback for text generation, Gemini as the only provider for embeddings and images, and Zero Data Retention on Groq.
- `documentation/data.model.md`: no change.
