// rag/retrieve.test.ts
//
// Run with: npx tsx --test src/rag/retrieve.test.ts
// Uses a fake db: no real PostgreSQL connection (see testing-standards.md).

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { retrieveContext } from "./retrieve";
import type { Queryable } from "./userDocsStore";

function fakeDb(rows: any[]) {
  const calls: { text: string; params?: any[] }[] = [];
  const db: Queryable = {
    async query(text, params) {
      calls.push({ text, params });
      return { rows };
    },
  };
  return { db, calls };
}

const QUERY_VECTOR = [0.1, 0.2];

describe("retrieveContext", () => {
  test("drops chunks beyond the maximum distance", async () => {
    const { db } = fakeDb([
      { content: "Alfama", source: "guia-lisboa.md", distance: 0.3 },
      { content: "Belém", source: "guia-lisboa.md", distance: 0.7 },
    ]);
    const result = await retrieveContext("lisboa", { queryVector: QUERY_VECTOR, maxDistance: 0.6 }, db);
    assert.deepEqual(result, [{ content: "Alfama", source: "guia-lisboa.md", distance: 0.3 }]);
  });

  test("removes exact duplicates after whitespace normalization", async () => {
    const { db } = fakeDb([
      { content: "Tranvía  28", source: "a.md", distance: 0.1 },
      { content: "tranvía 28", source: "b.md", distance: 0.2 },
    ]);
    const result = await retrieveContext("lisboa", { queryVector: QUERY_VECTOR, maxDistance: 0.6 }, db);
    assert.equal(result.length, 1);
    assert.equal(result[0].source, "a.md");
  });

  test("returns at most topK chunks and asks the database for twice as many", async () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({ content: `c${i}`, source: "g.md", distance: 0.1 }));
    const { db, calls } = fakeDb(rows);
    const result = await retrieveContext("lisboa", { queryVector: QUERY_VECTOR, topK: 3, maxDistance: 0.6 }, db);
    assert.equal(result.length, 3);
    assert.match(calls[0].text, /FROM guide_chunks/);
    assert.deepEqual(calls[0].params, ["[0.1,0.2]", 6]);
  });

  test("returns nothing when no chunk is within the threshold", async () => {
    const { db } = fakeDb([{ content: "Porto", source: "g.md", distance: 0.9 }]);
    const result = await retrieveContext("lisboa", { queryVector: QUERY_VECTOR, maxDistance: 0.6 }, db);
    assert.deepEqual(result, []);
  });
});
