import { generateText } from "../llm/textGeneration";
import { saveMemory } from "../memory";
import { MAX_OUTPUT_TOKENS_MEMORY } from "../constans";
import { logError } from "../utils/logger";

export async function updateUserMemory(
    userId: string,
    prompt: string,
    memoriaAnterior: string | null,
  ): Promise<void> {
    try {
      const instructionMemoria = `Sos un asistente que actualiza un perfil de preferencias de viaje.
      
      Memoria actual del usuario (puede estar vacía): "${memoriaAnterior ?? "(sin datos previos)"}"
      
      Nuevo mensaje del usuario: "${prompt}"
      
      Actualizá el resumen de preferencias en máximo 3 líneas, combinando lo que ya
      se sabía con cualquier preferencia NUEVA que aparezca en el nuevo mensaje
      (ej: ritmo de viaje, presupuesto, intereses, restricciones como horarios o
      mascotas). Si no hay nada nuevo relevante, devolvé la memoria actual sin
      cambios. Respondé SOLO con el resumen, sin explicaciones.`;

      // Gemini first, Groq as fallback (llm/textGeneration.ts).
      const response = await generateText(
        {
          system: instructionMemoria,
          user: prompt,
          maxTokens: MAX_OUTPUT_TOKENS_MEMORY,
        },
        { callName: "memory-update" },
      );

      const nuevoResumen = response.text.trim();
      if (nuevoResumen) {
        await saveMemory(userId, nuevoResumen);
      }
    } catch (err) {
      // Memory is an extra: a failure must never break the main response.
      logError("services:memoryUpdater", "Error actualizando memoria", err);
    }
  }
