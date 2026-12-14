export const MAX_OUTPUT_TOKENS_MEMORY = 150;
export const MAX_OUTPUT_TOKENS_ITINERARY = 4096;  // itinerario completo en JSON
// Trip extraction (replaces the tool loop): a small JSON with city, start
// date, number of days and interests.
export const MAX_OUTPUT_TOKENS_TRIP_EXTRACTION = 256;
// Weather is only requested for this many trip dates, all inside the
// forecast window that getWeather supports.
export const WEATHER_FORECAST_WINDOW_DAYS = 5;
export const MAX_WEATHER_DATES = 5;

// Igual criterio que MAX_CONTEXT_CHARS en buildAugmentedPrompt: cap duro
// para que los resultados de tools no inflen el contexto sin límite.
export const MAX_TOOL_DATA_CHARS = 3000;

// --- Orquestador (Paso 10: planificador + validador con LangGraph) ---
// El validador solo devuelve un JSON chico ({ valido, motivos }), no un
// itinerario completo, por eso el techo es bajo comparado con el resto.
export const MAX_OUTPUT_TOKENS_VALIDATOR = 512;
// Cuántas veces el planificador puede volver a intentar tras un rechazo del
// validador antes de rendirse y devolver el mejor intento disponible.
export const ORCHESTRATOR_MAX_INTENTOS = 2;

// Distancia máxima aceptada. La colección usa coseno explícito (ver
// ingest.ts y el getOrCreateCollection de acá abajo) — 0.6 es el valor
// calibrado con datos reales en promptBuilder.ts (que además siempre pasa
// su propio maxDistance, así que este default solo aplica a otros
// llamadores de retrieveContext que no lo especifiquen).
export const DEFAULT_MAX_DISTANCE = 0.6;

// --- Paso 11: identificación de lugar a partir de una imagen ---
// El resultado es un JSON chico ({ esLugarPuntual, lugar, pais, sugerencias }),
// no hace falta mucho margen.
export const MAX_OUTPUT_TOKENS_IMAGE_IDENTIFY = 256;
// Límite de tamaño de archivo subido (antes de pasar a base64, que pesa ~33% más).
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB
export const ALLOWED_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"];

// --- Paso 12: documentos del usuario para RAG privado ---
// Límites del MVP (ver plan-implementacion-documentos-usuario.md, Fase 0).
export const MAX_DOC_BYTES = 10 * 1024 * 1024; // 10MB
export const ALLOWED_DOC_EXTENSIONS = [".pdf", ".md", ".txt"];
// Tope de fragmentos por documento, para controlar el costo de embeddings
// ante un archivo inusualmente largo (ver Paso 4.4 del plan).
export const MAX_CHUNKS_PER_DOCUMENT = 200;

// --- Itinerary History ---
// Maximo numero de itinerarios guardados por usuario (no vencidos).
export const MAX_ITINERARIES_PER_USER = 10;
// Dias de retencion de los itinerarios guardados.
export const ITINERARY_RETENTION_DAYS = 30;