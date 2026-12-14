// llm/llmErrors.ts
//
// One error type for every text-generation failure, whatever the provider.
// The route maps `code` and `retryable` to the SSE contract, and the retry
// and fallback logic read `transient` and `retryAfterMs`.

export type LlmErrorCode =
  | "rate_limited"
  | "quota_exhausted"
  | "budget_exhausted"
  | "unexpected";

export type LlmProvider = "gemini" | "groq";

type LlmErrorOptions = {
  // True when trying the same provider again can succeed (429, 5xx, network).
  transient?: boolean;
  // Wait suggested by the provider (Retry-After / RetryInfo), if any.
  retryAfterMs?: number | null;
  status?: number | null;
  provider?: LlmProvider;
  cause?: unknown;
};

export class LlmError extends Error {
  readonly code: LlmErrorCode;
  // True when the user can usefully try again ("Try again" button).
  readonly retryable: boolean;
  readonly transient: boolean;
  readonly retryAfterMs: number | null;
  readonly status: number | null;
  provider: LlmProvider | undefined;
  // Original provider error, for logs. Declared here because the ES2020 lib
  // has no `Error.cause`.
  readonly cause: unknown;

  constructor(code: LlmErrorCode, message: string, options: LlmErrorOptions = {}) {
    super(message);
    this.cause = options.cause;
    this.name = "LlmError";
    this.code = code;
    this.retryable = code === "rate_limited" || code === "unexpected";
    this.transient = options.transient ?? false;
    this.retryAfterMs = options.retryAfterMs ?? null;
    this.status = options.status ?? null;
    this.provider = options.provider;
  }
}

// Words in an OpenAI-compatible error body (Groq by default) that mean a
// daily or account limit is reached, not a per-minute one. Groq names the
// exhausted limit, e.g. "... on requests per day (RPD)" or "tokens per day
// (TPD)". The text is not documented, so a miss is treated as
// `rate_limited`, the safe direction: the user sees a retry button that may
// not help.
export const FALLBACK_QUOTA_KEYWORDS = /per day|\bRPD\b|\bTPD\b|daily|quota|insufficient|billing/i;

const TRANSIENT_STATUSES = new Set([500, 502, 503, 504]);

// Network-level failures thrown before any HTTP status exists (fetch,
// AbortSignal.timeout, the Gemini SDK).
const NETWORK_ERROR_NAMES = new Set([
  "FetchError",
  "AbortError",
  "TimeoutError",
]);
const NETWORK_ERROR_CODES = new Set(["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN"]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function parseRetryAfterHeader(headers: unknown): number | null {
  const get = asRecord(headers)?.get;
  if (typeof get !== "function") return null;
  const raw = (get as (name: string) => string | null).call(headers, "retry-after");
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(raw);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function classifyOpenAiCompatible(err: Record<string, unknown>, status: number): LlmError {
  const body = typeof err.body === "string" ? err.body : "";
  const retryAfterMs = parseRetryAfterHeader(err.headers);
  const cause = err;

  if (status === 402 || (status === 429 && FALLBACK_QUOTA_KEYWORDS.test(body))) {
    return new LlmError("quota_exhausted", "Fallback provider daily or account limit reached", { status, cause });
  }
  if (status === 429) {
    return new LlmError("rate_limited", "Fallback provider rate limit", {
      status,
      transient: true,
      retryAfterMs,
      cause,
    });
  }
  return new LlmError("unexpected", `Fallback provider error ${status}`, {
    status,
    transient: TRANSIENT_STATUSES.has(status),
    retryAfterMs,
    cause,
  });
}

function geminiDetails(err: Record<string, unknown>): Record<string, unknown>[] {
  const nested = asRecord(err.error)?.details;
  if (Array.isArray(nested)) return nested.filter((d): d is Record<string, unknown> => asRecord(d) !== null);
  // @google/genai's ApiError puts the JSON response body in `message`.
  if (typeof err.message === "string") {
    try {
      const parsed = asRecord(JSON.parse(err.message));
      const details = asRecord(parsed?.error)?.details;
      if (Array.isArray(details)) return details.filter((d): d is Record<string, unknown> => asRecord(d) !== null);
    } catch {
      // Not JSON: no details.
    }
  }
  return [];
}

function classifyGemini(err: Record<string, unknown>, status: number): LlmError {
  const details = geminiDetails(err);
  const typeOf = (d: Record<string, unknown>) => String(d["@type"] ?? "");
  const cause = err;

  const retryDelay = details.find((d) => typeOf(d).includes("RetryInfo"))?.retryDelay;
  const retrySeconds = typeof retryDelay === "string" ? parseFloat(retryDelay) : NaN;
  const retryAfterMs = Number.isFinite(retrySeconds) ? retrySeconds * 1000 : null;

  if (status === 429) {
    // Gemini says "quota exceeded" for per-minute limits too, so the message
    // cannot be trusted. Only daily quotas (or the explicit reason) are final.
    const reason = details.find((d) => typeOf(d).includes("ErrorInfo"))?.reason;
    const violations = details
      .filter((d) => typeOf(d).includes("QuotaFailure"))
      .flatMap((d) => (Array.isArray(d.violations) ? d.violations : []))
      .map((v) => JSON.stringify(v));
    const isDaily = violations.some((v) => /PerDay/i.test(v));
    if (reason === "quota_exceeded" || isDaily) {
      return new LlmError("quota_exhausted", "Gemini daily quota reached", { status, cause });
    }
    return new LlmError("rate_limited", "Gemini rate limit", { status, transient: true, retryAfterMs, cause });
  }
  return new LlmError("unexpected", `Gemini error ${status}`, {
    status,
    transient: TRANSIENT_STATUSES.has(status),
    retryAfterMs,
    cause,
  });
}

function isNetworkError(err: Record<string, unknown>): boolean {
  if (typeof err.name === "string" && NETWORK_ERROR_NAMES.has(err.name)) return true;
  if (typeof err.code === "string" && NETWORK_ERROR_CODES.has(err.code)) return true;
  const cause = asRecord(err.cause);
  return typeof cause?.code === "string" && NETWORK_ERROR_CODES.has(cause.code);
}

/**
 * Turns any thrown value into an LlmError. OpenAI-compatible errors
 * (providers/openaiCompatible.ts) carry `statusCode`, `body` and `headers`;
 * Gemini errors carry `status` and google.rpc details.
 */
export function classifyLlmError(err: unknown): LlmError {
  if (err instanceof LlmError) return err;

  const record = asRecord(err);
  if (record) {
    if (typeof record.statusCode === "number") return classifyOpenAiCompatible(record, record.statusCode);
    const geminiStatus = typeof record.status === "number" ? record.status : asRecord(record.error)?.code;
    if (typeof geminiStatus === "number") return classifyGemini(record, geminiStatus);
    if (isNetworkError(record)) {
      return new LlmError("unexpected", "Network error calling the LLM provider", { transient: true, cause: err });
    }
  }

  const message = err instanceof Error ? err.message : String(err);
  return new LlmError("unexpected", message, { cause: err });
}
