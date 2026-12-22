// authGate.test.js
//
// Prueba qué muestra la zona principal según el estado de la sesión.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getAuthGateState } from "./authGate.js";

describe("getAuthGateState", () => {
  it("cargando y sin sesión: loading", () => {
    assert.equal(getAuthGateState({ isLoading: true, isAuthenticated: false }), "loading");
  });

  it("cargando aunque ya figure autenticado: loading tiene prioridad", () => {
    assert.equal(getAuthGateState({ isLoading: true, isAuthenticated: true }), "loading");
  });

  it("sin cargar y sin sesión: anonymous", () => {
    assert.equal(getAuthGateState({ isLoading: false, isAuthenticated: false }), "anonymous");
  });

  it("sin cargar y con sesión: authenticated", () => {
    assert.equal(getAuthGateState({ isLoading: false, isAuthenticated: true }), "authenticated");
  });
});
