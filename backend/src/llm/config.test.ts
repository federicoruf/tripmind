// llm/config.test.ts
//
// Run with: npx tsx --test src/llm/config.test.ts

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { assertLlmConfig } from "./config";

const GEMINI_ONLY = { GEMINI_API_KEY: "gemini-key", GEMINI_MODEL: "gemini-3.1-flash-lite" };
const WITH_FALLBACK = { ...GEMINI_ONLY, GRK_API_KEY: "groq-secret-key" };

function run(env: Record<string, string>) {
  const warnings: string[] = [];
  const infos: string[] = [];
  assertLlmConfig(env, (m) => warnings.push(m), (m) => infos.push(m));
  return { warnings, infos };
}

describe("assertLlmConfig", () => {
  test("starts with Gemini only and says the fallback is disabled", () => {
    const { warnings, infos } = run(GEMINI_ONLY);
    assert.deepEqual(warnings, []);
    assert.match(infos.join("\n"), /fallback disabled/);
  });

  test("with GRK_API_KEY, logs the fallback model and base URL (defaults: Groq)", () => {
    const { warnings, infos } = run(WITH_FALLBACK);
    assert.deepEqual(warnings, []);
    assert.match(infos.join("\n"), /fallback enabled: openai\/gpt-oss-120b at https:\/\/api\.groq\.com\/openai\/v1/);
  });

  test("never logs key values", () => {
    const { warnings, infos } = run({ ...WITH_FALLBACK, GRK_MODEL: "unknown-model" });
    const all = [...warnings, ...infos].join("\n");
    assert.ok(!all.includes("groq-secret-key"));
    assert.ok(!all.includes("gemini-key"));
  });

  test("names GEMINI_API_KEY when it is missing", () => {
    assert.throws(() => assertLlmConfig({ GEMINI_MODEL: "gemini-3.1-flash-lite" }), /GEMINI_API_KEY/);
  });

  test("names every missing variable", () => {
    assert.throws(() => assertLlmConfig({}), /GEMINI_API_KEY, GEMINI_MODEL/);
  });

  test("treats a blank value as missing", () => {
    assert.throws(() => assertLlmConfig({ ...GEMINI_ONLY, GEMINI_MODEL: "  " }), /GEMINI_MODEL/);
  });

  test("warns for a fallback model without pricing", () => {
    const { warnings } = run({ ...WITH_FALLBACK, GRK_MODEL: "some-other-model" });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /GRK_MODEL="some-other-model"/);
  });
});
