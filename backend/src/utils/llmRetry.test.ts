// utils/llmRetry.test.ts
//
// Run with: npx tsx --test src/utils/llmRetry.test.ts

import { describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import { withRetry } from "./llmRetry";
import { LlmError } from "../llm/llmErrors";

// Error shape of the OpenAI-compatible fallback (statusCode, body, headers).
function groqError(statusCode: number, body = "", headers: Record<string, string> = {}) {
  const err: any = new Error(`Status ${statusCode}`);
  err.statusCode = statusCode;
  err.body = body;
  err.headers = new Headers(headers);
  return err;
}

// Records the requested waits instead of sleeping.
function fakeSleep() {
  const waits: number[] = [];
  return { waits, sleep: async (ms: number) => void waits.push(ms) };
}

describe("withRetry", () => {
  test("returns the result without retrying when fn succeeds", async () => {
    const fn = mock.fn(async () => "ok");
    const { sleep, waits } = fakeSleep();

    assert.equal(await withRetry(fn, { sleep }), "ok");
    assert.equal(fn.mock.callCount(), 1);
    assert.deepEqual(waits, []);
  });

  test("retries a 429 and returns the later success", async () => {
    let call = 0;
    const fn = mock.fn(async () => {
      call++;
      if (call < 3) throw groqError(429);
      return "ok-third";
    });
    const { sleep, waits } = fakeSleep();

    assert.equal(await withRetry(fn, { sleep }), "ok-third");
    assert.equal(fn.mock.callCount(), 3);
    assert.deepEqual(waits, [1250, 2250]); // 1 s, 2 s backoff plus margin
  });

  test("retries 5xx errors", async () => {
    let call = 0;
    const fn = mock.fn(async () => {
      call++;
      if (call < 2) throw groqError(503);
      return "ok";
    });
    const { sleep } = fakeSleep();

    assert.equal(await withRetry(fn, { sleep }), "ok");
    assert.equal(fn.mock.callCount(), 2);
  });

  test("throws rate_limited after the last attempt", async () => {
    const fn = mock.fn(async () => {
      throw groqError(429);
    });
    const { sleep } = fakeSleep();

    await assert.rejects(
      () => withRetry(fn, { sleep }),
      (err: unknown) => err instanceof LlmError && err.code === "rate_limited",
    );
    assert.equal(fn.mock.callCount(), 3);
  });

  test("does not retry quota_exhausted", async () => {
    const fn = mock.fn(async () => {
      throw groqError(429, '{"error":{"message":"Rate limit reached on requests per day (RPD)"}}');
    });
    const { sleep } = fakeSleep();

    await assert.rejects(
      () => withRetry(fn, { sleep }),
      (err: unknown) => err instanceof LlmError && err.code === "quota_exhausted",
    );
    assert.equal(fn.mock.callCount(), 1);
  });

  test("does not retry a non-transient 4xx", async () => {
    const fn = mock.fn(async () => {
      throw groqError(401);
    });
    const { sleep } = fakeSleep();

    await assert.rejects(() => withRetry(fn, { sleep }), LlmError);
    assert.equal(fn.mock.callCount(), 1);
  });

  test("honors Retry-After", async () => {
    let call = 0;
    const fn = mock.fn(async () => {
      call++;
      if (call < 2) throw groqError(429, "", { "Retry-After": "2" });
      return "ok";
    });
    const { sleep, waits } = fakeSleep();

    await withRetry(fn, { sleep });
    assert.deepEqual(waits, [2250]);
  });

  test("stops when the next wait would pass the total cap", async () => {
    const fn = mock.fn(async () => {
      throw groqError(429, "", { "Retry-After": "20" });
    });
    const { sleep, waits } = fakeSleep();

    await assert.rejects(
      () => withRetry(fn, { sleep, maxTotalWaitMs: 15_000 }),
      (err: unknown) => err instanceof LlmError && err.code === "rate_limited",
    );
    assert.equal(fn.mock.callCount(), 1);
    assert.deepEqual(waits, []);
  });

  test("the total wait never exceeds the cap", async () => {
    const fn = mock.fn(async () => {
      throw groqError(429, "", { "Retry-After": "6" });
    });
    const { sleep, waits } = fakeSleep();

    await assert.rejects(() => withRetry(fn, { sleep, maxAttempts: 5, maxTotalWaitMs: 15_000 }));
    const total = waits.reduce((sum, ms) => sum + ms, 0);
    assert.ok(total <= 15_000, `waited ${total} ms`);
    assert.deepEqual(waits, [6250, 6250]);
  });
});
