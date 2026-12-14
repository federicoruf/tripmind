// llm/usage.ts
//
// Converts each provider's usage report to the provider-neutral TokenUsage
// used by costLogger and Langfuse `usageDetails`.

import type { TokenUsage } from "../utils/costLogger";

type GeminiUsageMetadata = {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
};

type OpenAiUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
};

export function fromGeminiUsage(meta: GeminiUsageMetadata | undefined | null): TokenUsage | null {
  if (!meta) return null;
  const input = meta.promptTokenCount ?? 0;
  const output = meta.candidatesTokenCount ?? 0;
  return { input, output, total: meta.totalTokenCount ?? input + output };
}

export function fromOpenAiUsage(usage: OpenAiUsage | undefined | null): TokenUsage | null {
  if (!usage) return null;
  const input = usage.prompt_tokens ?? 0;
  const output = usage.completion_tokens ?? 0;
  return { input, output, total: usage.total_tokens ?? input + output };
}
