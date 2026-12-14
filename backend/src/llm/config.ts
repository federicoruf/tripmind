// llm/config.ts
//
// Startup checks for the LLM providers. Gemini is the primary text provider
// and the only one for embeddings and image identification, so its two
// variables are required. The OpenAI-compatible fallback (Groq by default)
// is optional: without GRK_API_KEY the app runs on Gemini alone.

import { hasPricing } from "../utils/costLogger";
import { fallbackConfig } from "./providers/openaiCompatible";

export const REQUIRED_LLM_ENV_VARS = ["GEMINI_API_KEY", "GEMINI_MODEL"] as const;

/**
 * Throws when a required variable is missing, naming every missing one.
 * Logs whether the fallback is enabled, and warns for each configured model
 * without a pricing entry (its cost would be logged as 0 and the budget cap
 * would not count it). Never logs key values.
 */
export function assertLlmConfig(
  env: NodeJS.ProcessEnv = process.env,
  warn: (message: string) => void = console.warn,
  info: (message: string) => void = console.log,
): void {
  const missing = REQUIRED_LLM_ENV_VARS.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`Missing required environment variable(s): ${missing.join(", ")}`);
  }

  const models: [string, string][] = [["GEMINI_MODEL", env.GEMINI_MODEL!.trim()]];
  const fallback = fallbackConfig(env);
  if (fallback.apiKey) {
    info(`[config] Text fallback enabled: ${fallback.model} at ${fallback.baseUrl}`);
    models.push(["GRK_MODEL", fallback.model]);
  } else {
    info("[config] Text fallback disabled (GRK_API_KEY is not set): text generation uses Gemini only");
  }

  for (const [name, model] of models) {
    if (!hasPricing(model)) {
      warn(
        `[config] ${name}="${model}" has no pricing entry in utils/costLogger.ts: ` +
          `its cost is logged as $0 and the budget cap will not account for it.`,
      );
    }
  }
}
