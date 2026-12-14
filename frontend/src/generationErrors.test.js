// generationErrors.test.js
//
// Prueba el mapeo real de errores del stream al banner (no una copia).

import { describe, it } from "node:test";
import assert from "node:assert";
import { GENERATION_ERROR_MESSAGES, toGenerationError } from "./generationErrors.js";

describe("toGenerationError", () => {
  it("rate_limited: mensaje de saturación y se puede reintentar", () => {
    const error = toGenerationError({ stage: "llm", code: "rate_limited", message: "x", retryable: true });
    assert.deepStrictEqual(error, {
      code: "rate_limited",
      message:
        "El servicio de IA está recibiendo demasiadas solicitudes. Esperá unos segundos y volvé a intentar.",
      retryable: true,
    });
  });

  it("quota_exhausted: mensaje de límite de uso, sin reintento", () => {
    const error = toGenerationError({ code: "quota_exhausted" });
    assert.strictEqual(error.message, "Se alcanzó el límite de uso del servicio de IA. Probá más tarde.");
    assert.strictEqual(error.retryable, false);
  });

  it("budget_exhausted: mensaje de presupuesto, sin reintento", () => {
    const error = toGenerationError({ code: "budget_exhausted" });
    assert.strictEqual(error.message, "Se alcanzó el presupuesto de uso de la IA. Probá más tarde.");
    assert.strictEqual(error.retryable, false);
  });

  it("unexpected: mensaje genérico y se puede reintentar", () => {
    const error = toGenerationError({ code: "unexpected", message: "Error generando el itinerario" });
    assert.strictEqual(error.message, "No pudimos generar el itinerario. Intentá de nuevo.");
    assert.strictEqual(error.retryable, true);
  });

  it("validation: muestra el mensaje del servidor, sin reintento", () => {
    const error = toGenerationError({
      stage: "validation",
      code: "validation",
      message: "El itinerario no pasó completamente la revisión de calidad.",
      retryable: false,
    });
    assert.strictEqual(error.message, "El itinerario no pasó completamente la revisión de calidad.");
    assert.strictEqual(error.retryable, false);
  });

  it("sin code se trata como unexpected", () => {
    const error = toGenerationError({ stage: "schema", message: "No se generaron días" });
    assert.strictEqual(error.code, "unexpected");
    assert.strictEqual(error.message, GENERATION_ERROR_MESSAGES.unexpected);
    assert.strictEqual(error.retryable, true);
  });

  it("un code desconocido se trata como unexpected", () => {
    const error = toGenerationError({ code: "algo_nuevo", message: "?" });
    assert.strictEqual(error.code, "unexpected");
    assert.strictEqual(error.retryable, true);
  });

  it("payload vacío o null no rompe", () => {
    assert.strictEqual(toGenerationError(null).code, "unexpected");
    assert.strictEqual(toGenerationError(undefined).code, "unexpected");
  });

  it("agrega los días inválidos al mensaje", () => {
    const one = toGenerationError({ stage: "schema", invalidDays: [{ index: 1 }] });
    assert.ok(one.message.endsWith(" (día 2)"));
    const many = toGenerationError({ stage: "schema", invalidDays: [{ index: 0 }, { index: 2 }] });
    assert.ok(many.message.endsWith(" (días 1, 3)"));
  });
});
