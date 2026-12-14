// llm/textGeneration.test.ts
//
// Run with: npx tsx --test src/llm/textGeneration.test.ts

import { afterEach, beforeEach, describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import { generateText } from "./textGeneration";
import { LlmError } from "./llmErrors";
import type { TextProvider, TextRequest } from "./types";
import { getLogs, getTotalCost } from "../utils/costLogger";

const REQUEST: TextRequest = { system: "sys", user: "hola", maxTokens: 50 };
const noSleep = async () => {};

// Error shape thrown by providers/openaiCompatible.ts (Groq).
function groqError(statusCode: number, body = "") {
  const err: any = new Error(`Status ${statusCode}`);
  err.statusCode = statusCode;
  err.body = body;
  err.headers = new Headers();
  return err;
}

function geminiError(status: number) {
  const err: any = new Error(`HTTP ${status}`);
  err.status = status;
  err.error = { code: status, details: [] };
  return err;
}

function fakeProvider(name: "gemini" | "groq", model: string, impl: () => Promise<string>) {
  const generate = mock.fn(async () => ({
    text: await impl(),
    usage: { input: 10, output: 5, total: 15 },
    model,
  }));
  const provider: TextProvider = { name, model: () => model, generate };
  return { provider, generate };
}

describe("generateText", () => {
  beforeEach(() => {
    process.env.LLM_MAX_BUDGET_USD = String(getTotalCost() + 100);
  });
  afterEach(() => {
    delete process.env.LLM_MAX_BUDGET_USD;
  });

  const GROQ_MODEL = "openai/gpt-oss-120b";

  test("uses Gemini when it answers and never calls the fallback", async () => {
    const gemini = fakeProvider("gemini", "gemini-3.1-flash-lite", async () => "from gemini");
    const groq = fakeProvider("groq", GROQ_MODEL, async () => "from groq");

    const result = await generateText(REQUEST, { callName: "test", providers: [gemini.provider, groq.provider], sleep: noSleep });

    assert.equal(result.text, "from gemini");
    assert.equal(result.provider, "gemini");
    assert.equal(groq.generate.mock.callCount(), 0);
  });

  test("falls back to Groq after Gemini's 429 retries are exhausted", async () => {
    const gemini = fakeProvider("gemini", "gemini-3.1-flash-lite", async () => {
      throw geminiError(429);
    });
    const groq = fakeProvider("groq", GROQ_MODEL, async () => "from groq");

    const result = await generateText(REQUEST, { callName: "test", providers: [gemini.provider, groq.provider], sleep: noSleep });

    assert.equal(result.text, "from groq");
    assert.equal(result.provider, "groq");
    assert.equal(gemini.generate.mock.callCount(), 3);
    assert.equal(groq.generate.mock.callCount(), 1);
  });

  test("Gemini daily quota goes to Groq at once, without retries", async () => {
    const gemini = fakeProvider("gemini", "gemini-3.1-flash-lite", async () => {
      const err = geminiError(429);
      err.error.details = [
        {
          "@type": "type.googleapis.com/google.rpc.QuotaFailure",
          violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }],
        },
      ];
      throw err;
    });
    const groq = fakeProvider("groq", GROQ_MODEL, async () => "from groq");

    const result = await generateText(REQUEST, { callName: "test", providers: [gemini.provider, groq.provider], sleep: noSleep });

    assert.equal(result.provider, "groq");
    assert.equal(gemini.generate.mock.callCount(), 1);
  });

  test("a non-transient 4xx on Gemini also falls back to Groq", async () => {
    const gemini = fakeProvider("gemini", "gemini-3.1-flash-lite", async () => {
      throw geminiError(400);
    });
    const groq = fakeProvider("groq", GROQ_MODEL, async () => "from groq");

    const result = await generateText(REQUEST, { callName: "test", providers: [gemini.provider, groq.provider], sleep: noSleep });

    assert.equal(result.provider, "groq");
  });

  test("when both fail, throws the last provider's classified error", async () => {
    const gemini = fakeProvider("gemini", "gemini-3.1-flash-lite", async () => {
      throw geminiError(503);
    });
    const groq = fakeProvider("groq", GROQ_MODEL, async () => {
      throw groqError(429, '{"error":{"message":"Rate limit reached on requests per day (RPD)"}}');
    });

    await assert.rejects(
      () => generateText(REQUEST, { callName: "test", providers: [gemini.provider, groq.provider], sleep: noSleep }),
      (err: unknown) => err instanceof LlmError && err.code === "quota_exhausted" && err.provider === "groq",
    );
  });

  test("without a fallback, Gemini's error is returned as is", async () => {
    const gemini = fakeProvider("gemini", "gemini-3.1-flash-lite", async () => {
      throw geminiError(429);
    });

    await assert.rejects(
      () => generateText(REQUEST, { callName: "test", providers: [gemini.provider], sleep: noSleep }),
      (err: unknown) => err instanceof LlmError && err.code === "rate_limited" && err.provider === "gemini",
    );
    assert.equal(gemini.generate.mock.callCount(), 3);
  });

  test("an exhausted budget calls no provider and does not fall back", async () => {
    process.env.LLM_MAX_BUDGET_USD = "0";
    const gemini = fakeProvider("gemini", "gemini-3.1-flash-lite", async () => "x");
    const groq = fakeProvider("groq", GROQ_MODEL, async () => "y");

    await assert.rejects(
      () => generateText(REQUEST, { callName: "test", providers: [gemini.provider, groq.provider], sleep: noSleep }),
      (err: unknown) => err instanceof LlmError && err.code === "budget_exhausted",
    );
    assert.equal(gemini.generate.mock.callCount(), 0);
    assert.equal(groq.generate.mock.callCount(), 0);
  });

  test("logs the cost with the model that answered (free fallback costs 0)", async () => {
    const gemini = fakeProvider("gemini", "gemini-3.1-flash-lite", async () => {
      throw geminiError(400);
    });
    const groq = fakeProvider("groq", GROQ_MODEL, async () => "ok");

    await generateText(REQUEST, { callName: "cost-check", providers: [gemini.provider, groq.provider], sleep: noSleep });

    const last = getLogs()[getLogs().length - 1];
    assert.equal(last.route, "cost-check");
    assert.equal(last.model, GROQ_MODEL);
    assert.equal(last.costUsd, 0);
  });
});
