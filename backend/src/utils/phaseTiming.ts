// utils/phaseTiming.ts
//
// Logs how long each phase of a generation takes, as one line per phase:
//   [HH:MM:SS.mmm] [timing] Phase finished {"phase":"planner","requestId":"...","attempt":1,"durationMs":1234}
//
// The fields are a closed list on purpose: the prompt, document text and
// traveller memory must never reach these records, not even inside an error.

import { logStep } from "./logger";

export type GenerationPhase = "trip-context" | "planner" | "judge" | "memory-update" | "total";

export interface PhaseIds {
  requestId?: string;
  // Attempt number within the generation, from 1. Only planner and judge have one.
  attempt?: number;
}

/** Starts timing a phase and returns the function that logs its duration. */
export function startPhase(phase: GenerationPhase, { requestId, attempt }: PhaseIds): () => void {
  const startedAt = performance.now();
  return () =>
    logStep("timing", "Phase finished", {
      phase,
      requestId,
      attempt,
      durationMs: Math.round(performance.now() - startedAt),
    });
}

/** Runs one phase and logs its duration, also when it throws. */
export async function measurePhase<T>(
  phase: GenerationPhase,
  ids: PhaseIds,
  run: () => Promise<T>,
): Promise<T> {
  const finishPhase = startPhase(phase, ids);
  try {
    return await run();
  } finally {
    finishPhase();
  }
}
