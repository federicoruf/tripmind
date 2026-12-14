// utils/llmRetry.ts
//
// Bounded retry for one LLM provider call. Used for Gemini and the fallback's text
// generation (through llm/textGeneration.ts) and for Gemini image
// identification. The fallback to another provider is NOT done here.

import { classifyLlmError, LlmError } from "../llm/llmErrors";
import { logStep, logWarn } from "./logger";

export type RetryOptions = {
  maxAttempts?: number;
  // Total time this call may spend waiting between attempts.
  maxTotalWaitMs?: number;
  // Name used in logs, e.g. "gemini:planner".
  label?: string;
  // Injectable so tests do not wait for real.
  sleep?: (ms: number) => Promise<void>;
};

export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_MAX_TOTAL_WAIT_MS = 15_000;
// Small margin on top of the provider's suggested wait.
const RETRY_MARGIN_MS = 250;

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs `fn`, retrying only transient failures (429 rate limits, 5xx,
 * network errors). Waits for the provider's Retry-After when given,
 * otherwise 1 s, 2 s, 4 s... Stops early when the next wait would exceed
 * `maxTotalWaitMs`. Always throws an LlmError.
 */
export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const maxTotalWaitMs = options.maxTotalWaitMs ?? DEFAULT_MAX_TOTAL_WAIT_MS;
  const label = options.label ?? "llm";
  const sleep = options.sleep ?? realSleep;
  let waitedMs = 0;

  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (raw) {
      const error: LlmError = classifyLlmError(raw);
      const isLastAttempt = attempt >= maxAttempts - 1;

      if (!error.transient || isLastAttempt) {
        throw error;
      }

      const delayMs = (error.retryAfterMs ?? 2 ** attempt * 1000) + RETRY_MARGIN_MS;
      if (waitedMs + delayMs > maxTotalWaitMs) {
        logWarn("utils:llmRetry", `${label}: wait cap reached, giving up`, {
          attempt: attempt + 1,
          waitedMs,
          nextDelayMs: delayMs,
          code: error.code,
        });
        throw error;
      }

      logStep("utils:llmRetry", `${label}: ${error.code} (status ${error.status ?? "n/a"}), retrying`, {
        attempt: attempt + 1,
        maxAttempts,
        delayMs,
      });
      await sleep(delayMs);
      waitedMs += delayMs;
    }
  }
}
