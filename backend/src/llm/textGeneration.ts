// llm/textGeneration.ts
//
// The only entry point for text generation. Tries Gemini first and, when
// GRK_API_KEY is set, an OpenAI-compatible provider (Groq by default) as the
// fallback. For each provider it checks the budget, retries transient
// failures, logs the cost with the model that answered, and records one
// Langfuse generation per attempt.

import { startObservation } from "@langfuse/tracing";
import { assertBudgetOk, logRequestCost } from "../utils/costLogger";
import { withRetry } from "../utils/llmRetry";
import { logWarn } from "../utils/logger";
import { classifyLlmError, LlmError, LlmProvider } from "./llmErrors";
import { geminiProvider } from "./providers/gemini";
import { isFallbackConfigured, openAiCompatibleProvider } from "./providers/openaiCompatible";
import type { TextProvider, TextRequest, TextResult } from "./types";

export type GenerateOptions = {
  // Short name of the call, used in cost logs and traces (e.g. "planner").
  callName: string;
  // What Langfuse records. Nothing is recorded unless given, so private
  // document text can never reach a trace by accident.
  traceInput?: unknown;
  traceOutput?: (text: string) => unknown;
  // Tests only.
  providers?: TextProvider[];
  sleep?: (ms: number) => Promise<void>;
};

export type GenerateResult = TextResult & { provider: LlmProvider };

// Read on every call, so the fallback follows the current environment.
function defaultProviders(): TextProvider[] {
  return isFallbackConfigured() ? [geminiProvider, openAiCompatibleProvider] : [geminiProvider];
}

/**
 * Sends one text-generation request, falling back to the next provider when
 * one fails after its retries. Throws LlmError:
 * - `budget_exhausted` at once, without calling any provider;
 * - otherwise the last provider's classified error.
 */
export async function generateText(request: TextRequest, options: GenerateOptions): Promise<GenerateResult> {
  const providers = options.providers ?? defaultProviders();
  let lastError: LlmError | null = null;

  for (const [index, provider] of providers.entries()) {
    // The budget is shared, so an exhausted budget is never a reason to try
    // another provider.
    assertBudgetOk();

    const model = provider.model();
    const generation = startObservation(
      `${options.callName}:${provider.name}`,
      { model, input: options.traceInput },
      { asType: "generation" },
    );

    try {
      const result = await withRetry(() => provider.generate(request), {
        label: `${provider.name}:${options.callName}`,
        sleep: options.sleep,
      });

      if (result.usage) {
        logRequestCost(result.model, options.callName, result.usage);
      }
      generation
        .update({
          output: options.traceOutput ? options.traceOutput(result.text) : undefined,
          usageDetails: result.usage ?? undefined,
        })
        .end();

      return { ...result, provider: provider.name };
    } catch (raw) {
      const error = classifyLlmError(raw);
      error.provider = provider.name;
      generation.update({ level: "ERROR", statusMessage: `${error.code}: ${error.message}` }).end();

      if (error.code === "budget_exhausted") throw error;
      lastError = error;

      const next = providers[index + 1];
      if (next) {
        logWarn("llm:textGeneration", `${options.callName}: ${provider.name} failed, falling back to ${next.name}`, {
          code: error.code,
          status: error.status,
        });
      }
    }
  }

  throw lastError ?? new LlmError("unexpected", "No text-generation provider configured");
}
