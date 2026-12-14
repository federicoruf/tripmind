// services/tripContext.test.ts
//
// Correr con: npx tsx --test src/services/tripContext.test.ts

import { describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import { resolveTripToolData, truncateToolData, weatherDates } from "./tripContext";

const NOW = () => new Date("2026-12-14T10:00:00Z");

// Fake generateText that returns the given extraction as JSON.
function fakeGenerate(extraction: object | string) {
  return mock.fn(async () => ({
    text: typeof extraction === "string" ? extraction : JSON.stringify(extraction),
    usage: null,
    model: "fake",
    provider: "gemini" as const,
  }));
}

function fakeTools() {
  const getWeather = mock.fn(async (city: string, date: string) => ({ city, date, available: true, tempC: 15 }));
  const getPlaces = mock.fn(async (city: string, category: string) => [{ name: `Lugar en ${city}`, category }]);
  return { getWeather, getPlaces };
}

describe("resolveTripToolData", () => {
  test("ciudad, fechas e intereses: clima dentro de la ventana y lugares por interés, 1 sola llamada al modelo", async () => {
    const generate = fakeGenerate({ city: "Lisboa", startDate: "2026-12-16", days: 3, interests: ["comida"] });
    const { getWeather, getPlaces } = fakeTools();

    const data = await resolveTripToolData("3 días en Lisboa la semana que viene, me gusta la comida", {
      generate: generate as any,
      getWeather: getWeather as any,
      getPlaces: getPlaces as any,
      now: NOW,
    });

    assert.equal(generate.mock.callCount(), 1);
    assert.deepEqual(
      getWeather.mock.calls.map((c) => c.arguments[1]),
      ["2026-12-16", "2026-12-17", "2026-12-18"],
    );
    assert.deepEqual(getPlaces.mock.calls.map((c) => c.arguments), [["Lisboa", "comida"]]);
    assert.match(data, /\[get_weather\]/);
    assert.match(data, /\[get_places\]/);
  });

  test("fechas fuera de la ventana de pronóstico: no pide clima pero sí lugares", async () => {
    const generate = fakeGenerate({ city: "Lisboa", startDate: "2027-03-10", days: 4, interests: ["cultura"] });
    const { getWeather, getPlaces } = fakeTools();

    const data = await resolveTripToolData("4 días en Lisboa en marzo", {
      generate: generate as any,
      getWeather: getWeather as any,
      getPlaces: getPlaces as any,
      now: NOW,
    });

    assert.equal(getWeather.mock.callCount(), 0);
    assert.equal(getPlaces.mock.callCount(), 1);
    assert.match(data, /\[get_places\]/);
  });

  test("sin ciudad: no llama a ninguna tool y devuelve vacío", async () => {
    const generate = fakeGenerate({ city: "", startDate: "", days: 0, interests: [] });
    const { getWeather, getPlaces } = fakeTools();

    const data = await resolveTripToolData("quiero irme de vacaciones", {
      generate: generate as any,
      getWeather: getWeather as any,
      getPlaces: getPlaces as any,
      now: NOW,
    });

    assert.equal(data, "");
    assert.equal(getWeather.mock.callCount(), 0);
    assert.equal(getPlaces.mock.callCount(), 0);
  });

  test("si la extracción falla en ambos proveedores, sigue sin datos de tools en vez de tirar error", async () => {
    const generate = mock.fn(async () => {
      throw new Error("both providers failed");
    });
    const { getWeather, getPlaces } = fakeTools();

    const data = await resolveTripToolData("3 días en Lisboa", {
      generate: generate as any,
      getWeather: getWeather as any,
      getPlaces: getPlaces as any,
      now: NOW,
    });

    assert.equal(data, "");
    assert.equal(getPlaces.mock.callCount(), 0);
  });

  test("si la extracción no es JSON válido o no pasa Zod, sigue sin datos de tools", async () => {
    const { getWeather, getPlaces } = fakeTools();

    for (const bad of ["no es json", { city: "Lisboa", startDate: "mañana", days: 2, interests: [] }]) {
      const data = await resolveTripToolData("2 días en Lisboa", {
        generate: fakeGenerate(bad) as any,
        getWeather: getWeather as any,
        getPlaces: getPlaces as any,
        now: NOW,
      });
      assert.equal(data, "");
    }
  });

  test("si una tool falla, se omite su resultado y se usan las demás", async () => {
    const generate = fakeGenerate({ city: "Lisboa", startDate: "", days: 2, interests: ["comida", "cultura"] });
    const getPlaces = mock.fn(async (city: string, category: string) => {
      if (category === "comida") throw new Error("Geoapify caído");
      return [{ name: "Museu", category }];
    });

    const data = await resolveTripToolData("2 días en Lisboa", {
      generate: generate as any,
      getPlaces: getPlaces as any,
      now: NOW,
    });

    assert.equal(getPlaces.mock.callCount(), 2);
    assert.match(data, /Museu/);
    assert.doesNotMatch(data, /comida/);
  });
});

describe("weatherDates", () => {
  test("como máximo 5 fechas, todas dentro de la ventana", () => {
    const dates = weatherDates({ city: "Lisboa", startDate: "2026-12-14", days: 10, interests: [] }, NOW());
    assert.deepEqual(dates, ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]);
  });

  test("sin fecha de inicio no hay fechas de clima", () => {
    assert.deepEqual(weatherDates({ city: "Lisboa", startDate: "", days: 3, interests: [] }, NOW()), []);
  });

  test("con days=0 usa solo el día de inicio", () => {
    assert.deepEqual(weatherDates({ city: "Lisboa", startDate: "2026-12-15", days: 0, interests: [] }, NOW()), [
      "2026-12-15",
    ]);
  });
});

describe("truncateToolData", () => {
  test("corta por entrada completa y avisa cuántas omitió", () => {
    const result = truncateToolData(["a".repeat(10), "b".repeat(10), "c".repeat(10)], 25);
    assert.equal(result, `${"a".repeat(10)}\n${"b".repeat(10)}\n[...se omitieron 1 resultado(s) de tools por límite de tamaño]`);
  });
});
