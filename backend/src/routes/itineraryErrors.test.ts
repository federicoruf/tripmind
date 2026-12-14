// routes/itineraryErrors.test.ts
//
// Correr con: npx tsx --test src/routes/itineraryErrors.test.ts

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { FAILED_DONE, toSseError } from "./itineraryErrors";
import { LlmError } from "../llm/llmErrors";

describe("toSseError", () => {
  test("rate_limited: stage llm, se puede reintentar", () => {
    const payload = toSseError(new LlmError("rate_limited", "429 en ambos proveedores"));
    assert.deepEqual(
      { stage: payload.stage, code: payload.code, retryable: payload.retryable },
      { stage: "llm", code: "rate_limited", retryable: true },
    );
  });

  test("quota_exhausted: stage llm, no se puede reintentar", () => {
    const payload = toSseError(new LlmError("quota_exhausted", "cuota diaria"));
    assert.equal(payload.stage, "llm");
    assert.equal(payload.retryable, false);
  });

  test("budget_exhausted: stage llm, no se puede reintentar", () => {
    const payload = toSseError(new LlmError("budget_exhausted", "presupuesto"));
    assert.equal(payload.stage, "llm");
    assert.equal(payload.code, "budget_exhausted");
    assert.equal(payload.retryable, false);
  });

  test("LlmError unexpected: stage unexpected, se puede reintentar", () => {
    const payload = toSseError(new LlmError("unexpected", "500"));
    assert.deepEqual(
      { stage: payload.stage, code: payload.code, retryable: payload.retryable },
      { stage: "unexpected", code: "unexpected", retryable: true },
    );
  });

  test("un error no clasificado (ej: de la base) es unexpected", () => {
    for (const err of [new Error("db caída"), "texto", undefined]) {
      const payload = toSseError(err);
      assert.equal(payload.code, "unexpected");
      assert.equal(payload.stage, "unexpected");
      assert.equal(payload.retryable, true);
    }
  });

  test("siempre trae un mensaje y no expone el mensaje interno del error", () => {
    const payload = toSseError(new LlmError("rate_limited", "secret upstream detail"));
    assert.ok(payload.message.length > 0);
    assert.doesNotMatch(payload.message, /secret/);
  });

  test("el done de un error fatal es status failed", () => {
    assert.deepEqual(FAILED_DONE, { status: "failed", ok: false, emittedDays: 0 });
  });
});
