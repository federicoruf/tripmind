// utils/costLogger.ts
//
// In-memory cost log and USD budget cap shared by every LLM call
// (Gemini and the fallback). The budget is per process: a restart resets it.

import { LlmError } from "../llm/llmErrors";

type ModelPricing = {
  input: number; // USD per 1M input tokens
  cachedInput?: number; // USD per 1M cached input tokens
  output: number; // USD per 1M output tokens
};

// Prices change: check them from time to time.
// Gemini: https://ai.google.dev/gemini-api/docs/pricing
// Fallback (Groq free tier): no charge, so its models are priced at 0. A
// paid fallback provider needs its real price here.
const PRICING: Record<string, ModelPricing> = {
  "gemini-3.1-flash-lite": { input: 0.25, output: 1.5 },
  "gemini-2.5-flash": { input: 0.3, cachedInput: 0.075, output: 2.5 },
  "gemini-2.5-flash-lite": { input: 0.1, output: 0.4 },
  "gemini-2.5-pro": { input: 1.25, output: 10.0 },
  "openai/gpt-oss-120b": { input: 0, output: 0 },
  "openai/gpt-oss-20b": { input: 0, output: 0 },
};

// Provider-neutral token usage. Same shape as Langfuse `usageDetails`.
export type TokenUsage = {
  input: number;
  output: number;
  total: number;
};

export interface RequestCostLog {
  timestamp: string;
  model: string;
  route: string; // e.g. "planner", "identify-place"
  usage: TokenUsage;
  costUsd: number;
}

const logs: RequestCostLog[] = [];

const DEFAULT_MAX_BUDGET_USD = 5;
const WARN_THRESHOLD_RATIO = 0.8; // warn once at 80% of the budget

// Read on every check (not once at load) so tests and runtime changes work.
// LLM_MAX_BUDGET_USD replaces GEMINI_MAX_BUDGET_USD; the old name is still
// read during the transition so production does not fall back to the default.
function getMaxBudget(): number {
  const raw = process.env.LLM_MAX_BUDGET_USD ?? process.env.GEMINI_MAX_BUDGET_USD;
  if (raw === undefined || raw.trim() === "") return DEFAULT_MAX_BUDGET_USD;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_MAX_BUDGET_USD;
}

let warningAlreadyLogged = false;

/**
 * Checks the accumulated cost against the budget.
 * - Throws LlmError("budget_exhausted") when the budget is reached, so the
 *   next provider call is never made.
 * - Logs a warning once when 80% of the budget is crossed.
 *
 * Call it BEFORE each provider call: after the call, it is already paid.
 */
export function assertBudgetOk(): void {
  const total = getTotalCost();
  const maxBudget = getMaxBudget();

  if (total >= maxBudget) {
    throw new LlmError(
      "budget_exhausted",
      `LLM budget exhausted: $${total.toFixed(4)} of $${maxBudget} used. No more calls are made.`,
    );
  }

  if (!warningAlreadyLogged && total >= maxBudget * WARN_THRESHOLD_RATIO) {
    warningAlreadyLogged = true;
    console.warn(
      `[costLogger] Warning: ${(WARN_THRESHOLD_RATIO * 100).toFixed(0)}% of the LLM budget reached ` +
        `($${total.toFixed(4)} of $${maxBudget}).`,
    );
  }
}

// Tests only: resets the one-time warning between cases.
export function _resetWarningForTests(): void {
  warningAlreadyLogged = false;
}

export function hasPricing(model: string): boolean {
  return model in PRICING;
}

export function logRequestCost(model: string, route: string, usage: TokenUsage): RequestCostLog {
  const pricing = PRICING[model];
  if (!pricing) {
    console.warn(`[costLogger] Unknown model: ${model}, cost is not computed.`);
  }

  const inputCost = pricing ? (usage.input / 1_000_000) * pricing.input : 0;
  const outputCost = pricing ? (usage.output / 1_000_000) * pricing.output : 0;
  const costUsd = inputCost + outputCost;

  const entry: RequestCostLog = {
    timestamp: new Date().toISOString(),
    model,
    route,
    usage,
    costUsd,
  };

  logs.push(entry);
  console.log(
    `[cost] ${route} | ${model} | in=${usage.input} out=${usage.output} | $${costUsd.toFixed(6)}`,
  );

  return entry;
}

export function getTotalCost(): number {
  return logs.reduce((sum, l) => sum + l.costUsd, 0);
}

export function getLogs(): RequestCostLog[] {
  return logs;
}
