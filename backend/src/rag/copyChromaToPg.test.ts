// rag/copyChromaToPg.test.ts
//
// Run with: npx tsx --test src/rag/copyChromaToPg.test.ts
// Covers only the pure id parser: no Chroma or PostgreSQL connection.

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { parseChunkId } from "./copyChromaToPg";

const DOC_ID = "00000000-0000-4000-8000-000000000001";

describe("parseChunkId", () => {
  test("splits a valid id on the last hyphen", () => {
    assert.deepEqual(parseChunkId(`${DOC_ID}-12`), { documentId: DOC_ID, chunkIndex: 12 });
  });

  test("accepts chunk index 0", () => {
    assert.deepEqual(parseChunkId(`${DOC_ID}-0`), { documentId: DOC_ID, chunkIndex: 0 });
  });

  test("returns null for an id without an index", () => {
    assert.equal(parseChunkId(DOC_ID), null);
    assert.equal(parseChunkId(`${DOC_ID}-`), null);
    assert.equal(parseChunkId("no-hyphen-index"), null);
  });

  test("returns null for a non-numeric index", () => {
    assert.equal(parseChunkId(`${DOC_ID}-abc`), null);
    assert.equal(parseChunkId(`${DOC_ID}-1.5`), null);
    assert.equal(parseChunkId(`${DOC_ID}--1`), null);
  });

  test("returns null when the prefix is not a UUID", () => {
    assert.equal(parseChunkId("guia-lisboa.md-3"), null);
  });
});
