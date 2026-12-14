// services/tripContext.ts
//
// Builds the tool data for the planner with ONE model call. It replaces the
// old tool loop (up to 5 function-calling rounds):
//   1. One structured call extracts { city, startDate, days, interests }.
//   2. The code calls get_weather / get_places directly, in parallel.
// Extraction or tool failures never fail the request: the planner then works
// with less context (RAG and model knowledge).

import { startObservation } from "@langfuse/tracing";
import { generateText } from "../llm/textGeneration";
import { tripExtractionSchema } from "../schemas/tripExtractionSchema";
import { TripExtraction, TripExtractionSchema } from "../schemas/tripExtractionSchema.zod";
import { getPlaces, getWeather } from "../tools/tripTools";
import {
  MAX_OUTPUT_TOKENS_TRIP_EXTRACTION,
  MAX_TOOL_DATA_CHARS,
  MAX_WEATHER_DATES,
  WEATHER_FORECAST_WINDOW_DAYS,
} from "../constans";
import { logStep, logWarn, previewTexto } from "../utils/logger";

const DAY_MS = 86_400_000;

// Injectable for tests.
export type TripContextDeps = {
  generate?: typeof generateText;
  getWeather?: typeof getWeather;
  getPlaces?: typeof getPlaces;
  now?: () => Date;
};

function isoDate(date: Date): string {
  return date.toISOString().split("T")[0];
}

function extractionInstruction(today: string): string {
  return `Hoy es ${today}. Extraé del pedido de viaje del usuario:
- city: la ciudad de destino principal (si nombra varias, la primera). Vacío si no nombra ninguna.
- startDate: la fecha de inicio en formato YYYY-MM-DD. Para fechas relativas ("octubre", "el mes que viene", "la semana que viene") usá la próxima ocurrencia a partir de hoy, nunca años anteriores. Vacío si no se puede deducir.
- days: la cantidad de días del viaje. 0 si no se menciona.
- interests: solo de esta lista: "naturaleza", "comida", "cultura". Vacío si no hay ninguno.
Respondé solo con el JSON.`;
}

async function extractTrip(prompt: string, deps: TripContextDeps, today: string): Promise<TripExtraction | null> {
  const generate = deps.generate ?? generateText;
  try {
    const response = await generate(
      {
        system: extractionInstruction(today),
        user: prompt,
        jsonSchema: tripExtractionSchema as unknown as Record<string, unknown>,
        schemaName: "trip_extraction",
        maxTokens: MAX_OUTPUT_TOKENS_TRIP_EXTRACTION,
      },
      // The trip request itself is not private document text, so it can be
      // traced, as the old tool loop did.
      { callName: "trip-extraction", traceInput: prompt, traceOutput: (text) => text },
    );

    const parsed = TripExtractionSchema.safeParse(JSON.parse(response.text || "{}"));
    if (!parsed.success) {
      logWarn("service:tripContext", "La extracción no tiene el formato esperado; se sigue sin datos de tools", {
        issues: parsed.error.issues.map((i) => i.message),
      });
      return null;
    }
    return parsed.data;
  } catch (err) {
    logWarn("service:tripContext", "Falló la extracción del viaje; se sigue sin datos de tools", {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * Trip dates (YYYY-MM-DD) that fall inside the weather forecast window,
 * capped at MAX_WEATHER_DATES. Empty when the start date is unknown.
 */
export function weatherDates(extraction: TripExtraction, now: Date): string[] {
  if (!extraction.startDate) return [];
  const start = new Date(`${extraction.startDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime())) return [];

  const today = new Date(`${isoDate(now)}T00:00:00Z`);
  const tripDays = Math.max(extraction.days, 1);
  const dates: string[] = [];

  for (let i = 0; i < tripDays && dates.length < MAX_WEATHER_DATES; i++) {
    const date = new Date(start.getTime() + i * DAY_MS);
    const daysAhead = Math.round((date.getTime() - today.getTime()) / DAY_MS);
    if (daysAhead >= 0 && daysAhead <= WEATHER_FORECAST_WINDOW_DAYS) {
      dates.push(isoDate(date));
    }
  }
  return dates;
}

type ToolCall = { name: "get_weather" | "get_places"; args: Record<string, string>; run: () => Promise<unknown> };

async function runTool(call: ToolCall): Promise<string | null> {
  const span = startObservation(call.name, { input: call.args }, { asType: "tool" });
  try {
    const result = await call.run();
    span.update({ output: result }).end();
    return `[${call.name}] ${JSON.stringify(result)}`;
  } catch (err) {
    span.update({ level: "ERROR", statusMessage: String(err) }).end();
    logWarn("service:tripContext", `Falló ${call.name}; se omite su resultado`, {
      args: call.args,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * Returns the tool-data block for the planner prompt ("" when there is no
 * city or the extraction failed). Makes exactly one model call.
 */
export async function resolveTripToolData(prompt: string, deps: TripContextDeps = {}): Promise<string> {
  const now = (deps.now ?? (() => new Date()))();
  const weather = deps.getWeather ?? getWeather;
  const places = deps.getPlaces ?? getPlaces;

  logStep("service:tripContext", "Extrayendo datos del viaje", { prompt: previewTexto(prompt) });
  const extraction = await extractTrip(prompt, deps, isoDate(now));

  if (!extraction?.city) {
    logStep("service:tripContext", "Sin ciudad de destino: no se llaman tools");
    return "";
  }

  const city = extraction.city;
  const calls: ToolCall[] = [
    ...weatherDates(extraction, now).map((date) => ({
      name: "get_weather" as const,
      args: { city, date },
      run: () => weather(city, date),
    })),
    ...[...new Set(extraction.interests)].map((category) => ({
      name: "get_places" as const,
      args: { city, category },
      run: () => places(city, category),
    })),
  ];

  logStep("service:tripContext", "Llamando tools", {
    city,
    startDate: extraction.startDate,
    days: extraction.days,
    calls: calls.map((c) => `${c.name}(${Object.values(c.args).join(", ")})`),
  });

  const entries = (await Promise.all(calls.map(runTool))).filter((e): e is string => e !== null);
  const result = truncateToolData(entries, MAX_TOOL_DATA_CHARS);

  logStep("service:tripContext", "Datos de tools listos", { entradas: entries.length, chars: result.length });
  return result;
}

/**
 * Joins the tool results without exceeding `maxChars`, cutting by WHOLE
 * entry ("[tool_name] {json}"), never in the middle: half a JSON confuses
 * the model more than a missing entry.
 */
export function truncateToolData(entries: string[], maxChars: number): string {
  const included: string[] = [];
  let length = 0;
  let omitted = false;

  for (const entry of entries) {
    const withNewline = entry.length + 1; // +1 for the "\n" when joining
    if (length + withNewline > maxChars) {
      omitted = true;
      break;
    }
    included.push(entry);
    length += withNewline;
  }

  // Edge case: not even the first entry fits. Return it truncated and
  // marked rather than an empty block.
  if (included.length === 0 && entries.length > 0) {
    return entries[0].slice(0, maxChars) + "\n[...entrada truncada por tamaño]";
  }

  const text = included.join("\n");
  return omitted
    ? `${text}\n[...se omitieron ${entries.length - included.length} resultado(s) de tools por límite de tamaño]`
    : text;
}
