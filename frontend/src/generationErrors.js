// generationErrors.js
//
// Maps the itinerary stream's `error` event to what the banner shows.
// Plain JavaScript with JSDoc types so `node --test` can import the real
// module (the test runner cannot load TypeScript).

/**
 * @typedef {"rate_limited" | "quota_exhausted" | "budget_exhausted" | "unexpected" | "validation"} GenerationErrorCode
 * @typedef {{ code: GenerationErrorCode, message: string, retryable: boolean }} GenerationError
 */

/** User-facing message per error code. `validation` uses the server's message. */
export const GENERATION_ERROR_MESSAGES = {
  rate_limited:
    "El servicio de IA está recibiendo demasiadas solicitudes. Esperá unos segundos y volvé a intentar.",
  quota_exhausted: "Se alcanzó el límite de uso del servicio de IA. Probá más tarde.",
  budget_exhausted: "Se alcanzó el presupuesto de uso de la IA. Probá más tarde.",
  unexpected: "No pudimos generar el itinerario. Intentá de nuevo.",
};

const RETRYABLE_CODES = new Set(["rate_limited", "unexpected"]);
const KNOWN_CODES = new Set([...Object.keys(GENERATION_ERROR_MESSAGES), "validation"]);

/**
 * Suffix naming the days that failed schema validation, e.g. " (días 2, 3)".
 * @param {unknown} invalidDays
 * @returns {string}
 */
function invalidDaysSuffix(invalidDays) {
  if (!Array.isArray(invalidDays) || invalidDays.length === 0) return "";
  const days = invalidDays.map((d) => Number(d?.index) + 1).join(", ");
  return ` (día${invalidDays.length > 1 ? "s" : ""} ${days})`;
}

/**
 * Builds the banner error from an SSE `error` payload. A missing or unknown
 * `code` is treated as `unexpected`.
 * @param {any} payload
 * @returns {GenerationError}
 */
export function toGenerationError(payload) {
  const rawCode = payload?.code;
  /** @type {GenerationErrorCode} */
  const code = KNOWN_CODES.has(rawCode) ? rawCode : "unexpected";

  const base =
    code === "validation"
      ? String(payload?.message ?? "")
      : GENERATION_ERROR_MESSAGES[code];

  return {
    code,
    message: base + invalidDaysSuffix(payload?.invalidDays),
    retryable: RETRYABLE_CODES.has(code),
  };
}
