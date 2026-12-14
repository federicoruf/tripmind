// llm/types.ts
//
// Provider-neutral request and result for one text-generation call.

import type { TokenUsage } from "../utils/costLogger";
import type { LlmProvider } from "./llmErrors";

export type TextRequest = {
  system: string;
  user: string;
  // JSON output following this JSON Schema (strict on the fallback).
  jsonSchema?: Record<string, unknown>;
  // Name of the schema, required by the OpenAI-compatible json_schema mode.
  schemaName?: string;
  // JSON output without a schema (the prompt describes the shape).
  json?: boolean;
  maxTokens: number;
  temperature?: number;
};

export type TextResult = {
  text: string;
  usage: TokenUsage | null;
  // Model that answered, for cost logging and traces.
  model: string;
};

export interface TextProvider {
  readonly name: LlmProvider;
  model(): string;
  generate(request: TextRequest): Promise<TextResult>;
}
