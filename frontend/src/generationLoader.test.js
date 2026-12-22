// generationLoader.test.js
//
// Prueba cuándo se muestra el icono de carga mientras se genera el itinerario.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { shouldShowGenerationLoader } from "./generationLoader.js";

describe("shouldShowGenerationLoader", () => {
  it("generando y sin error: se muestra", () => {
    assert.equal(shouldShowGenerationLoader({ loading: true, hasError: false }), true);
  });

  it("llegó un error pero el stream sigue abierto: se oculta", () => {
    assert.equal(shouldShowGenerationLoader({ loading: true, hasError: true }), false);
  });

  it("sin generar (inicio o después de done): se oculta", () => {
    assert.equal(shouldShowGenerationLoader({ loading: false, hasError: false }), false);
  });
});
