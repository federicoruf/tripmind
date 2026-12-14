// schemas/itinerarySchema.ts
//
// Plain JSON Schema for the planner output. The same object is sent to
// Gemini (`responseJsonSchema`) and the fallback (`json_schema`, strict), so it
// uses lowercase types, lists every property in `required` (strict mode
// needs it) and forbids extra properties. Zod (itinerarySchema.zod.ts) stays
// the final gate.

const activitySchema = {
  type: "object",
  properties: {
    time: { type: "string" },
    description: { type: "string" },
    location: {
      type: "string",
      description: "Lugar de la actividad. Vacío si no aplica.",
    },
    source: {
      type: "string",
      description:
        "Nombre exacto del archivo fuente (atributo 'fuente' del fragmento usado, ej: 'Lisboa-Guia-viaje.pdf'). Vacío si no vino del contexto.",
    },
  },
  required: ["time", "description", "location", "source"],
  additionalProperties: false,
} as const;

const daySchema = {
  type: "object",
  properties: {
    day: { type: "integer" },
    title: { type: "string" },
    activities: { type: "array", items: activitySchema },
  },
  required: ["day", "title", "activities"],
  additionalProperties: false,
} as const;

export const itinerarySchema = {
  type: "object",
  properties: {
    summary: {
      type: "string",
      description:
        "Resumen del viaje en el idioma del usuario, máximo 500 caracteres: destino, duración, tipo de viaje e intereses principales.",
    },
    days: { type: "array", items: daySchema },
  },
  required: ["summary", "days"],
  additionalProperties: false,
} as const;
