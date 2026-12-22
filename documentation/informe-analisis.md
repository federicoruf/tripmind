# Informe de análisis: TripMind

> Contrasté el README con el código real. Leí los archivos y no ejecuté nada: ni tests, ni build, ni la app. Verifiqué a mano tres hallazgos (el CORS `*`, el `await` de la memoria y los límites del body). Lo demás viene de leer el código.

---

## 1. Qué es

TripMind es un planificador de viajes con IA. Le escribís algo como *"3 días en Lisboa en octubre, ritmo tranquilo"* y te arma un itinerario día por día. Cada actividad indica de dónde salió:

- tus documentos privados,
- las guías públicas,
- datos en vivo (clima y lugares),
- o el conocimiento propio del modelo.

Además:

- **Plan desde una foto:** subís una imagen, el modelo identifica el lugar y te propone un viaje.
- **Historial:** guarda hasta 10 itinerarios por usuario durante 30 días.
- **Memoria:** recuerda tus preferencias de un viaje a otro.

---

## 2. Arquitectura general

```
React 19 + Vite + Auth0 (Firebase Hosting)
        │  Bearer JWT · fetch + ReadableStream (SSE)
        ▼
Express 5 + TypeScript (Render)
  checkJwt → rutas → servicios → orquestador LangGraph
        │
        ├── Postgres Neon + pgvector  (memoria, docs, historial, chunks)
        ├── Gemini                    (texto, embeddings, visión, juez de eval)
        ├── Groq                      (fallback de texto, opcional)
        └── OpenWeatherMap / Geoapify (datos en vivo)

GitHub Actions (diario 03:00 UTC) → POST /internal/cleanup
```

---

## 3. Flujo principal: `POST /api/itinerary/stream`

1. **Ruta** (`backend/src/routes/itinerary.ts`):
   - valida el JWT;
   - rechaza prompts vacíos o de más de 2000 caracteres;
   - genera un `requestId` y abre la conexión SSE.
2. **Grafo LangGraph** (`backend/src/orchestrator/graph.ts`): `START → planificador → validador`. Después decide si termina o reintenta, con un máximo de 2 intentos.
3. **Planificador** (`backend/src/orchestrator/nodes/planificador.ts`):
   - **Solo en la primera pasada** arma el contexto del viaje (`buildTripContext`), que corre dos cosas en paralelo:
     - **Extracción del viaje:** 1 llamada al LLM saca ciudad, fechas e intereses. Después el código llama directamente a `getWeather` y `getPlaces`, sin un loop de herramientas.
     - **RAG:** genera un único embedding de la consulta y busca en los documentos privados del usuario (que se desencriptan) y en las guías públicas. Trae hasta 4 fragmentos de cada lado con distancia ≤ 0.6, y los del usuario van primero.
   - `generateItinerary` junta ese contexto con la memoria del usuario y el system prompt, y llama al LLM con un JSON Schema.
   - Guarda en el historial en cada intento. Como usa el `requestId`, los reintentos actualizan la misma fila.
4. **Validador** (`backend/src/orchestrator/nodes/validador.ts`):
   - Primero aplica reglas fijas: días duplicados o no consecutivos, actividades repetidas.
   - Si pasan, un LLM hace de juez. Si rechaza el plan, le devuelve los motivos al planificador.
   - Si la respuesta del juez no se puede parsear, el plan **cuenta como válido**.
5. **Capa LLM** (`backend/src/llm/textGeneration.ts`):
   - Va primero a Gemini y, si falla después de sus reintentos, a Groq (solo si hay `GRK_API_KEY`).
   - Antes de llamar revisa el presupuesto en USD.
   - Reintenta con backoff: hasta 3 intentos y 15 s de espera.
   - Registra el costo y la traza en Langfuse.
6. **Memoria:** al terminar el grafo, se reescribe la memoria del usuario a partir del prompt.
7. **SSE:** cada día se valida con Zod y se manda como evento `day`. Puede salir un evento `error` (`stage: schema | validation`, o los códigos `rate_limited`, `quota_exhausted`, `budget_exhausted`, `unexpected`) y al final `done` con `complete`, `partial` o `failed`.

> ⚠️ **Hoy el streaming no es real.** No sale ningún byte hasta que termina todo el grafo *y* la actualización de memoria (`graph.ts:78`). Después los días se mandan juntos.

**Llamadas al modelo:** 5 si el primer plan pasa, 7 si hay un reintento.

---

## 4. Otras rutas

| Ruta | Auth | Cómo funciona |
|---|---|---|
| `POST /api/documents/upload` | JWT | PDF, MD o TXT en base64. Extrae el texto → lo parte en chunks (1600 caracteres, 200 de solapamiento, máximo 200) → genera los embeddings → encripta con AES-256-GCM → inserta todo en una transacción. Máximo 5 documentos activos, expiran a los 30 días. El archivo original nunca se guarda. |
| `GET` / `DELETE /api/documents` | JWT | Filtra siempre por `user_id`. Al borrar un documento, sus chunks se borran en cascada. |
| `POST /api/image/identify` | JWT | jpeg, png o webp hasta 5MB. Solo usa Gemini, sin fallback a Groq. |
| `GET` / `DELETE /api/itinerary/history[/:id]` | JWT | Hasta 10 por usuario; cuando se pasa, borra el más viejo. El JSON del itinerario se guarda encriptado. |
| `POST /internal/cleanup` | `x-cron-secret` | Compara el secreto con `timingSafeEqual`. Borra documentos e itinerarios vencidos. |

---

## 5. Modelo de datos (`backend/script_sql/`)

- `user_documents`: metadatos, estado (`processing`, `ready`, `error`) y `expires_at`.
- `user_itineraries`: prompt y summary en texto plano, `itinerary_json` encriptado, `request_id` con índice único parcial.
- `user_memory`: `user_id` y `resumen_texto`.
- `guide_chunks` y `user_document_chunks`: `vector(3072)` (pgvector).
  - **No tienen índice ANN** porque pgvector no indexa más de 2000 dimensiones. Cada búsqueda es un scan exacto: anda bien con pocos datos, pero no escala.
- Hay dos migraciones con el prefijo `003_`. No rompe nada: `migrate.mjs` las ordena alfabéticamente y registra cada una por su nombre completo.

---

## 6. Frontend

- `Auth0Provider` con `cacheLocation="localstorage"`. Cada hook pide el token con `getAccessTokenSilently()`.
- El SSE se lee con `fetch` y un `ReadableStream`, no con `EventSource`, porque hace falta mandar el header `Authorization`.
- `App.tsx` tiene tres vistas: itinerario, documentos e historial. `ImageUploader` completa el prompt a partir de la foto.
- Hooks: `useItineraryStream`, `useDocumentUpload`, `useImageIdentify`, `useItineraryHistory`, `useUserDocuments`.

---

## 7. Librerías y herramientas

| Área | Herramienta |
|---|---|
| LLM | `@google/genai` (Gemini: texto, embeddings, visión). Groq vía `fetch`, con API compatible con OpenAI |
| Orquestación | `@langchain/langgraph` |
| Backend | `express` 5, `cors`, `pg`, `pdf-parse`, `zod` 4, `best-effort-json-parser` |
| Auth | `express-oauth2-jwt-bearer` (backend), `@auth0/auth0-react` (frontend) |
| Observabilidad | `@langfuse/otel`, `@langfuse/tracing`, `@opentelemetry/sdk-node` |
| Dev | `tsx` (dev y tests), `typescript`, `dotenv-cli`, test runner nativo de Node |
| Frontend | React 19, Vite 8, ESLint 10, Testing Library, jsdom |
| CI/CD | GitHub Actions (deploy a Firebase en PR y merge, cron de limpieza) |
| Calidad | CodeRabbit (auto-review), eval LLM-as-judge (`npm run eval`) |
| Herramientas de IA | `.claude/agents` (review-security, review-performance, review-docs-api, test-runner, migration-checker), skills de OpenSpec y Jira, `.vibe/` (espejo de lo anterior para Mistral Vibe), MCP con github, atlassian y playwright |
| Proceso | OpenSpec (propuesta → diseño → tareas → archivo), colección Bruno para pruebas manuales |

**Dependencias que sobran:** `chromadb` y `ts-node`. Chroma ya se reemplazó por pgvector y `ts-node` no lo usa ningún script.

---

## 8. Diferencias entre la documentación y el código

- **Restos de Chroma:** `chromaClient.ts`, `copyChromaToPg.ts` (marcado como TEMPORARY), los scripts `copy:chroma` y comentarios viejos.
- **El hosting aparece de cuatro formas distintas:** el README dice Render, el `Dockerfile` dice Cloud Run, los comentarios mencionan Cloud Scheduler (el cron real corre en GitHub Actions) y en `db.ts` aparece Railway.
- **El system prompt no coincide con el formato del RAG:** el prompt pide `source: "Fragmento 2"`, pero `buildAugmentedPrompt` arma `<fragmento fuente="...">` sin número. Esto afecta directamente la atribución de fuentes, que es lo que distingue al producto.
- **Se rompe la regla de AGENTS.md de escribir todo en inglés:** `planificador`, `validador`, `decidirSiguientePaso`, `valido`, `motivos`, `resumen_texto`.
- **Errores de tipeo en nombres de archivo:** `constans.ts`, `constLogger.test.ts`, `Computefinaloutcome.test.ts`.
- `READMEOld.md` sigue en el repo.

---

## 9. Riesgos y deuda técnica

### 🔴 Alta prioridad

1. **CORS `*` en el endpoint SSE** (`routes/itinerary.ts:51`). Pisa el origen restringido configurado en `index.ts`.
2. **No hay rate limiting en ningún lado.** El presupuesto en USD está en memoria, es por proceso y lo comparten todos los usuarios: uno solo puede agotarlo para todos.
3. **Vías de prompt injection:**
   - el nombre del archivo entra sin escapar en `fuente="..."`;
   - el texto de los documentos privados entra al prompt sin la regla de "tratalo como datos";
   - **la memoria persiste el ataque:** se reescribe con el LLM a partir del prompt crudo y se inyecta en el system instruction de los pedidos siguientes.
4. **Bug probable de tamaño en el upload:** el cliente acepta archivos de hasta 10MB, pero en base64 ocupan unos 13.3MB y el límite del JSON es 8mb. Cualquier archivo de más de ~6MB termina en un 413 que el frontend muestra como `UNKNOWN_ERROR`.

### 🟡 Media prioridad

- **Sin timeouts:** las llamadas a Gemini (texto, embeddings, visión) y los `fetch` a clima y lugares no tienen timeout, y estos últimos tampoco revisan `res.ok`.
- **Pool de Postgres sin configurar:** sin máximo de conexiones ni timeouts. Además usa `ssl: { rejectUnauthorized: false }`.
- **Desconexiones y espera inicial:** si el cliente se desconecta, el grafo sigue gastando tokens. Y como no hay heartbeat, la espera larga antes del primer byte puede cortarse por timeout de algún proxy.
- **El frontend no revisa `response.ok`** en `useItineraryStream`: un 400 o un 401 termina en silencio, sin mostrar error.
- **El token de Auth0 está en localStorage**, así que cualquier XSS puede leerlo.
- **El límite de 5 documentos tiene una race condition** (cuenta e inserta en pasos separados), y los documentos en estado `error` también cuentan para ese límite.
- **Si el modelo omite `days`, el validador explota con un TypeError**, que llega al usuario como `unexpected`.

### 🟢 Performance

- **Upload lento:** hasta 200 embeddings de a uno, en secuencia, dentro del mismo request. Habría que hacerlos en batch o en paralelo con límite.
- **Llamadas repetidas:** `geocodeCity` se repite en cada llamada a clima y lugares, y `getMemory` se lee varias veces por request.
- **Primer byte tardío:** la actualización de memoria bloquea el SSE. Se puede mandar primero la respuesta y actualizar la memoria después.

### Cobertura de tests

- **Backend (20 archivos de test):** no hay tests de:
  - el orquestador (grafo, planificador, validador);
  - las rutas y el middleware de auth;
  - `userDocuments`, `imageIdentifier`, `memoryUpdater`, `cleanupExpiredDocuments`;
  - las piezas de RAG (`chunk`, `extract`, `embed`, `retrieveUserDocs`) y `tripTools`.
- **Frontend:** faltan tests de `useItineraryStream`, `useImageIdentify` y `useUserDocuments`.

### CI

- Los workflows solo construyen y despliegan el frontend, y corren el cron de limpieza.
- **No se corren tests, build ni lint del backend, ni tests o lint del frontend.** El deploy del backend tampoco está en CI.

---

## 10. Recomendaciones, por orden de impacto

1. Sacar el CORS `*` del SSE y agregar rate limiting por usuario, junto con un presupuesto por usuario.
2. Blindar los prompts: escapar el nombre del archivo, marcar los documentos y la memoria como datos no confiables, y sanear lo que se guarda en memoria.
3. Agregar un job de CI que corra los tests y el `tsc` del backend y los tests y el lint del frontend.
4. Agregar timeouts a todas las llamadas externas y configurar el pool de Postgres.
5. Hacer streaming real: mandar un heartbeat y actualizar la memoria después de responder.
6. Alinear el formato de los fragmentos entre el system prompt y `buildAugmentedPrompt`.
7. Arreglar el límite de upload: subir el límite del body o mandar el archivo como multipart.
8. Limpiar lo que quedó: Chroma, `ts-node`, `READMEOld.md`, los comentarios de hosting y los nombres en español.
9. Escribir tests para el orquestador y las rutas.

---

**No revisado:** `eval-runner.ts`, `READMEOld.md` y los componentes visuales del frontend.
