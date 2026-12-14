// utils/costLogger.test.ts
//
// Correr con: npx tsx --test src/utils/constLogger.test.ts

import { test, describe, before, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  logRequestCost,
  getTotalCost,
  getLogs,
  assertBudgetOk,
  hasPricing,
  _resetWarningForTests,
} from "./costLogger";
import { LlmError } from "../llm/llmErrors";

function usage(input: number, output: number) {
  return { input, output, total: input + output };
}

describe("costLogger", () => {
  test("calcula bien el costo para gemini-3.1-flash-lite", () => {
    const entry = logRequestCost("gemini-3.1-flash-lite", "test-route", usage(1_000_000, 1_000_000));

    // input $0.25/M + output $1.50/M = $1.75 por 1M+1M tokens
    assert.equal(entry.costUsd, 1.75);
  });

  test("el modelo gratuito del respaldo (Groq) cuesta 0 pero es un modelo conocido", () => {
    const entry = logRequestCost("openai/gpt-oss-120b", "test-route", usage(1_000_000, 1_000_000));

    assert.equal(entry.costUsd, 0);
    assert.equal(hasPricing("openai/gpt-oss-120b"), true);
  });

  test("modelo desconocido no rompe, pero da costo 0", () => {
    const entry = logRequestCost("modelo-que-no-existe", "test-route", usage(500, 500));

    assert.equal(entry.costUsd, 0);
  });

  test("hasPricing() distingue modelos conocidos y desconocidos", () => {
    assert.equal(hasPricing("gemini-2.5-flash"), true);
    assert.equal(hasPricing("gemini-3.1-flash-lite"), true);
    assert.equal(hasPricing("modelo-que-no-existe"), false);
  });

  test("getTotalCost() acumula todas las llamadas registradas", () => {
    const antes = getTotalCost();

    logRequestCost("gemini-3.1-flash-lite", "test-route", usage(1000, 1000));

    const despues = getTotalCost();
    assert.ok(despues > antes, "el total debería crecer después de loguear una llamada más");
  });

  test("getLogs() guarda cada llamada con su ruta (route)", () => {
    logRequestCost("gemini-3.1-flash-lite", "planner", usage(100, 100));

    const logs = getLogs();
    const ultimo = logs[logs.length - 1];
    assert.equal(ultimo.route, "planner");
    assert.deepEqual(ultimo.usage, usage(100, 100));
  });
});

describe("assertBudgetOk", () => {
  // getTotalCost() acumula sobre TODO el proceso, así que cada test usa un
  // presupuesto relativo al gasto ya acumulado, en vez de valores absolutos.
  before(() => {
    _resetWarningForTests();
  });

  afterEach(() => {
    delete process.env.LLM_MAX_BUDGET_USD;
    delete process.env.GEMINI_MAX_BUDGET_USD;
  });

  test("no tira error si el gasto está por debajo del presupuesto", () => {
    process.env.LLM_MAX_BUDGET_USD = String(getTotalCost() + 10);

    assert.doesNotThrow(() => assertBudgetOk());
  });

  test("tira LlmError budget_exhausted si el gasto ya alcanzó el presupuesto", () => {
    process.env.LLM_MAX_BUDGET_USD = String(Math.max(getTotalCost() - 0.000001, 0));

    assert.throws(
      () => assertBudgetOk(),
      (err: unknown) => err instanceof LlmError && err.code === "budget_exhausted" && !err.retryable,
    );
  });

  test("LLM_MAX_BUDGET_USD=0 corta siempre", () => {
    process.env.LLM_MAX_BUDGET_USD = "0";

    assert.throws(() => assertBudgetOk(), LlmError);
  });

  test("usa GEMINI_MAX_BUDGET_USD si LLM_MAX_BUDGET_USD no está seteada", () => {
    process.env.GEMINI_MAX_BUDGET_USD = "0";

    assert.throws(() => assertBudgetOk(), LlmError);
  });

  test("LLM_MAX_BUDGET_USD tiene prioridad sobre GEMINI_MAX_BUDGET_USD", () => {
    process.env.GEMINI_MAX_BUDGET_USD = "0";
    process.env.LLM_MAX_BUDGET_USD = String(getTotalCost() + 10);

    assert.doesNotThrow(() => assertBudgetOk());
  });

  test("loguea un warning una sola vez al cruzar el 80% del presupuesto", () => {
    _resetWarningForTests();
    // Presupuesto tal que el gasto actual ya es justo el 80%.
    process.env.LLM_MAX_BUDGET_USD = String(getTotalCost() / 0.8);

    const warnOriginal = console.warn;
    let llamadasWarn = 0;
    console.warn = (...args: any[]) => {
      llamadasWarn++;
      warnOriginal(...args);
    };

    try {
      assertBudgetOk(); // cruza el 80% -> debería avisar
      assertBudgetOk(); // ya avisó antes -> no debería volver a avisar
    } finally {
      console.warn = warnOriginal;
    }

    assert.equal(llamadasWarn, 1);
  });
});
