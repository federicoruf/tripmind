// schemas/tripExtractionSchema.zod.ts
//
// Application-side gate for the trip-extraction output (the provider's JSON
// Schema is not trusted on its own).

import { z } from "zod";
import { TRIP_INTERESTS } from "./tripExtractionSchema";

export const TripExtractionSchema = z.object({
  city: z.string().trim(),
  // "" when unknown; otherwise an ISO date (YYYY-MM-DD).
  startDate: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
  days: z.number().int().min(0).max(60),
  interests: z.array(z.enum(TRIP_INTERESTS)),
});

export type TripExtraction = z.infer<typeof TripExtractionSchema>;
