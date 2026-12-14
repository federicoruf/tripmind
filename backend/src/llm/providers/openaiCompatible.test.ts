// llm/providers/openaiCompatible.test.ts
//
// Run with: npx tsx --test src/llm/providers/openaiCompatible.test.ts

import { afterEach, beforeEach, describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import {
  _setFetchForTests,
  buildRequestBody,
  DEFAULT_FALLBACK_BASE_URL,
  DEFAULT_FALLBACK_MODEL,
  fallbackConfig,
  isFallbackConfigured,
  openAiCompatibleProvider,
  OpenAiCompatibleHttpError,
} from "./openaiCompatible";
import { classifyLlmError } from "../llmErrors";
import type { TextRequest } from "../types";

const REQUEST: TextRequest = { system: "sys", user: "hola", maxTokens: 50 };
const SCHEMA = { type: "object", properties: { city: { type: "string" } }, required: ["city"], additionalProperties: false };

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("fallbackConfig", () => {
  test("defaults to Groq and gpt-oss-120b", () => {
    const config = fallbackConfig({ GRK_API_KEY: "k" });
    assert.equal(config.baseUrl, DEFAULT_FALLBACK_BASE_URL);
    assert.equal(config.model, DEFAULT_FALLBACK_MODEL);
  });

  test("custom base URL loses its trailing slash; blank values use the defaults", () => {
    assert.equal(fallbackConfig({ GRK_BASE_URL: "https://example.test/v1/" }).baseUrl, "https://example.test/v1");
    assert.equal(fallbackConfig({ GRK_MODEL: "  " }).model, DEFAULT_FALLBACK_MODEL);
  });

  test("is configured only when GRK_API_KEY has a value", () => {
    assert.equal(isFallbackConfigured({}), false);
    assert.equal(isFallbackConfigured({ GRK_API_KEY: "   " }), false);
    assert.equal(isFallbackConfigured({ GRK_API_KEY: "k" }), true);
  });
});

describe("buildRequestBody", () => {
  test("strict json_schema when a schema is given", () => {
    const body = buildRequestBody({ ...REQUEST, jsonSchema: SCHEMA, schemaName: "trip_extraction" }, "m");
    assert.deepEqual(body.response_format, {
      type: "json_schema",
      json_schema: { name: "trip_extraction", schema: SCHEMA, strict: true },
    });
    assert.deepEqual(body.messages, [
      { role: "system", content: "sys" },
      { role: "user", content: "hola" },
    ]);
    assert.equal(body.max_tokens, 50);
    assert.equal("temperature" in body, false);
  });

  test("json_object without a schema, and no response_format for plain text", () => {
    assert.deepEqual(buildRequestBody({ ...REQUEST, json: true }, "m").response_format, { type: "json_object" });
    assert.equal("response_format" in buildRequestBody(REQUEST, "m"), false);
  });
});

describe("openAiCompatibleProvider.generate", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.GRK_API_KEY = "test-key";
    delete process.env.GRK_BASE_URL;
    delete process.env.GRK_MODEL;
  });
  afterEach(() => {
    _setFetchForTests(null);
    process.env = { ...saved };
  });

  test("posts to /chat/completions with the key and returns text, usage and model", async () => {
    const fetchMock = mock.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      jsonResponse(200, {
        choices: [{ message: { content: '{"city":"Lisboa"}' } }],
        usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 },
      }),
    );
    _setFetchForTests(fetchMock as unknown as typeof fetch);

    const result = await openAiCompatibleProvider.generate({ ...REQUEST, jsonSchema: SCHEMA });

    const [url, init] = fetchMock.mock.calls[0].arguments;
    assert.equal(url, `${DEFAULT_FALLBACK_BASE_URL}/chat/completions`);
    assert.equal((init!.headers as Record<string, string>).Authorization, "Bearer test-key");
    assert.equal(JSON.parse(String(init!.body)).model, DEFAULT_FALLBACK_MODEL);
    assert.deepEqual(result, {
      text: '{"city":"Lisboa"}',
      usage: { input: 12, output: 5, total: 17 },
      model: DEFAULT_FALLBACK_MODEL,
    });
  });

  test("a 429 throws an HTTP error that is classified with its retry-after", async () => {
    _setFetchForTests((async () =>
      jsonResponse(429, '{"error":{"message":"Rate limit reached on requests per minute (RPM)"}}', {
        "retry-after": "3",
      })) as unknown as typeof fetch);

    const err = await openAiCompatibleProvider.generate(REQUEST).then(
      () => assert.fail("should throw"),
      (e: unknown) => e,
    );

    assert.ok(err instanceof OpenAiCompatibleHttpError);
    const classified = classifyLlmError(err);
    assert.equal(classified.code, "rate_limited");
    assert.equal(classified.retryAfterMs, 3000);
  });

  test("a daily-limit 429 is quota_exhausted", async () => {
    _setFetchForTests((async () =>
      jsonResponse(429, '{"error":{"message":"Rate limit reached on tokens per day (TPD)"}}')) as unknown as typeof fetch);

    const err = await openAiCompatibleProvider.generate(REQUEST).catch((e: unknown) => e);
    assert.equal(classifyLlmError(err).code, "quota_exhausted");
  });

  test("a network failure is classified as transient unexpected", async () => {
    _setFetchForTests((async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
    }) as unknown as typeof fetch);

    const err = await openAiCompatibleProvider.generate(REQUEST).catch((e: unknown) => e);
    const classified = classifyLlmError(err);
    assert.equal(classified.code, "unexpected");
    assert.equal(classified.transient, true);
  });

  test("the error message never includes the API key", async () => {
    _setFetchForTests((async () => jsonResponse(401, '{"error":{"message":"Invalid API Key"}}')) as unknown as typeof fetch);

    const err = (await openAiCompatibleProvider.generate(REQUEST).catch((e: unknown) => e)) as Error;
    assert.ok(!err.message.includes("test-key"));
  });
});
