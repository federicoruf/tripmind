// schemas/tripExtractionSchema.ts
//
// JSON Schema for the single trip-extraction call that replaces the tool
// loop. Plain JSON Schema so the same object works with the fallback
// (`json_schema`, strict) and Gemini (`responseJsonSchema`). Strict mode
// needs every property in `required`, so unknown values come back as "" / 0
// / [] instead of being omitted.

// Categories supported by tools/tripTools.ts getPlaces().
export const TRIP_INTERESTS = ["naturaleza", "comida", "cultura"] as const;

export const tripExtractionSchema = {
  type: "object",
  properties: {
    city: {
      type: "string",
      description: "Ciudad de destino principal. Vacío si el pedido no nombra ninguna.",
    },
    startDate: {
      type: "string",
      description: "Fecha de inicio del viaje en formato YYYY-MM-DD. Vacío si no se puede deducir.",
    },
    days: {
      type: "integer",
      description: "Cantidad de días del viaje. 0 si no se menciona.",
    },
    interests: {
      type: "array",
      items: { type: "string", enum: [...TRIP_INTERESTS] },
      description: "Intereses mencionados, solo de la lista permitida. Vacío si no hay.",
    },
  },
  required: ["city", "startDate", "days", "interests"],
  additionalProperties: false,
} as const;
