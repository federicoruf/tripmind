// llm/providers/gemini.ts
//
// Gemini adapter (primary text-generation provider). Uses standard JSON
// Schema through `responseJsonSchema`, so the same schema serves the
// OpenAI-compatible fallback.
// Embeddings and image identification call Gemini directly, not through here.

import { GoogleGenAI } from "@google/genai";
import type { TextProvider, TextRequest, TextResult } from "../types";
import { fromGeminiUsage } from "../usage";

let client: GoogleGenAI | null = null;

// Created lazily so the API key is read after dotenv has run.
function getClient(): GoogleGenAI {
  if (!client) {
    client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  }
  return client;
}

export const geminiProvider: TextProvider = {
  name: "gemini",

  model() {
    return process.env.GEMINI_MODEL!;
  },

  async generate(request: TextRequest): Promise<TextResult> {
    const model = this.model();
    const wantsJson = Boolean(request.jsonSchema || request.json);
    const response = await getClient().models.generateContent({
      model,
      contents: request.user,
      config: {
        systemInstruction: request.system,
        maxOutputTokens: request.maxTokens,
        temperature: request.temperature,
        ...(wantsJson ? { responseMimeType: "application/json" } : {}),
        ...(request.jsonSchema ? { responseJsonSchema: request.jsonSchema } : {}),
      },
    });

    return {
      text: response.text ?? "",
      usage: fromGeminiUsage(response.usageMetadata),
      model,
    };
  },
};

// Tests only: lets a test inject a fake client.
export function _setGeminiClientForTests(fake: unknown): void {
  client = fake as GoogleGenAI;
}
