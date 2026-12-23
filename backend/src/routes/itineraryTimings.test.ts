// routes/itineraryTimings.test.ts
//
// Phase durations logged by one generation, observed through POST /stream.
// Only external systems are faked: Auth0, Gemini, the embedding API and Postgres.
// Run with: npx tsx --test src/routes/itineraryTimings.test.ts

import { after, afterEach, before, beforeEach, describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";

// Set before the app modules load: dotenv does not override existing values.
process.env.GEMINI_API_KEY = "test-key";
process.env.GEMINI_MODEL = "gemini-2.5-flash";
process.env.GRK_API_KEY = "";
process.env.DEBUG_RAG = "false";
process.env.DOCS_MASTER_KEY = "ab".repeat(32);
process.env.DATABASE_URL = "postgres://test:test@127.0.0.1:1/test";

const USER_ID = "timing-test-user";

// The app modules are required after the auth stub is in place.
const authPath = require.resolve("../middleware/auth");
require.cache[authPath] = {
  id: authPath,
  filename: authPath,
  loaded: true,
  exports: {
    checkJwt: (req: any, _res: unknown, next: () => void) => {
      req.auth = { payload: { sub: USER_ID } };
      next();
    },
  },
} as unknown as NodeModule;

const { pool } = require("../db") as typeof import("../db");
const { _setGeminiClientForTests } =
  require("../llm/providers/gemini") as typeof import("../llm/providers/gemini");
const { encryptText } = require("../utils/textCrypto") as typeof import("../utils/textCrypto");
const router = (require("./itinerary") as typeof import("./itinerary")).default;

const PROMPT = "SECRET-PROMPT 1 día en algún lugar";
const MEMORY = "SECRET-MEMORY";
const DOCUMENT = "SECRET-DOCUMENT";
const DELAY_MS = 40;
// Timers may fire a little early.
const MIN_DURATION_MS = DELAY_MS - 5;

const ITINERARY = JSON.stringify({
  summary: "Un día",
  days: [
    {
      day: 1,
      title: "Centro",
      activities: [{ time: "10:00", description: "Museo", location: "Centro" }],
    },
  ],
});

type CallName = "extraction" | "planner" | "judge" | "memory";
type Reply = string | Error;
let replies: Record<CallName, Reply[]>;
let plannerInputs: string[];
let memoryReadFails: boolean;

function callNameOf(system: string): CallName {
  if (system.includes("Extraé del pedido")) return "extraction";
  if (system.includes("revisor de calidad")) return "judge";
  if (system.includes("actualiza un perfil")) return "memory";
  return "planner";
}

type TimingRecord = { phase: string; requestId: string; attempt?: number; durationMs: number };
let lines: string[] = [];

function timingLines(): string[] {
  return lines.filter((line) => line.includes("[timing]"));
}

function timings(): TimingRecord[] {
  return timingLines().map((line) => JSON.parse(line.slice(line.indexOf("{"))));
}

function phasesAndAttempts() {
  return timings().map(({ phase, attempt }) => [phase, attempt]);
}

let server: Server;
let url: string;
const realFetch = globalThis.fetch;

/** Resolves once the stream is closed and any background memory update is done. */
async function generate(): Promise<string> {
  const response = await realFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: PROMPT }),
  });
  const stream = await response.text();
  if (stream.includes("event: day\n")) await memoryUpdateLogged();
  return stream;
}

async function memoryUpdateLogged(): Promise<void> {
  const deadline = Date.now() + 3_000;
  while (!timings().some(({ phase }) => phase === "memory-update")) {
    assert.ok(Date.now() < deadline, "the memory update did not finish");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

before(async () => {
  const app = express();
  app.use(express.json());
  app.use(router);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/stream`;
});

after(() => {
  server.close();
  _setGeminiClientForTests(null);
});

beforeEach(() => {
  lines = [];
  plannerInputs = [];
  memoryReadFails = false;
  replies = {
    extraction: ['{"city":"","startDate":"","days":1,"interests":[]}'],
    planner: [ITINERARY],
    judge: ['{"valido":true,"motivos":[]}'],
    memory: ["SECRET-MEMORY updated"],
  };

  _setGeminiClientForTests({
    models: {
      generateContent: async (request: { contents: string; config: { systemInstruction: string } }) => {
        await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
        const callName = callNameOf(request.config.systemInstruction);
        if (callName === "planner") plannerInputs.push(request.contents);
        const reply = replies[callName].shift();
        if (reply === undefined) throw new Error("Unexpected model call");
        if (reply instanceof Error) throw reply;
        return { text: reply };
      },
    },
  });

  // The embedding API is the only other user of fetch in this flow.
  mock.method(globalThis, "fetch", async () => Response.json({ embeddings: [{ values: [0.1, 0.2] }] }));

  const query = async (sql: string) => {
    if (sql.includes("resumen_texto FROM user_memory")) {
      // The planner reads the memory first; only the final update must fail.
      if (memoryReadFails && plannerInputs.length > 0) throw new Error(`db down ${MEMORY}`);
      return { rows: [{ resumen_texto: MEMORY }], rowCount: 1 };
    }
    if (sql.includes("FROM user_document_chunks")) {
      return {
        rows: [
          {
            encrypted_content: encryptText(DOCUMENT, USER_ID),
            document_id: "doc-1",
            filename: "trip.pdf",
            distance: 0.1,
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  };
  mock.method(pool, "query", query as any);
  mock.method(pool, "connect", (async () => ({ query, release() {} })) as any);

  for (const method of ["log", "warn", "error"] as const) {
    mock.method(console, method, (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    });
  }
});

afterEach(() => {
  mock.restoreAll();
});

describe("generation phase timings", () => {
  test("a generation logs the duration of every phase and the total, with its requestId", async () => {
    const stream = await generate();

    assert.match(stream, /event: done\ndata: .*"status":"complete"/);
    assert.deepEqual(phasesAndAttempts(), [
      ["trip-context", undefined],
      ["planner", 1],
      ["judge", 1],
      ["total", undefined],
      ["memory-update", undefined],
    ]);

    const records = timings();
    for (const record of records) {
      assert.ok(record.durationMs >= MIN_DURATION_MS, `${record.phase}: ${record.durationMs} ms`);
    }
    // The first three phases run one after another; the memory update runs in
    // the background, after the total.
    assert.ok(records[3].durationMs >= 3 * MIN_DURATION_MS);

    assert.match(records[0].requestId, /^[0-9a-f-]{36}$/);
    assert.equal(new Set(records.map((record) => record.requestId)).size, 1);
  });

  test("a retry logs planner and judge once per attempt, and the trip context once", async () => {
    replies.planner = [ITINERARY, ITINERARY];
    replies.judge = ['{"valido":false,"motivos":["Falta comida"]}', '{"valido":true,"motivos":[]}'];

    await generate();

    assert.deepEqual(phasesAndAttempts(), [
      ["trip-context", undefined],
      ["planner", 1],
      ["judge", 1],
      ["planner", 2],
      ["judge", 2],
      ["total", undefined],
      ["memory-update", undefined],
    ]);
    assert.equal(new Set(timings().map((record) => record.requestId)).size, 1);
  });

  test("the records hold no prompt, document text or traveller memory", async () => {
    await generate();

    // The document did take part in this generation.
    assert.ok(plannerInputs[0].includes(DOCUMENT));
    assert.equal(timingLines().length, 5);
    assert.ok(!timingLines().some((line) => line.includes("SECRET")));
  });

  describe("a phase that fails also logs its duration", () => {
    const modelFailure = () => new Error(`model down ${PROMPT}`);

    // expected: the phases logged, in order. The memory update follows the total.
    const cases: { name: string; fail: () => void; status: string; expected: string[] }[] = [
      {
        name: "trip context",
        fail: () => (replies.extraction = [modelFailure()]),
        status: "complete",
        expected: ["trip-context", "planner", "judge", "total", "memory-update"],
      },
      {
        name: "planner",
        fail: () => (replies.planner = [modelFailure()]),
        status: "failed",
        expected: ["trip-context", "planner", "total"],
      },
      {
        name: "judge",
        fail: () => (replies.judge = [modelFailure()]),
        status: "failed",
        expected: ["trip-context", "planner", "judge", "total"],
      },
      {
        name: "memory update, model call",
        fail: () => (replies.memory = [modelFailure()]),
        status: "complete",
        expected: ["trip-context", "planner", "judge", "total", "memory-update"],
      },
      {
        name: "memory update, reading the previous memory",
        fail: () => (memoryReadFails = true),
        status: "complete",
        expected: ["trip-context", "planner", "judge", "total", "memory-update"],
      },
    ];

    for (const { name, fail, status, expected } of cases) {
      test(name, async () => {
        fail();

        const stream = await generate();

        assert.match(stream, new RegExp(`event: done\\ndata: .*"status":"${status}"`));
        assert.deepEqual(timings().map((record) => record.phase), expected);
        assert.ok(timings().every((record) => Number.isFinite(record.durationMs)));
        assert.ok(!timingLines().some((line) => line.includes("SECRET")));
      });
    }
  });
});
