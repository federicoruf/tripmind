# Generation Errors Specification

## Purpose

Defines how itinerary generation chooses and falls back between text-generation providers, retries calls, classifies failures, enforces the budget and the required configuration, and reports failures to the client as typed SSE error events.

## Requirements

### Requirement: Gemini is the primary text-generation provider
Every text-generation call made while producing an itinerary (trip extraction, itinerary planning, quality validation, travel-memory update) SHALL be sent first to Gemini, using the model named by `GEMINI_MODEL`. Embeddings and image identification SHALL use Gemini only.

#### Scenario: Successful generation on the primary provider
- **WHEN** an authenticated user sends `POST /api/itinerary/stream` with a valid prompt and Gemini responds normally
- **THEN** the stream contains one `day` event per generated day and ends with `done` with `status: "complete"`, or with `status: "partial"` plus a `validation` error, exactly as before, and no text-generation call is sent to the fallback provider

#### Scenario: Embedding and image features keep working
- **WHEN** a user uploads a document or identifies a place from a photo
- **THEN** the request succeeds as it did before this change, using Gemini

### Requirement: An optional OpenAI-compatible provider is the fallback
When `GRK_API_KEY` is set and a Gemini text-generation call still fails after its retries, the system SHALL send the same call to the OpenAI-compatible endpoint at `GRK_BASE_URL` with `GRK_MODEL` (defaults: Groq and `openai/gpt-oss-120b`), for any failure except `budget_exhausted`. Without `GRK_API_KEY`, the Gemini failure SHALL be returned. The error code SHALL be the last provider's classification.

#### Scenario: Gemini rate limited, fallback answers
- **WHEN** Gemini answers 429 on every attempt for the planning call and the fallback answers normally
- **THEN** the itinerary is generated from the fallback's answer and the user sees no error

#### Scenario: Gemini quota exhausted
- **WHEN** Gemini reports an exhausted daily quota
- **THEN** the call is not retried on Gemini and is sent to the fallback immediately

#### Scenario: Both providers fail
- **WHEN** Gemini fails after its retries and the fallback then answers 429 after its retries
- **THEN** the request fails with `code: "rate_limited"`

#### Scenario: No fallback configured
- **WHEN** `GRK_API_KEY` is not set and Gemini reports an exhausted quota
- **THEN** no other provider is called and the request fails with `code: "quota_exhausted"`

#### Scenario: Budget exhausted skips the fallback
- **WHEN** the USD budget is reached before a text-generation call
- **THEN** no provider is called and the failure is classified as `budget_exhausted`

### Requirement: Transient provider failures are retried
A text-generation call that fails with HTTP 429, a 5xx status or a network error SHALL be retried on the same provider with exponential backoff, using the provider's `Retry-After` value when present. Each provider SHALL be attempted at most 3 times per call, with at most 15 seconds of total wait, so one call waits at most 30 seconds including the fallback.

#### Scenario: Rate limit recovers on the same provider
- **WHEN** Gemini answers 429 to the first attempt and succeeds on the second
- **THEN** the call returns Gemini's result and the fallback is not called

#### Scenario: Retry-After is honored within the cap
- **WHEN** the provider answers 429 with `Retry-After: 2`
- **THEN** the next attempt on that provider starts about 2 seconds later

#### Scenario: Wait cap per provider
- **WHEN** Gemini keeps answering 429 with a retry delay larger than its remaining 15-second allowance
- **THEN** the system stops retrying Gemini and moves to the fallback without waiting

#### Scenario: Non-transient errors are not retried
- **WHEN** a provider answers with a 4xx status other than 429
- **THEN** that provider is attempted only once for the call

### Requirement: Provider failures are classified
When a text-generation call fails on a provider, the system SHALL classify it as `rate_limited` (429 persisted after retries), `quota_exhausted` (the provider reports that the plan, daily, monthly or account limit is reached), `budget_exhausted` (the configured USD budget is reached) or `unexpected` (anything else). `quota_exhausted` SHALL NOT be retried on the same provider.

#### Scenario: Quota exhausted is not retried
- **WHEN** a provider reports that the account or plan quota is exhausted
- **THEN** that provider is attempted once and the failure is classified as `quota_exhausted`

#### Scenario: Unknown failure
- **WHEN** a call fails with an error that is neither a rate limit, a quota error nor a budget error
- **THEN** the failure is classified as `unexpected`

### Requirement: Generation failures are sent as typed SSE errors
When itinerary generation fails because of a classified LLM failure, the stream SHALL send exactly one `event: error` whose data contains `stage`, `code`, `message` and `retryable`, followed by `event: done` with `status: "failed"`. `retryable` SHALL be `true` only for `rate_limited` and `unexpected`.

#### Scenario: Both providers rate limited
- **WHEN** the planning call fails with 429 on Gemini and then on the fallback
- **THEN** the stream sends `error` with `code: "rate_limited"` and `retryable: true`, then `done` with `status: "failed"`, and then closes

#### Scenario: Quota exhausted on the last provider
- **WHEN** Gemini fails and the fallback reports an exhausted quota, or Gemini reports an exhausted quota and no fallback is configured
- **THEN** the stream sends `error` with `code: "quota_exhausted"` and `retryable: false`, then `done` with `status: "failed"`

#### Scenario: Unexpected failure sends a single error
- **WHEN** generation throws an unclassified error
- **THEN** the stream sends exactly one `error` event, with `code: "unexpected"` and `retryable: true`, then `done` with `status: "failed"`

### Requirement: Travel memory is updated after delivery
The system SHALL update the travel memory in the background, from the original prompt, only when at least one day was sent. The days, `done` and the closing of the stream SHALL NOT wait for that update. A failure reading or updating the memory SHALL only be logged. An update in progress MAY be lost if the server restarts.

#### Scenario: Stream closes before the memory is updated
- **WHEN** a complete or partial itinerary is delivered
- **THEN** the stream closes right after `done`, and the travel memory is then updated once from the original prompt

#### Scenario: Memory update failure does not fail the request
- **WHEN** reading the previous travel memory fails, or the update fails on both providers
- **THEN** the itinerary is still delivered with its usual `done` event and the failure is logged

#### Scenario: Failed generation
- **WHEN** the generation delivers no days
- **THEN** the travel memory is not updated

### Requirement: Validation errors carry a code
The existing error sent when the itinerary did not fully pass quality validation SHALL keep its current fields and add `code: "validation"` and `retryable: false`.

#### Scenario: Itinerary delivered without full validation
- **WHEN** the validator still rejects the itinerary after the last allowed attempt
- **THEN** the days are emitted, the `error` event contains `stage: "validation"`, `code: "validation"`, `retryable: false`, `motivos` and `emittedDays`, and `done` has `status: "partial"`

### Requirement: The USD budget cap stops provider calls
Before each text-generation call, the system SHALL compare the accumulated logged cost against `LLM_MAX_BUDGET_USD`, falling back to `GEMINI_MAX_BUDGET_USD` when the new variable is unset. When the budget is reached, no provider call SHALL be made and the failure SHALL be classified as `budget_exhausted`.

#### Scenario: Budget reached
- **WHEN** `LLM_MAX_BUDGET_USD=0` and a user requests an itinerary
- **THEN** no text-generation request is sent to either provider and the stream sends `error` with `code: "budget_exhausted"` and `retryable: false`, then `done` with `status: "failed"`

#### Scenario: Legacy budget variable
- **WHEN** only `GEMINI_MAX_BUDGET_USD` is set
- **THEN** its value is used as the budget

### Requirement: Every text-generation call is cost-logged
The system SHALL log the token usage and USD cost of every text-generation call, including the planning call, using the pricing of the model that answered. At startup, the system SHALL log a warning for each configured model that has no pricing entry.

#### Scenario: Calls are counted with the answering model
- **WHEN** an itinerary is generated and the validation call falls back to the OpenAI-compatible provider
- **THEN** the cost log has entries for the extraction, planning and memory calls with `GEMINI_MODEL`, and for the validation call with `GRK_MODEL` at a cost of 0

#### Scenario: Unknown model pricing
- **WHEN** the server starts with a `GEMINI_MODEL` or `GRK_MODEL` that has no pricing entry
- **THEN** a warning is logged saying the cost cannot be computed and the budget cap will not account for it

### Requirement: Provider configuration is required at startup
The server SHALL refuse to start, with a log line naming the missing variable, when `GEMINI_API_KEY` or `GEMINI_MODEL` is not set. At startup it SHALL log whether the fallback provider is enabled and which model it uses. API keys SHALL never be written to logs or traces.

#### Scenario: Missing primary key
- **WHEN** the backend starts without `GEMINI_API_KEY`
- **THEN** the process exits with an error naming `GEMINI_API_KEY`

#### Scenario: Missing primary model
- **WHEN** the backend starts without `GEMINI_MODEL`
- **THEN** the process exits with an error naming `GEMINI_MODEL`

#### Scenario: Fallback not configured
- **WHEN** the backend starts without `GRK_API_KEY`
- **THEN** the server starts and logs that the fallback is disabled
