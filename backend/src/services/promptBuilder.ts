import { retrieveContext } from "../rag/retrieve";
import { retrieveUserContext } from "../rag/retrieveUserDocs";
import { buildAugmentedPrompt, type PromptChunk } from "../utils/buildAugmentedPrompt";
import { resolveTripToolData } from "./tripContext";
import { DEFAULT_MAX_DISTANCE } from "../constans";
import { embed } from "../rag/embed";
import { logStep, logWarn } from "../utils/logger";

/**
 * Arma el prompt final (RAG + tool data) listo para pasarle a generateContent
 * o generateContentStream. Lo comparten la versión streaming y la no-streaming.
 *
 * Busca en paralelo en las guías públicas (retrieveContext) y en los
 * documentos propios del usuario (retrieveUserContext, Paso 6) y los mezcla.
 * Los del usuario van primero: son más específicos a su viaje que las guías
 * genéricas, y buildAugmentedPrompt trunca por caracteres, así que lo más
 * relevante para el usuario no es lo primero que se corta si el contexto
 * combinado no entra completo.
 *
 * Devuelve DOS versiones del prompt:
 * - `prompt`: la real, con los fragmentos del usuario ya descifrados. Es la
 *   única que se manda a Gemini.
 * - `tracePrompt`: idéntica en estructura, pero con los fragmentos del
 *   usuario reemplazados por un marcador. Es la que se guarda en Langfuse.
 */
export interface FinalPrompt {
  prompt: string;
  tracePrompt: string;
  usedPrivate: boolean;
}

/**
 * Everything the planner prompt needs, computed ONCE per request and reused
 * on validator retries (D12). Holds private document text: never pass it to
 * logStep or Langfuse.
 */
export interface TripContext {
  toolData: string;
  chunks: PromptChunk[];
}

export function settledOrEmpty<T>(result: PromiseSettledResult<T[]>, label: string): T[] {
  if (result.status === "fulfilled") return result.value;
  logWarn("service:promptBuilder", `Falló la búsqueda RAG en ${label}; se sigue sin ese contexto`, {
    error: result.reason instanceof Error ? result.reason.message : String(result.reason),
  });
  return [];
}

async function retrieveChunks(prompt: string, userId: string): Promise<PromptChunk[]> {
  // Guides and private documents use the same embedding model and task type, so one
  // embedding of the prompt serves both searches.
  let queryVector: number[];
  try {
    queryVector = await embed(prompt, "RETRIEVAL_QUERY");
  } catch (err) {
    logWarn("service:promptBuilder", "Falló el embedding de la consulta; se sigue sin RAG", {
      error: err instanceof Error ? err.message : String(err),
    });
    return [];
  }
  logStep("service:promptBuilder", "Embedding de la consulta calculado (1 llamada)");

  // RAG is an enhancement: if the vector store fails, the itinerary is still
  // generated from tools and model knowledge. Each search fails independently.
  const [userResult, guideResult] = await Promise.allSettled([
    retrieveUserContext(userId, prompt, { topK: 4, maxDistance: DEFAULT_MAX_DISTANCE, queryVector }),
    retrieveContext(prompt, { topK: 4, maxDistance: DEFAULT_MAX_DISTANCE, queryVector }),
  ]);
  const userChunks: PromptChunk[] = settledOrEmpty(userResult, "documentos del usuario").map((c) => ({
    ...c,
    privado: true,
  }));
  return [...userChunks, ...settledOrEmpty(guideResult, "guías públicas")];
}

/**
 * Trip extraction + tools (one model call) and RAG (one embedding), in
 * parallel. Never throws for a tool or RAG failure.
 */
export async function buildTripContext(prompt: string, userId: string): Promise<TripContext> {
  const [toolData, chunks] = await Promise.all([resolveTripToolData(prompt), retrieveChunks(prompt, userId)]);
  return { toolData, chunks };
}

/**
 * Builds the planner prompt from a precomputed context. `prompt` may differ
 * from the one the context was built for (a retry adds validator feedback).
 */
export function buildPromptFromContext(prompt: string, context: TripContext): FinalPrompt {
  const { toolData, chunks } = context;
  return {
    prompt: buildAugmentedPrompt(prompt, chunks, toolData),
    tracePrompt: buildAugmentedPrompt(prompt, chunks, toolData, { redactPrivate: true }),
    usedPrivate: chunks.some((c) => c.privado),
  };
}
