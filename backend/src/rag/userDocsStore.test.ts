// rag/userDocsStore.test.ts
//
// Run with: npx tsx --test src/rag/userDocsStore.test.ts
// Uses a fake db: no real PostgreSQL connection (see testing-standards.md).

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  addDocumentChunks,
  deleteDocumentChunks,
  INSERT_BATCH_SIZE,
  searchUserChunks,
  toVectorLiteral,
  type EncryptedChunk,
  type Queryable,
} from "./userDocsStore";

const USER_ID = "auth0|test-user";
const DOC_ID = "00000000-0000-4000-8000-000000000001";

interface Call {
  text: string;
  params?: any[];
}

function fakeDb(options: { failOn?: (text: string) => boolean; rows?: any[] } = {}) {
  const calls: Call[] = [];
  let released = 0;
  const client: Queryable & { release(): void } = {
    async query(text, params) {
      calls.push({ text, params });
      if (options.failOn?.(text)) throw new Error("db failure");
      return { rows: options.rows ?? [], rowCount: options.rows?.length ?? 0 };
    },
    release() {
      released++;
    },
  };
  return {
    calls,
    released: () => released,
    db: { connect: async () => client, query: client.query },
  };
}

function chunks(n: number): EncryptedChunk[] {
  return Array.from({ length: n }, (_, i) => ({
    index: i,
    vector: [0.1, -0.2, 0.3],
    encryptedContent: `cipher-${i}`,
  }));
}

describe("toVectorLiteral", () => {
  test("formats a vector as a pgvector literal", () => {
    assert.equal(toVectorLiteral([0.5, -1, 2e-7]), "[0.5,-1,2e-7]");
  });

  test("rejects empty or non-finite vectors", () => {
    assert.throws(() => toVectorLiteral([]));
    assert.throws(() => toVectorLiteral([1, Number.NaN]));
  });
});

describe("addDocumentChunks", () => {
  test("inserts all chunks inside one committed transaction", async () => {
    const { calls, db, released } = fakeDb();
    await addDocumentChunks(USER_ID, DOC_ID, chunks(INSERT_BATCH_SIZE + 1), db);

    const texts = calls.map((c) => c.text);
    assert.equal(texts[0], "BEGIN");
    assert.equal(texts.at(-1), "COMMIT");
    const inserts = calls.filter((c) => c.text.startsWith("INSERT"));
    assert.equal(inserts.length, 2);
    const insertedRows = inserts.reduce((sum, c) => sum + (c.params?.length ?? 0) / 5, 0);
    assert.equal(insertedRows, INSERT_BATCH_SIZE + 1);
    assert.deepEqual(inserts[0].params?.slice(0, 5), [DOC_ID, 0, USER_ID, "cipher-0", "[0.1,-0.2,0.3]"]);
    assert.equal(released(), 1);
  });

  test("rolls back and rethrows when an insert fails", async () => {
    const { calls, db, released } = fakeDb({ failOn: (t) => t.startsWith("INSERT") });
    await assert.rejects(addDocumentChunks(USER_ID, DOC_ID, chunks(2), db), /db failure/);

    const texts = calls.map((c) => c.text);
    assert.ok(texts.includes("ROLLBACK"));
    assert.ok(!texts.includes("COMMIT"));
    assert.equal(released(), 1);
  });

  test("makes no query for an empty chunk list", async () => {
    const { calls, db } = fakeDb();
    await addDocumentChunks(USER_ID, DOC_ID, [], db);
    assert.equal(calls.length, 0);
  });
});

describe("deleteDocumentChunks", () => {
  test("scopes the delete by document and owner", async () => {
    const { calls, db } = fakeDb();
    await deleteDocumentChunks(USER_ID, DOC_ID, db);

    assert.equal(calls.length, 1);
    assert.match(calls[0].text, /DELETE FROM user_document_chunks/);
    assert.match(calls[0].text, /document_id = \$1 AND user_id = \$2/);
    assert.deepEqual(calls[0].params, [DOC_ID, USER_ID]);
  });
});

describe("searchUserChunks", () => {
  test("filters by owner and expiry and passes the limit", async () => {
    const { calls, db } = fakeDb();
    await searchUserChunks(USER_ID, [1, 0], 8, db);

    const { text, params } = calls[0];
    assert.match(text, /c\.user_id = \$2/);
    assert.match(text, /d\.user_id = \$2/);
    assert.match(text, /d\.expires_at > now\(\)/);
    assert.match(text, /LIMIT \$3/);
    assert.deepEqual(params, ["[1,0]", USER_ID, 8]);
  });

  test("maps rows to chunks with numeric distance", async () => {
    const { db } = fakeDb({
      rows: [{ document_id: DOC_ID, encrypted_content: "cipher", filename: "guia.md", distance: "0.25" }],
    });
    const result = await searchUserChunks(USER_ID, [1, 0], 4, db);
    assert.deepEqual(result, [
      { documentId: DOC_ID, encryptedContent: "cipher", filename: "guia.md", distance: 0.25 },
    ]);
  });
});
