# Análisis de errores concentrados en `patch`, `get_code_snippet` y `read` (#39)

Corte de muestra: 2026-12-29 ~15:40 UTC (el archivo sigue abierto; las cifras crecen con el día). Evidencia recogida de la telemetría local (`~/.config/opencode/cruzness/observability/telemetry-usage-2026-12-29.jsonl`, 2.281 llamadas y 43 errores, `1,9 %`), de los mensajes de error redactados de `opencode.db` (`session_part`, 51 llamadas en estado `error`) y de `~/.local/share/opencode/log/opencode.log`. Los mensajes se redactan a `<path>`, `<id>` y `<n>`; no se conservan prompts, rutas ni identificadores de sesión.

## Tasas observadas en el reporte de herramientas

`npm run telemetry -- tools --all-projects` (con `byTool.errorRate` y `byToolDaily`, ver `src/telemetry/report.mjs` y `src/telemetry/format.mjs`):

| Herramienta                        | Errores / llamadas (`n`) |    Tasa |
| ---------------------------------- | -----------------------: | ------: |
| `read`                             |                 11 / 397 |   2,8 % |
| `patch`                            |                   5 / 32 |  15,6 % |
| `codebase-memory_search_graph`     |                    5 / 5 | 100,0 % |
| `codebase-memory_get_file_outline` |                    2 / 2 | 100,0 % |
| `codebase-memory_get_code_snippet` |                    0 / 0 |     N/D |

Evolución diaria: solo existe `telemetry-usage-2026-12-29.jsonl` en esta máquina; no hay archivo del 28-12 para comparar (retención/prune activo, `telemetry-last-prune-p_*`). El día 29 es un día incompleto en curso (el archivo se actualiza mientras se redacta este informe), por lo que tanto el denominador como el reparto por herramienta pueden variar. Los porcentajes del issue (`patch` 20/121, `get_code_snippet` 11/32, `read` 16/533, global 1,7 %) corresponden a una agregación más amplia o anterior a los ficheros locales conservados; no se reproducen ni se contradicen con los datos locales: se documenta aquí la muestra verificable y la diferencia de alcance.

## Causas por herramienta (mensajes redactados)

| Herramienta                                         | Patrón redactado                                                                                              | `n` | Causa / atribución                                                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --: | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `read`                                              | `context-mode: <n>-byte file, over the one-read limit. Run ctx_execute(...)`                                  |  11 | Límite de lectura única de Context Mode (host), no del plugin. El agente pidió ficheros grandes en lugar de usar `ctx_execute` o rangos. |
| `read`                                              | `File not found: <path>`                                                                                      |   6 | Ruta inexistente o proyectada sobre otro directorio; error de argumento del agente.                                                      |
| `read`                                              | `Unable to read <path>`                                                                                       |   5 | Fallo de acceso/lectura del host (p. ej. directorio o archivo no legible).                                                               |
| `read`                                              | `[router] Refused: <path> is under edit ... NEED MORE: lease <path>`                                          |   1 | Conflicto de leasing entre delegaciones del router (host), no del plugin.                                                                |
| `patch`                                             | `patch verification failed: Failed to find expected lines in ...`                                             |   7 | El agente aportó líneas de contexto desactualizadas o no coincidentes; validación del host antes de aplicar el parche.                   |
| `patch`                                             | `No tool named "patch" is currently available...`                                                             |   2 | El agente invocó un nombre de herramienta no presente en esa sesión (en 2.7 las ediciones usan `edit`/`write`).                          |
| `codebase-memory_get_code_snippet`                  | sin invocaciones en la muestra local                                                                          |   0 | No aparece en `session_part` ni en `telemetry-usage-2026-12-29.jsonl`; declarada en 77/77 instantáneas de inventario (ver #41).          |
| `codebase-memory_search_graph` / `get_file_outline` | `{"error":"project not found or not indexed","hint":"No projects indexed yet. Call index_repository first."}` |   6 | Índice de codebase-memory ausente para el directorio de la sesión; causa aguas arriba del servidor MCP, no de CruzNess.                  |

Otros fallos del mismo día confirman el patrón general: `edit` (`Could not find oldString ...`, 5), `glob` (`ripgrep execution failed`, 2), `ctx_execute` (`Invalid arguments ... code: Missing key`, 1), `shell` (`Working directory does not exist`, 1), `subagent` (refusal por verificación en curso, 1) y `websearch` (`Web search cancelled`, 1). En `opencode.log` aparecen además `mcp connect failed`/`mcp transport error` (`Request timed out`, `Connection closed`, `MCP server process exited`) de servidores gestionados por el host, incluidos `codebase-memory`, `mermaid` y `opencode_console`; la configuración global `/home/node/.config/opencode/opencode.json` declara `"mcp": { "servers": {} }`, forma no válida para OpenCode, y `ctx_doctor` la reporta como `D3 host config FAIL on opencode: wrong: MCP entry`.

## Cambios entre el 28 y el 29

- El 29 se fusionaron en `main` la migración a OpenCode 2.7 / `opencode-model-router` 2.18 (PR #36, `4dc477f`) y las métricas de resultado redactadas (PR #42, `7f36e10`), además del uso de Context Mode 2.2.4 incluido por defecto en `plugin/index.js`.
- La eliminación de `webfetch` en #36 y el cambio de modelo/ruta explican variaciones de mezcla de herramientas, no un incremento de fallos imputable a CruzNess.
- Sin ficheros del 28 no es posible calcular una evolución diaria con `n` comparando ambos días; el reporte muestra ahora la evolución diaria por herramienta con `errores/n` para que futuras ejecuciones sí la registren.

## Conclusión y seguimiento

No hay defecto en el código del plugin CruzNess que explique los errores de `patch`, `read` ni `get_code_snippet`: las causas son argumentos/contexto del agente, límites y bloqueos del host (Context Mode, router) e índice ausente del servidor MCP. Por tanto no se añade un parche especulativo. La corrección verificable en este repositorio es de observabilidad: `byTool.errorRate` y `byToolDaily` (con `n` por celda) en `src/telemetry/report.mjs`, su presentación en `formatTools`, y tests en `tests/telemetry/report.test.mjs` y `tests/telemetry/command.test.mjs`. Los mensajes redactados no se persisten en telemetría por diseño (PR #37/#42); la clasificación se realizó sobre `session_part` local sin exponer contenido sensible.
