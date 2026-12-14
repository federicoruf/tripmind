// schemas/tripExtraction.test.ts
//
// Correr con: npx tsx --test src/schemas/tripExtraction.test.ts

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { TripExtractionSchema } from "./tripExtractionSchema.zod";
import { tripExtractionSchema } from "./tripExtractionSchema";

describe("TripExtractionSchema", () => {
  test("acepta una extracción completa", () => {
    const result = TripExtractionSchema.safeParse({
      city: "Lisboa",
      startDate: "2026-12-20",
      days: 3,
      interests: ["comida", "cultura"],
    });
    assert.equal(result.success, true);
  });

  test("acepta una extracción sin ciudad ni fecha (pedido vago)", () => {
    const result = TripExtractionSchema.safeParse({ city: "", startDate: "", days: 0, interests: [] });
    assert.equal(result.success, true);
  });

  test("rechaza un interés fuera de la lista de getPlaces", () => {
    const result = TripExtractionSchema.safeParse({
      city: "Lisboa",
      startDate: "",
      days: 2,
      interests: ["playa"],
    });
    assert.equal(result.success, false);
  });

  test("rechaza una fecha que no es YYYY-MM-DD", () => {
    const result = TripExtractionSchema.safeParse({ city: "Lisboa", startDate: "20/12", days: 2, interests: [] });
    assert.equal(result.success, false);
  });

  test("el JSON Schema exige todas las propiedades (modo strict del respaldo)", () => {
    assert.deepEqual([...tripExtractionSchema.required].sort(), Object.keys(tripExtractionSchema.properties).sort());
    assert.equal(tripExtractionSchema.additionalProperties, false);
  });
});
