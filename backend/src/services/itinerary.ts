// services/itinerary.ts
import { itinerarySchema } from "../schemas/itinerarySchema";
import { Day } from "../schemas/itinerarySchema.zod";
import { generateText } from "../llm/textGeneration";
import { getMemory } from "../memory";
import { buildSystemInstruction } from "../utils/buildSystemInstruction";
import { buildPromptFromContext, buildTripContext, type TripContext } from "./promptBuilder";
import { MAX_OUTPUT_TOKENS_ITINERARY } from "../constans";
import { updateUserMemory } from "./memoryUpdater";
import { saveItinerary } from "./itineraryHistory";
import { propagateAttributes, startActiveObservation } from "@langfuse/tracing";
import { logStep, logWarn, previewTexto } from "../utils/logger";
import { measurePhase } from "../utils/phaseTiming";

const OUTPUT_PRIVADO_OCULTO = "[output omitido: se usaron documentos privados del usuario]";
export const MAX_SUMMARY_LENGTH = 500;

/** History summary: the planner's, or the original prompt as fallback. */
export function historySummary(summary: unknown, promptOriginal: string): string {
  const text = typeof summary === "string" && summary.trim() ? summary.trim() : promptOriginal;
  return text.slice(0, MAX_SUMMARY_LENGTH);
}

/**
 * Generación NO streaming: usada por el eval, tests, o cualquier consumidor
 * que solo necesite el itinerario final ya armado (sin ir emitiendo por SSE).
 */
export async function generateItinerary(
  prompt: string,
  userId: string,
  options?: {
    // Prompt "limpio" a guardar en memoria de usuario, cuando `prompt`
    // difiere del pedido original (ej: un reintento del orquestador del
    // Paso 10, que le agrega feedback del validador al prompt). Por
    // defecto es el mismo `prompt`, para no romper llamadas existentes.
    promptOriginal?: string;
    // Permite que el orquestador desactive la actualización automática de
    // memoria por intento, y la haga una sola vez al final del grafo (evita
    // llamar al LLM de memoria una vez por cada reintento).
    actualizarMemoria?: boolean;
    // UUID único por solicitud de generación para deduplicar guardados.
    // Si se proporciona, solo un itinerario será guardado por requestId,
    // incluso si el orquestador hace múltiples reintentos.
    requestId?: string;
    // Precomputed trip context (tool data + RAG). The orchestrator passes it
    // so retries reuse it; other callers (eval) omit it and it is built here.
    tripContext?: TripContext;
    // Attempt number within the generation, only used to label its timings.
    attempt?: number;
  },
): Promise<Day[]> {
  const promptOriginal = options?.promptOriginal ?? prompt;
  const actualizarMemoria = options?.actualizarMemoria ?? true;

  logStep("service:itinerary", "Generando itinerario", {
    userId,
    prompt: previewTexto(prompt),
  });

  return startActiveObservation("generate-itinerary", async (trace) => {
    return propagateAttributes({ userId }, async () => {
      trace.update({ input: prompt });

      const tripContext = options?.tripContext ?? (await buildTripContext(prompt, userId));
      const { prompt: augmentedPrompt, tracePrompt, usedPrivate } = buildPromptFromContext(prompt, tripContext);
      logStep("service:itinerary", "Prompt aumentado listo (RAG + tools)", {
        chars: augmentedPrompt.length,
      });
      const memoria = await getMemory(userId);

      const response = await measurePhase(
        "planner",
        { requestId: options?.requestId, attempt: options?.attempt },
        () =>
          generateText(
            {
              system: buildSystemInstruction(memoria),
              user: augmentedPrompt,
              jsonSchema: itinerarySchema as unknown as Record<string, unknown>,
              schemaName: "itinerary",
              maxTokens: MAX_OUTPUT_TOKENS_ITINERARY,
            },
            {
              callName: "planner",
              // tracePrompt: without the user's document text (Paso 7).
              traceInput: tracePrompt,
              traceOutput: (text) => (usedPrivate ? OUTPUT_PRIVADO_OCULTO : text),
            },
          ),
      );

      const parsed = JSON.parse(response.text || "{}");
      trace.update({ output: usedPrivate ? OUTPUT_PRIVADO_OCULTO : parsed.days });

      logStep("service:itinerary", "Itinerario parseado", {
        dias: parsed.days?.length ?? 0,
        provider: response.provider,
      });

      if (actualizarMemoria) {
        updateUserMemory(userId, promptOriginal, memoria);
      }

      // Save to history without blocking the response if it fails. The
      // summary comes from the planner (D14); the truncated original prompt
      // is the fallback. requestId deduplicates saves across retries.
      try {
        const summary = historySummary(parsed.summary, promptOriginal);
        await saveItinerary(userId, promptOriginal, summary, JSON.stringify(parsed.days), options?.requestId);
      } catch (saveError) {
        logWarn("service:itinerary", "No se pudo guardar en historial", {
          error: saveError instanceof Error ? saveError.message : String(saveError),
          requestId: options?.requestId,
        });
      }

      return parsed.days;
    });
  });
}
