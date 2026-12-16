// services/promptBuilder.test.ts
//
// Correr con: npx tsx --test src/services/promptBuilder.test.ts

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { settledOrEmpty } from "./promptBuilder";

describe("settledOrEmpty", () => {
  test("devuelve los resultados cuando la búsqueda RAG funcionó", () => {
    const result: PromiseSettledResult<string[]> = { status: "fulfilled", value: ["a", "b"] };
    assert.deepEqual(settledOrEmpty(result, "guías públicas"), ["a", "b"]);
  });

  test("devuelve [] cuando la búsqueda RAG falló, sin tirar error", () => {
    const result: PromiseSettledResult<string[]> = {
      status: "rejected",
      reason: new Error("connection to the vector store failed"),
    };
    assert.deepEqual(settledOrEmpty(result, "guías públicas"), []);
  });
});
