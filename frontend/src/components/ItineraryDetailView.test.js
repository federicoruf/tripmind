// ItineraryDetailView.test.js
//
// What the user sees when opening an itinerary from the history.

import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";
import { createServer } from "vite";

let server, dom, render, screen, cleanup, ItineraryDetailView;

before(async () => {
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
  ({ render, screen, cleanup } = await import("@testing-library/react"));
  server = await createServer({ server: { middlewareMode: true }, appType: "custom" });
  ({ ItineraryDetailView } = await server.ssrLoadModule("/src/components/ItineraryDetailView.tsx"));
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

const DAYS = [
  {
    day: 1,
    title: "Alfama y el centro",
    activities: [{ time: "09:00", description: "Subir al castillo", location: "Castelo de São Jorge", source: "" }],
  },
  {
    day: 2,
    title: "Belém",
    activities: [{ time: "10:00", description: "Visitar la torre", location: "", source: "" }],
  },
];

describe("ItineraryDetailView", () => {
  it("muestra los días y actividades del itinerario que devuelve la API", async () => {
    const detail = {
      id: "itinerary-1",
      prompt: "2 días en Lisboa",
      summary: "Lisboa, 2 días",
      itinerary: { days: DAYS },
      createdAt: "2026-01-01T00:00:00.000Z",
      expiresAt: "2026-01-31T00:00:00.000Z",
    };
    const getItinerary = async () => detail;

    render(
      React.createElement(ItineraryDetailView, {
        itineraryId: detail.id,
        onBack: () => {},
        onDelete: () => {},
        getItinerary,
        deletingId: null,
      }),
    );

    assert.ok(await screen.findByText("Alfama y el centro"));
    assert.ok(screen.getByText("Belém"));
    assert.ok(screen.getByText("Subir al castillo"));
    assert.ok(screen.getByText("Visitar la torre"));
  });
});
