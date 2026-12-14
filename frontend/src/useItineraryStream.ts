import { useState, useCallback, useRef } from "react";
import { useAuth0 } from "@auth0/auth0-react";
import { toGenerationError, type GenerationError } from "./generationErrors.js";

interface DayActivity {
  time: string;
  description: string;
  location: string;
  source?: string;
}

interface DayData {
  day: number;
  title: string;
  activities: DayActivity[];
}

export interface StreamOutcome {
  status: "complete" | "partial" | "failed";
  emittedDays: number;
  totalDaysEsperados?: number;
}

export function useItineraryStream() {
  const [days, setDays] = useState<DayData[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<GenerationError | null>(null);
  // The prompt that was actually sent, so "Volver a intentar" resends it even
  // if the user edited the textarea afterwards.
  const lastPromptRef = useRef<string | null>(null);
  const [outcome, setOutcome] = useState<StreamOutcome | null>(null);

  const { getAccessTokenSilently } = useAuth0();

  const generate = useCallback(async (prompt: string) => {
    lastPromptRef.current = prompt;
    setDays([]);
    setError(null);
    setOutcome(null);
    setLoading(true);
    
    try {
      const token = await getAccessTokenSilently();
      const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:3000";
      const response = await fetch(`${apiUrl}/api/itinerary/stream`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prompt }),
      });

      if (!response.body) throw new Error("Sin cuerpo de respuesta");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        // Los eventos SSE vienen separados por "\n\n"
        const parts = buffer.split("\n\n");
        buffer = parts.pop() || ""; // lo incompleto queda para el próximo chunk

        for (const part of parts) {
          const eventMatch = part.match(/^event: (.+)$/m);
          const dataMatch = part.match(/^data: (.+)$/m);
          if (!eventMatch || !dataMatch) continue;

          const eventType = eventMatch[1];
          const data = JSON.parse(dataMatch[1]);

          if (eventType === "day") {
            setDays((prev) => [...prev, data as DayData]);
          } else if (eventType === "error") {
            // Message per code; adds the invalid days when the server sends
            // them (e.g. "día 2"). Days already shown stay on screen.
            setError(toGenerationError(data));
          } else if (eventType === "done") {
            setOutcome({
              status: data.status,
              emittedDays: data.emittedDays,
              totalDaysEsperados: data.totalDaysEsperados,
            });
            setLoading(false);
          }
        }
      }

      // Red de seguridad: si el stream se cerró sin mandar el evento "done"
      // (ej: excepción inesperada en el backend), no dejamos el botón
      // trabado en "Armando el itinerario…" para siempre.
      setLoading(false);
    } catch {
      // Network or fetch failure: nothing reached the server's error
      // contract, so it is shown as a retryable unexpected error.
      setError(toGenerationError({ code: "unexpected" }));
      setLoading(false);
    }
  }, []);

  const retry = useCallback(() => {
    if (lastPromptRef.current !== null) generate(lastPromptRef.current);
  }, [generate]);

  return { days, loading, error, outcome, generate, retry };
}
