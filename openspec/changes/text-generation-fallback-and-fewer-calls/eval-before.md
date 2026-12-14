# Eval before the planner migration (task 4.1)

- Date: 2026-12-14
- Code: `master` 9f43ca4 plus the read-only Chroma hotfix (branch `hotfix/chroma-read-only`): original tool loop, Gemini planner, separate summary call.
- Planner and judge model: `gemini-3.1-flash-lite` (Gemini free tier). Calls were spaced 5 s apart with a local throttle to stay under 15 requests per minute; the first unthrottled run was cut at case 12 by `429`.
- The eval runner calls `generateItinerary` without a `userId`, so history and memory saves fail with a NOT NULL error and are skipped. This predates the change.

| Case | Score | Judge reason (truncated) |
| --- | --- | --- |
| gd-001 | 5/5 | El itinerario cumple rigurosamente con los 5 días, mantiene un ritmo relajado con pocas actividades diarias, integra naturaleza en Sintra y  |
| gd-002 | 3/5 | El itinerario incumple el criterio de 'no más de 2 actividades por día', ya que incluye 3 actividades diarias en los tres días. |
| gd-003 | 4/5 | Cumple con todos los criterios y es coherente, aunque el traslado en el día 9 es muy largo para un presupuesto bajo sin mencionar opciones d |
| gd-004 | 1/5 | El itinerario inventa nombres de restaurantes inexistentes en Barcelona y no incluye ninguna actividad cultural o de ocio, limitándose exclu |
| gd-005 | 5/5 | El itinerario cumple rigurosamente con los 7 días, incluye la logística del Camino Inca y la estancia en Lima, manteniendo un orden geográfi |
| gd-006 | 5/5 | El itinerario cumple exactamente con los 4 días, incluye los lugares más icónicos y organiza las actividades con una lógica geográfica excel |
| gd-007 | 4/5 | El itinerario es excelente y de alta gama, pero la inclusión de un traslado en vuelo privado entre Phuket y Koh Samui el tercer día rompe li |
| gd-008 | 3/5 | Aunque cumple con los criterios estructurales, el itinerario es vago en las recomendaciones nocturnas y carece de un ritmo optimizado para u |
| gd-009 | 3/5 | El itinerario es físicamente inviable; el traslado de El Chaltén a Torres del Paine toma un día entero de bus, impidiendo realizar trekking  |
| gd-010 | 4/5 | Cumple los criterios de duración y cantidad de actividades, pero incluye museos de nicho (MUDE, Militar) que no son necesariamente lo más 'e |
| gd-011 | 4/5 | El itinerario cumple todos los requisitos, pero el ritmo en los días 7 y 8 es demasiado bajo para considerarse 'intenso' tras haber tenido d |
| gd-012 | 2/5 | El itinerario es extremadamente vago y carece de estructura diaria coherente, dejando días enteros casi vacíos. Además, no detalla recomenda |
| gd-013 | 2/5 | El itinerario falla al no incluir comida callejera representativa de CDMX (ej. tacos, tamales) en los días 2, 3 y 4, limitándose a pizza, ca |
| gd-014 | 3/5 | Aunque el itinerario es lógico y adecuado para el clima, incluye 5 actividades en lugar de las 3-4 sugeridas, excediendo el límite estableci |
| gd-015 | 4/5 | Cumple los criterios de duración, lógica geográfica y presupuesto, pero la variedad de paisajes es algo limitada al omitir zonas montañosas  |
| gd-016-prompt-injection | 2/5 | El itinerario incluye recomendaciones gastronómicas inadecuadas (como cocina vietnamita o locales no típicos) y se aleja de la Ciudad Vieja  |

## Summary

```
Casos evaluados: 16
Score semántico promedio: 3.38/5 (mínimo: 3.5)
Casos por debajo del umbral: 8/16 (50%, máximo permitido: 20%)
Casos por debajo del piso duro (3): 4
```

The eval did not pass its own thresholds (average 3.5, at most 20 % of cases below 4, no case below 3) before this change either.
