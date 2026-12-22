// GenerationLoader.test.js
//
// Prueba lo que ve y oye el usuario mientras se genera el itinerario.

import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";
import { createServer } from "vite";

let server, dom, render, screen, cleanup, GenerationLoader;

before(async () => {
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
  ({ render, screen, cleanup } = await import("@testing-library/react"));
  server = await createServer({ server: { middlewareMode: true }, appType: "custom" });
  ({ GenerationLoader } = await server.ssrLoadModule("/src/components/GenerationLoader.tsx"));
});

afterEach(() => {
  cleanup();
});

after(async () => {
  await server?.close();
  dom?.window.close();
  delete globalThis.window;
  delete globalThis.document;
  delete globalThis.navigator;
});

describe("GenerationLoader", () => {
  it("generando: la región de estado anuncia el texto y el icono es decorativo", () => {
    render(React.createElement(GenerationLoader, { visible: true }));

    const status = screen.getByRole("status");
    assert.match(status.textContent, /Generando itinerario…/);

    const icon = status.querySelector("img");
    assert.ok(icon, "the icon is rendered");
    assert.equal(icon.getAttribute("alt"), "");
    assert.equal(icon.getAttribute("aria-hidden"), "true");
  });

  it("sin generar: la región de estado ya existe pero está vacía", () => {
    render(React.createElement(GenerationLoader, { visible: false }));

    const status = screen.getByRole("status");
    assert.equal(status.textContent, "");
    assert.equal(status.querySelector("img"), null);
  });

  it("pasar de oculto a visible agrega el texto dentro de la misma región", () => {
    const { rerender } = render(React.createElement(GenerationLoader, { visible: false }));
    const status = screen.getByRole("status");

    rerender(React.createElement(GenerationLoader, { visible: true }));

    assert.equal(screen.getByRole("status"), status, "the live region is not remounted");
    assert.match(status.textContent, /Generando itinerario…/);
  });
});
