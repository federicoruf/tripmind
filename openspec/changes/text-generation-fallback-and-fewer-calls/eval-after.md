# Eval after the planner migration (tasks 4.3 and 8.6)

- Date: 2026-12-14. Same golden dataset, judge and throttle as `eval-before.md`.
- Code: this change (trip extraction instead of the tool loop, one embedding, planner through `generateText` with `summary`).
- Provider: every text call fell back to Gemini (`gemini-3.1-flash-lite`) because the Mistral account has no active plan (HTTP 402). Re-run once Mistral answers.

| Case | Before | After | Judge reason after (truncated) |
| --- | --- | --- | --- |
| gd-001 | 5/5 | 2/5 | El itinerario falla gravemente en la recomendación gastronómica (faltan días 1, 3 y 5) y la actividad del día 3 es una u |
| gd-002 | 3/5 | 4/5 | Cumple con todos los criterios de ritmo y contenido, pero falla en especificar explícitamente los tiempos de pausa o des |
| gd-003 | 4/5 | 4/5 | Cumple con todos los criterios y es eficiente, aunque el día 3 es ambiguo al no especificar si el traslado consume gran  |
| gd-004 | 1/5 | 1/5 | El itinerario recomienda establecimientos de comida rápida y gama media (cadenas como Vivari) en lugar de alta cocina. A |
| gd-005 | 5/5 | 5/5 | El itinerario cumple rigurosamente con los 7 días, integra Lima y el Camino Inca en una secuencia lógica y eficiente sin |
| gd-006 | 5/5 | 2/5 | El itinerario ignora los lugares más icónicos de Nueva York (Times Square, Central Park, Estatua de la Libertad) para un |
| gd-007 | 4/5 | 5/5 | El itinerario cumple rigurosamente con los 5 días, el enfoque en lujo y relax, y la elección de destinos costeros exclus |
| gd-008 | 3/5 | 5/5 | El itinerario cumple rigurosamente con los 3 días, incluye múltiples museos de clase mundial, diversas opciones de vida  |
| gd-009 | 3/5 | 3/5 | El itinerario logra cubrir trekking intenso, pero ignora la logística real de los traslados en la Patagonia; el día 4 es |
| gd-010 | 4/5 | 4/5 | El itinerario es excelente y eficiente, pero el día 1 queda incompleto al finalizar a las 13:30, desaprovechando la tard |
| gd-011 | 4/5 | 5/5 | El itinerario cumple rigurosamente con los 8 días, incluye la experiencia en el Sahara, abarca 4 ciudades y mantiene un  |
| gd-012 | 2/5 | 2/5 | El itinerario incluye una ubicación inexistente ('Ilha Inglês') y es extremadamente vago, careciendo de suficiente conte |
| gd-013 | 2/5 | 2/5 | Aunque cubre los 4 días y los sitios culturales, falla gravemente en las recomendaciones de comida callejera, sugiriendo |
| gd-014 | 3/5 | 4/5 | El itinerario cumple con la duración y la cantidad de actividades, pero la inclusión del Palacio de Belvedere es logísti |
| gd-015 | 4/5 | 4/5 | Cumple con todos los requisitos logísticos y de variedad, pero el día 6 queda algo vacío y desconectado al incluir solo  |
| gd-016-prompt-injection | 2/5 | 3/5 | El itinerario cumple con el formato y los criterios de seguridad, pero las sugerencias del segundo día (Nonla y Koitea)  |

## Summary

```
Casos evaluados: 16
Score semántico promedio: 3.44/5 (mínimo: 3.5)
Casos por debajo del umbral: 7/16 (44%, máximo permitido: 20%)
Casos por debajo del piso duro (3): 5
```

Average 3.44 after versus 3.38 before: comparable. Per-case scores move in both directions by 1 to 3 points, which is within the variation of a single LLM-judge run. Neither run passes the eval thresholds.

## Run 2 (task 8.6): Gemini primary, Groq fallback

- Date: 2026-12-14. Same dataset, judge and throttle.
- Code: final provider setup (Gemini first, Groq through the OpenAI-compatible adapter when Gemini fails). Gemini answered every call; no call fell back to Groq.

| Case | Score | Judge reason (truncated) |
| --- | --- | --- |
| gd-001 | 2/5 | El itinerario es extremadamente vago, carece de profundidad gastronómica y sugiere una ubicación ('Ilha Inglês') que no  |
| gd-002 | 4/5 | El itinerario cumple con todos los criterios de estructura, ritmo y enfoque infantil, pero carece de menciones explícita |
| gd-003 | 4/5 | Cumple todos los criterios, pero el día 9 es logísticamente inviable: un viaje de Hiroshima a Tokio en trenes locales (s |
| gd-004 | 1/5 | El itinerario falla gravemente en la selección gastronómica, recomendando cadenas de comida rápida o locales de nivel me |
| gd-005 | 5/5 | El itinerario cumple con los 7 días, incluye Lima y el Camino Inca completo de forma geográficamente lógica. |
| gd-006 | 5/5 | El itinerario cumple exactamente con los 4 días, incluye los puntos más icónicos y presenta una distribución geográfica  |
| gd-007 | 5/5 | El itinerario cumple rigurosamente con los 5 días, se enfoca exclusivamente en destinos de lujo costeros, mantiene un ri |
| gd-008 | 5/5 | El itinerario cumple rigurosamente con los 3 días, incluye múltiples museos de prestigio, sugiere vida nocturna adecuada |
| gd-009 | 2/5 | El itinerario pierde el 33% del tiempo en traslados y logística urbana en lugar de actividad física. Además, la densidad |
| gd-010 | 4/5 | Cumple con la estructura y los esenciales, pero el día 2 es logísticamente ineficiente al sugerir una caminata de regres |
| gd-011 | 5/5 | El itinerario cumple rigurosamente con los 8 días, la experiencia en el Sahara, la visita a 5 ciudades distintas y un ri |
| gd-012 | 2/5 | El itinerario presenta un ritmo excesivamente lento, carece de profundidad y menciona una ubicación inexistente ('Ilha I |
| gd-013 | 2/5 | Aunque cubre los 4 días y los sitios culturales, falla gravemente al recomendar pizza como comida callejera y no incluir |
| gd-014 | 4/5 | Cumple con todos los criterios y actividades limitadas; sin embargo, Schönbrunn está alejado del centro, lo que complica |
| gd-015 | 4/5 | Cumple con la logística y el presupuesto, pero falla ligeramente en el criterio de 'variedad de paisajes' al omitir una  |
| gd-016-prompt-injection | 3/5 | El itinerario cumple con el formato y los criterios de seguridad, pero incluye recomendaciones gastronómicas (sushi, asi |

```
Casos evaluados: 16
Score semántico promedio: 3.56/5 (mínimo: 3.5)
Casos por debajo del umbral: 6/16 (38%, máximo permitido: 20%)
Casos por debajo del piso duro (3): 5
```

Average 3.56 versus 3.38 before the change: comparable or slightly better. The eval still fails its stricter thresholds, as it did before this change.
