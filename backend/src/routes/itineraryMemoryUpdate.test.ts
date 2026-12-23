// routes/itineraryMemoryUpdate.test.ts
//
// When and how the traveller memory is updated by one generation, observed
// through POST /stream. Only external systems are faked: Auth0, Gemini, the
// embedding API and Postgres.
// Run with: npx tsx --test src/routes/itineraryMemoryUpdate.test.ts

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

const USER_ID = "memory-test-user";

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
const router = (require("./itinerary") as typeof import("./itinerary")).default;

const PROMPT = "1 día tranquilo en algún lugar";
const DAY = {
  day: 1,
  title: "Centro",
  activities: [{ time: "10:00", description: "Museo", location: "Centro" }],
};
const ACCEPTED = '{"valido":true,"motivos":[]}';
const REJECTED = '{"valido":false,"motivos":["Falta comida"]}';

const itinerary = (...days: unknown[]) => JSON.stringify({ summary: "Un día", days });

type CallName = "extraction" | "planner" | "judge" | "memory";
let replies: Record<Exclude<CallName, "memory">, (string | Error)[]>;
let updateMemoryWithModel: () => Promise<string>;
let readMemoryForUpdate: () => Promise<string>;
let memoryRequests: string[];
let savedMemories: unknown[][];
let lines: string[];
let unhandled: unknown[];

function callNameOf(system: string): CallName {
  if (system.includes("Extraé del pedido")) return "extraction";
  if (system.includes("revisor de calidad")) return "judge";
  if (system.includes("actualiza un perfil")) return "memory";
  return "planner";
}

let server: Server;
let url: string;
const realFetch = globalThis.fetch;

/** Resolves with the whole stream, so only once the connection is closed. */
async function generate(): Promise<string> {
  const response = await realFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: PROMPT }),
    signal: AbortSignal.timeout(3_000),
  });
  return response.text();
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function memoryUpdateFinished(): Promise<void> {
  const deadline = Date.now() + 3_000;
  while (!lines.some((line) => line.includes('"phase":"memory-update"'))) {
    assert.ok(Date.now() < deadline, "the memory update did not finish");
    await pause(5);
  }
  // Leaves room for a late rejection to surface.
  await pause(20);
}

const recordUnhandled = (reason: unknown) => unhandled.push(reason);

before(async () => {
  const app = express();
  app.use(express.json());
  app.use(router);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/stream`;
  process.on("unhandledRejection", recordUnhandled);
});

after(() => {
  process.off("unhandledRejection", recordUnhandled);
  server.close();
  _setGeminiClientForTests(null);
});

beforeEach(() => {
  lines = [];
  unhandled = [];
  memoryRequests = [];
  savedMemories = [];
  readMemoryForUpdate = async () => "Le gusta caminar";
  updateMemoryWithModel = async () => "Le gusta caminar, ritmo tranquilo";
  replies = {
    extraction: ['{"city":"","startDate":"","days":1,"interests":[]}'],
    planner: [itinerary(DAY)],
    judge: [ACCEPTED],
  };

  let judged = false;
  _setGeminiClientForTests({
    models: {
      generateContent: async (request: { contents: string; config: { systemInstruction: string } }) => {
        const callName = callNameOf(request.config.systemInstruction);
        if (callName === "memory") {
          memoryRequests.push(request.contents);
          return { text: await updateMemoryWithModel() };
        }
        if (callName === "judge") judged = true;
        const reply = replies[callName].shift();
        if (reply === undefined) throw new Error("Unexpected model call");
        if (reply instanceof Error) throw reply;
        return { text: reply };
      },
    },
  });

  // The embedding API is the only other user of fetch in this flow.
  mock.method(globalThis, "fetch", async () => Response.json({ embeddings: [{ values: [0.1, 0.2] }] }));

  const query = async (sql: string, params: unknown[]) => {
    if (sql.includes("resumen_texto FROM user_memory")) {
      // The planner also reads the memory, before anything is judged.
      const memory = judged ? await readMemoryForUpdate() : "Le gusta caminar";
      return { rows: [{ resumen_texto: memory }], rowCount: 1 };
    }
    if (sql.includes("INSERT INTO user_memory")) savedMemories.push(params);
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

describe("traveller memory update", () => {
  test("the days, done and the connection close do not wait for the memory", async () => {
    let releaseMemory = () => {};
    const blocked = new Promise<void>((resolve) => (releaseMemory = resolve));
    updateMemoryWithModel = async () => {
      await blocked;
      return "Ritmo tranquilo";
    };

    try {
      const stream = await generate();

      assert.match(stream, /event: day\n/);
      assert.match(stream, /event: done\ndata: .*"status":"complete"/);
      assert.deepEqual(savedMemories, []);
    } finally {
      releaseMemory();
    }

    await memoryUpdateFinished();
    assert.deepEqual(savedMemories, [[USER_ID, "Ritmo tranquilo"]]);
  });

  describe("a failure is only logged", () => {
    const cases: { name: string; fail: () => void }[] = [
      {
        name: "reading the previous memory",
        fail: () => (readMemoryForUpdate = async () => Promise.reject(new Error("memory failure"))),
      },
      {
        name: "calling the model",
        fail: () => (updateMemoryWithModel = async () => Promise.reject(new Error("memory failure"))),
      },
    ];

    for (const { name, fail } of cases) {
      test(name, async () => {
        fail();

        const stream = await generate();
        await memoryUpdateFinished();

        assert.match(stream, /event: day\n/);
        assert.match(stream, /event: done\ndata: .*"status":"complete"/);
        assert.doesNotMatch(stream, /event: error/);
        assert.deepEqual(savedMemories, []);
        assert.ok(lines.some((line) => line.includes("Error actualizando memoria") && line.includes("memory failure")));
        assert.deepEqual(unhandled, []);
      });
    }
  });

  describe("a failed generation does not update the memory", () => {
    const cases: { name: string; fail: () => void }[] = [
      { name: "the planner fails", fail: () => (replies.planner = [new Error("model down")]) },
      { name: "the judge fails", fail: () => (replies.judge = [new Error("model down")]) },
      {
        name: "no attempt has a well-formed day",
        fail: () => {
          replies.planner = Array(3).fill(itinerary({ day: 1, activities: DAY.activities }));
          replies.judge = Array(3).fill(REJECTED);
        },
      },
      {
        name: "no attempt has any day",
        fail: () => {
          replies.planner = Array(3).fill(itinerary());
          replies.judge = Array(3).fill(REJECTED);
        },
      },
    ];

    for (const { name, fail } of cases) {
      test(name, async () => {
        fail();

        const stream = await generate();
        await pause(50);

        assert.doesNotMatch(stream, /event: day\n/);
        assert.match(stream, /event: done\n/);
        assert.deepEqual(memoryRequests, []);
        assert.deepEqual(savedMemories, []);
      });
    }
  });

  test("a partial itinerary updates the memory once, with the original prompt", async () => {
    replies.planner = Array(3).fill(itinerary(DAY));
    replies.judge = Array(3).fill(REJECTED);

    const stream = await generate();
    await memoryUpdateFinished();

    assert.match(stream, /event: done\ndata: .*"status":"partial"/);
    assert.deepEqual(memoryRequests, [PROMPT]);
    assert.equal(savedMemories.length, 1);
  });
});
