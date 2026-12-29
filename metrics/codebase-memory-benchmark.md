# Benchmark controlado de codebase-memory antes/después (#40)

Ejecutado el 2026-12-29 con `npm run benchmark:codebase-memory -- --work <dir> --out metrics/codebase-memory-benchmark.json`. Datos crudos: `metrics/codebase-memory-benchmark.json` (18 intentos: 3 tareas × 3 repeticiones × 2 brazos).

## Método

- **Modelo fijo:** `opencode-go/deepseek-v4.1-flash`, `opencode run --standalone --auto --format json`.
- **Brazos:** `before` = sin `skills/efficient-exploration/SKILL.md`; `after` = con esa skill (política blanda que recomienda `search_graph`, `get_file_outline`, `get_code_snippet` y `trace_path` cuando estén disponibles). Ninguna otra diferencia.
- **Orden:** alternado por tarea y repetición (`before/after` o `after/before`) para balancear efectos de tiempo. `activationRetries = 0` en los 18 intentos: todos activaron el plugin y emitieron telemetría.
- **Aislamiento:** directorio de trabajo temporal con copia de `src`, `plugin`, `skills`, `extensions` y `cruzness.yml` (`telemetry: advanced`), y un `OPENCODE_CONFIG_DIR` propio por intento. El índice de codebase-memory para ese directorio se creó antes de las ejecuciones (`368`→`684` nodos tras incluir `extensions`, modo `fast`, estado `indexed`).
- **Criterio de éxito por tarea (rúbrica estricta, todos los ítems requeridos en la respuesta final):**
  - `storage-writer-reader`: `appendObservability`, `src/telemetry/storage.mjs`, `loadTelemetry`, `src/telemetry/report.mjs`.
  - `tool-usage-pipeline`: `recordToolUsage`, `summarize`, `formatTools`.
  - `config-and-status`: `observabilityDirectory`, `normalizeStatus`, `src/telemetry/storage.mjs`.
- **Métricas:** llamadas totales, lecturas amplias (`read` + `grep` + `glob`), llamadas a `codebase-memory_*`, tasa de error de herramientas, tokens `input` de la sesión raíz y duración. La varianza es la muestral (`n-1`). No se estiman tokens de árbol ni coste en USD.

## Resultados (n = 9 por brazo)

| Brazo    | Éxito | Llamadas (media ± var) | Lecturas amplias (media ± var) | `codebase-memory_*` | Tasa de error | Tokens input (media ± var) |    Duración ms (media ± var) |
| -------- | ----: | ---------------------: | -----------------------------: | ------------------: | ------------: | -------------------------: | ---------------------------: |
| `before` |   9/9 |         18,89 ± 259,11 |                   4,56 ± 27,53 |                   0 |             0 | 27.015,78 ± 169.769.720,19 |   56.016,67 ± 873.986.261,50 |
| `after`  |   9/9 |         20,44 ± 215,03 |                   6,44 ± 25,53 |                   0 |             0 | 20.647,67 ± 221.771.290,50 | 63.557,89 ± 1.312.352.165,11 |

Por tarea (`n = 3` por brazo y tarea, éxito 3/3 en todas):

| Tarea                   | Llamadas before → after | Lecturas amplias before → after | `codebase-memory_*` |
| ----------------------- | ----------------------: | ------------------------------: | ------------------: |
| `storage-writer-reader` |            10,67 → 8,00 |                     5,00 → 4,00 |               0 → 0 |
| `tool-usage-pipeline`   |           16,67 → 15,33 |                     2,67 → 3,33 |               0 → 0 |
| `config-and-status`     |           29,33 → 38,00 |                    6,00 → 12,00 |               0 → 0 |

## Interpretación

- **Sin regresión de resultado:** 9/9 en ambos brazos con la misma rúbrica estricta; la muestra no permite afirmar mejoras de calidad.
- **No se confirma reducción de lecturas amplias:** la media sube de 4,56 a 6,44 y la varianza es alta en ambos brazos (`27,53` y `25,53`); la diferencia está dentro del ruido de `n=9`. **No se afirma ahorro de tokens:** los tokens de sesión raíz bajan en media (27.016 → 20.648) pero con varianzas del orden de 10⁸ y sin medición de tokens de árbol.
- **Hallazgo central para la decisión #2:** `codebase-memory_*` registró **0 llamadas en 18/18 ejecuciones**, incluidas las 9 del brazo `after` con la skill activa y con un índice `indexed` para el mismo directorio. La causa del uso cero no es la ausencia de índice: sigue siendo alcance/descubrimiento efectivo de las herramientas MCP en la sesión aislada (en la telemetría local del 29-12, `search_graph` falló con `project not found or not indexed` en 5/5 llamadas y `opencode.log` registra `mcp transport error` intermitente de `codebase-memory`). La skill por sí sola no basta para activar el uso.
- **Límites:** modelo único, tareas sintéticas de lectura sobre una copia del repositorio, `n=3` por tarea/brazo y alta varianza de duración (21–131 s). Los resultados no extrapolan a tareas de edición ni a otros modelos.

## Decisión (#2 en `metrics/tool-call-volume-decisions.md`)

**AJUSTAR (mantener TRIAL, sin reforzar la política ni declarar ADOPT).** Conservar `skills/efficient-exploration/SKILL.md` como preferencia blanda (no hay evidencia de daño ni de mejora medible) y no añadir obligaciones ni cambiar descripciones. Prerrequisito para un nuevo benchmark: estabilizar el alcance del MCP `codebase-memory` (índice por directorio y conexión) y verificar en el inventario de la sesión que `search_graph`/`get_code_snippet` están realmente invocables antes de atribuir el uso cero a la política del agente.
