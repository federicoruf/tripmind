// services/historySummary.test.ts
//
// Correr con: npx tsx --test src/services/historySummary.test.ts

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { historySummary, MAX_SUMMARY_LENGTH } from "./itinerary";

describe("historySummary", () => {
  test("usa el resumen del planificador", () => {
    assert.equal(historySummary("3 días en Lisboa, comida", "pedido original"), "3 días en Lisboa, comida");
  });

  test("sin resumen (ausente, vacío o no string) usa el prompt original", () => {
    for (const summary of [undefined, "", "   ", 42]) {
      assert.equal(historySummary(summary, "3 días en Lisboa"), "3 días en Lisboa");
    }
  });

  test("recorta a 500 caracteres, venga del planificador o del prompt", () => {
    assert.equal(historySummary("a".repeat(800), "x").length, MAX_SUMMARY_LENGTH);
    assert.equal(historySummary(undefined, "b".repeat(800)).length, MAX_SUMMARY_LENGTH);
  });
});
