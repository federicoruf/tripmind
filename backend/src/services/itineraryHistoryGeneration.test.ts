// services/itineraryHistoryGeneration.test.ts
//
// Generation -> save -> read, with only the model call replaced.
// Run with: npx tsx --test src/services/itineraryHistoryGeneration.test.ts

import { test, describe, beforeEach, after, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../db";
import { encryptText } from "../utils/textCrypto";
import { geminiProvider } from "../llm/providers/gemini";
import { generateItinerary } from "./itinerary";
import { getItinerary, listItineraries } from "./itineraryHistory";

const TEST_USER_ID = "history-generation-user-001";

const DAYS = [
  {
    day: 1,
    title: "Alfama y el centro",
    activities: [
      { time: "09:00", description: "Subir al castillo", location: "Castelo de São Jorge", source: "" },
    ],
  },
];

async function cleanupTestData() {
  await pool.query("DELETE FROM user_itineraries WHERE user_id = $1", [TEST_USER_ID]);
}

/** Runs a generation whose model answers with `answer`. */
function generateWith(answer: unknown) {
  mock.method(geminiProvider, "generate", async () => ({
    text: JSON.stringify(answer),
    usage: null,
    model: "fake-model",
  }));
  return generateItinerary("1 día en Lisboa", TEST_USER_ID, {
    actualizarMemoria: false,
    tripContext: { toolData: "", chunks: [] },
  });
}

describe("history of a generated itinerary", () => {
  beforeEach(async () => {
    process.env.DOCS_MASTER_KEY = "e".repeat(64);
    await cleanupTestData();
  });
  afterEach(async () => {
    mock.restoreAll();
    await cleanupTestData();
  });
  after(() => pool.end());

  test("a generated itinerary is read back with its days", async () => {
    const delivered = await generateWith({ summary: "Lisboa, 1 día", days: DAYS });
    assert.deepEqual(delivered, DAYS);

    const [item] = await listItineraries(TEST_USER_ID);
    const detail = await getItinerary(TEST_USER_ID, item.id);

    assert.deepEqual(detail?.itinerary.days, DAYS);
  });

  test("an itinerary saved in the old form (bare array of days) has the same shape when read", async () => {
    const { rows } = await pool.query(
      `INSERT INTO user_itineraries (user_id, prompt, summary, itinerary_json, created_at, expires_at)
       VALUES ($1, 'Old prompt', 'Old summary', $2, now(), now() + interval '30 days')
       RETURNING id`,
      [TEST_USER_ID, encryptText(JSON.stringify(DAYS), TEST_USER_ID)],
    );

    const detail = await getItinerary(TEST_USER_ID, rows[0].id);

    assert.deepEqual(detail?.itinerary, { days: DAYS });
  });

  test("an itinerary that does not match the schema is delivered but not saved, with a warning without its content", async () => {
    const warn = mock.method(console, "warn", () => {});
    const invalidDays = [{ day: 1, title: "Secret title", activities: [] }];

    const delivered = await generateWith({ summary: "Secret summary", days: invalidDays });

    assert.deepEqual(delivered, invalidDays);
    assert.deepEqual(await listItineraries(TEST_USER_ID), []);
    const warnings = warn.mock.calls.map((call) => call.arguments.join(" ")).join("\n");
    assert.match(warnings, /no cumple el esquema/);
    assert.doesNotMatch(warnings, /Secret|Lisboa/);
  });

  test("a failure while saving does not prevent the delivery", async () => {
    mock.method(console, "warn", () => {});
    delete process.env.DOCS_MASTER_KEY; // encryption throws

    const delivered = await generateWith({ summary: "Lisboa, 1 día", days: DAYS });

    assert.deepEqual(delivered, DAYS);
    assert.deepEqual(await listItineraries(TEST_USER_ID), []);
  });
});
