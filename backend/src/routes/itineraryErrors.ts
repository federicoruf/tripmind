// routes/itineraryErrors.ts
//
// Maps a generation failure to the SSE `error` payload (design D6). Pure, so
// the contract can be tested without a stream. The frontend shows its own
// text per `code`; `message` is for logs and older clients.

import { LlmError, type LlmErrorCode } from "../llm/llmErrors";

export type SseErrorPayload = {
  stage: "llm" | "unexpected";
  code: LlmErrorCode;
  message: string;
  retryable: boolean;
};

const LLM_STAGE_CODES: ReadonlySet<LlmErrorCode> = new Set(["rate_limited", "quota_exhausted", "budget_exhausted"]);

const MESSAGES: Record<LlmErrorCode, string> = {
  rate_limited: "El servicio de IA está saturado en este momento.",
  quota_exhausted: "Se agotó la cuota del servicio de IA.",
  budget_exhausted: "Se alcanzó el límite de gasto configurado para la IA.",
  unexpected: "Error generando el itinerario",
};

export function toSseError(err: unknown): SseErrorPayload {
  // Anything that is not a classified LLM failure (DB, code bug...) is
  // reported as unexpected.
  const code: LlmErrorCode = err instanceof LlmError ? err.code : "unexpected";
  return {
    stage: LLM_STAGE_CODES.has(code) ? "llm" : "unexpected",
    code,
    message: MESSAGES[code],
    retryable: code === "rate_limited" || code === "unexpected",
  };
}

/** `done` payload sent after a fatal error. */
export const FAILED_DONE = { status: "failed", ok: false, emittedDays: 0 } as const;
