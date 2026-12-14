// llm/llmErrors.test.ts
//
// Run with: npx tsx --test src/llm/llmErrors.test.ts

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { classifyLlmError, LlmError } from "./llmErrors";

// Mimics OpenAiCompatibleHttpError (providers/openaiCompatible.ts): statusCode, body and fetch Headers.
function groqError(statusCode: number, body = "", headers: Record<string, string> = {}) {
  const err: any = new Error(`OpenAI-compatible endpoint returned ${statusCode}`);
  err.name = "OpenAiCompatibleHttpError";
  err.statusCode = statusCode;
  err.body = body;
  err.headers = new Headers(headers);
  return err;
}

// Mimics a Gemini error with google.rpc details.
function geminiError(status: number, details: object[] = []) {
  const err: any = new Error(`HTTP ${status}`);
  err.status = status;
  err.error = { code: status, details };
  return err;
}

describe("classifyLlmError - OpenAI-compatible fallback (Groq)", () => {
  test("429 is rate_limited, transient and user-retryable", () => {
    const result = classifyLlmError(groqError(429, '{"error":{"message":"Rate limit reached on tokens per minute (TPM)"}}'));
    assert.equal(result.code, "rate_limited");
    assert.equal(result.transient, true);
    assert.equal(result.retryable, true);
    assert.equal(result.status, 429);
  });

  test("429 reads Retry-After in seconds", () => {
    const result = classifyLlmError(groqError(429, "", { "Retry-After": "2" }));
    assert.equal(result.retryAfterMs, 2000);
  });

  test("429 on requests per day (RPD) is quota_exhausted and not transient", () => {
    const result = classifyLlmError(
      groqError(429, '{"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` on requests per day (RPD): Limit 1000, Used 1000"}}'),
    );
    assert.equal(result.code, "quota_exhausted");
    assert.equal(result.transient, false);
    assert.equal(result.retryable, false);
  });

  test("402 is quota_exhausted", () => {
    assert.equal(classifyLlmError(groqError(402)).code, "quota_exhausted");
  });

  test("429 on tokens per day (TPD) is quota_exhausted", () => {
    const result = classifyLlmError(groqError(429, '{"error":{"message":"Rate limit reached on tokens per day (TPD)"}}'));
    assert.equal(result.code, "quota_exhausted");
  });

  test("429 on requests per minute (RPM) stays rate_limited (temporary)", () => {
    const result = classifyLlmError(groqError(429, '{"error":{"message":"Rate limit reached on requests per minute (RPM)"}}'));
    assert.equal(result.code, "rate_limited");
  });

  test("503 is unexpected but transient", () => {
    const result = classifyLlmError(groqError(503));
    assert.equal(result.code, "unexpected");
    assert.equal(result.transient, true);
    assert.equal(result.retryable, true);
  });

  test("400 is unexpected and not transient", () => {
    const result = classifyLlmError(groqError(400, '{"message":"Invalid schema"}'));
    assert.equal(result.code, "unexpected");
    assert.equal(result.transient, false);
  });
});

describe("classifyLlmError - Gemini", () => {
  test("429 per-minute quota is rate_limited even if the message says quota", () => {
    const result = classifyLlmError(
      geminiError(429, [
        {
          "@type": "type.googleapis.com/google.rpc.QuotaFailure",
          violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }],
        },
        { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "7s" },
      ]),
    );
    assert.equal(result.code, "rate_limited");
    assert.equal(result.transient, true);
    assert.equal(result.retryAfterMs, 7000);
  });

  test("429 with a daily quota violation is quota_exhausted", () => {
    const result = classifyLlmError(
      geminiError(429, [
        {
          "@type": "type.googleapis.com/google.rpc.QuotaFailure",
          violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }],
        },
      ]),
    );
    assert.equal(result.code, "quota_exhausted");
  });

  test("429 with reason quota_exceeded is quota_exhausted", () => {
    const result = classifyLlmError(
      geminiError(429, [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "quota_exceeded" }]),
    );
    assert.equal(result.code, "quota_exhausted");
  });

  test("reads details from a JSON message (ApiError shape)", () => {
    const err: any = new Error(
      JSON.stringify({
        error: {
          code: 429,
          details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "3s" }],
        },
      }),
    );
    err.status = 429;
    const result = classifyLlmError(err);
    assert.equal(result.code, "rate_limited");
    assert.equal(result.retryAfterMs, 3000);
  });

  test("503 is transient", () => {
    assert.equal(classifyLlmError(geminiError(503)).transient, true);
  });
});

describe("classifyLlmError - other values", () => {
  test("a request timeout (AbortSignal.timeout) is unexpected and transient", () => {
    const err = new Error("The operation was aborted due to timeout");
    err.name = "TimeoutError";
    const result = classifyLlmError(err);
    assert.equal(result.code, "unexpected");
    assert.equal(result.transient, true);
  });

  test("an ECONNRESET in the cause is a network error", () => {
    const err: any = new Error("fetch failed");
    err.cause = { code: "ECONNRESET" };
    assert.equal(classifyLlmError(err).transient, true);
  });

  test("an existing LlmError is returned unchanged", () => {
    const original = new LlmError("budget_exhausted", "budget");
    assert.equal(classifyLlmError(original), original);
    assert.equal(original.retryable, false);
  });

  test("an unknown value is unexpected and not transient", () => {
    const result = classifyLlmError("something odd");
    assert.equal(result.code, "unexpected");
    assert.equal(result.transient, false);
    assert.equal(result.message, "something odd");
  });
});
