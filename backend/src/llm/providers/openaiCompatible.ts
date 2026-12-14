// llm/providers/openaiCompatible.ts
//
// Fallback text-generation provider: any endpoint that speaks the OpenAI
// Chat Completions API. Groq by default; another provider only needs
// GRK_BASE_URL, GRK_MODEL and GRK_API_KEY. Plain `fetch`, no SDK.
// Retries and the fallback decision live in llm/textGeneration.ts.

import type { TextProvider, TextRequest, TextResult } from "../types";
import { fromOpenAiUsage } from "../usage";

export const DEFAULT_FALLBACK_BASE_URL = "https://api.groq.com/openai/v1";
export const DEFAULT_FALLBACK_MODEL = "openai/gpt-oss-120b";

// Upper bound for one HTTP call, so a hung request cannot block the SSE
// response forever.
const REQUEST_TIMEOUT_MS = 60_000;

type FetchFn = typeof fetch;
let fetchImpl: FetchFn = (...args) => fetch(...args);

/**
 * HTTP error from the endpoint. Same shape (`statusCode`, `body`,
 * `headers`) that classifyLlmError reads.
 */
export class OpenAiCompatibleHttpError extends Error {
  readonly statusCode: number;
  readonly body: string;
  readonly headers: Headers;

  constructor(statusCode: number, body: string, headers: Headers) {
    // The body may describe the limit hit; it never contains the prompt.
    super(`OpenAI-compatible endpoint returned ${statusCode}`);
    this.name = "OpenAiCompatibleHttpError";
    this.statusCode = statusCode;
    this.body = body;
    this.headers = headers;
  }
}

export function fallbackConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    apiKey: env.GRK_API_KEY?.trim() ?? "",
    baseUrl: (env.GRK_BASE_URL?.trim() || DEFAULT_FALLBACK_BASE_URL).replace(/\/+$/, ""),
    model: env.GRK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL,
  };
}

/** True when the fallback provider should be used. */
export function isFallbackConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return fallbackConfig(env).apiKey.length > 0;
}

function responseFormat(request: TextRequest) {
  if (request.jsonSchema) {
    return {
      type: "json_schema",
      json_schema: { name: request.schemaName ?? "response", schema: request.jsonSchema, strict: true },
    };
  }
  if (request.json) return { type: "json_object" };
  return undefined;
}

/** Request body for POST /chat/completions. Exported for tests. */
export function buildRequestBody(request: TextRequest, model: string): Record<string, unknown> {
  const format = responseFormat(request);
  return {
    model,
    messages: [
      { role: "system", content: request.system },
      { role: "user", content: request.user },
    ],
    max_tokens: request.maxTokens,
    ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
    ...(format ? { response_format: format } : {}),
  };
}

export const openAiCompatibleProvider: TextProvider = {
  name: "groq",

  model() {
    return fallbackConfig().model;
  },

  async generate(request: TextRequest): Promise<TextResult> {
    const { apiKey, baseUrl, model } = fallbackConfig();
    const response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(buildRequestBody(request, model)),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new OpenAiCompatibleHttpError(response.status, await response.text(), response.headers);
    }

    const data = (await response.json()) as {
      choices?: { message?: { content?: string | null } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      model?: string;
    };
    return {
      text: data.choices?.[0]?.message?.content ?? "",
      usage: fromOpenAiUsage(data.usage),
      model,
    };
  },
};

// Tests only: replaces the HTTP client.
export function _setFetchForTests(fake: FetchFn | null): void {
  fetchImpl = fake ?? ((...args) => fetch(...args));
}
