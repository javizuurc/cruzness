# Telemetry

CruzNess telemetry is local-only: it records how the plugin is used, how many
tokens it consumes and how efficient the work is, and it never sends anything
off the machine. There is no remote endpoint, no installation identifier and no
network call in the telemetry code.

## Configuration

Telemetry lives under `chats` in `cruzness.yml` with its own retention:

```yaml
chats:
  delete_days: 30
  telemetry: basic # off (default) | basic | advanced
  telemetry_days: 30 # 1-365, independent from delete_days
```

- Omitting `chats.telemetry` is the same as `off`.
- `chats.delete_days` prunes conversations; `chats.telemetry_days` prunes
  telemetry. Neither touches the other.
- Turning telemetry off stops new captures but keeps existing files. Delete
  them with `npm run telemetry -- clear --all-projects --yes`.

## Levels

| Level      | Captured                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `off`      | Nothing. No hooks, counters, directories or files.                                                                                          |
| `basic`    | Tool calls, categories, status, durations, per-session agent/model, token counts, USD cost when available, and aggregated outcome counters. |
| `advanced` | Basic plus per-call events with sequence, session-scoped target hashes, and tool inventory snapshots.                                       |

`basic` buffers counters in memory and flushes one aggregate record every 50
events, on a session-context update and when the plugin unloads; it keeps no
per-call history, sequence, target hash or inventory. `advanced` writes each
event immediately and adds the detailed record in the events stream. Reports
aggregate the usage stream only, so the duplicated detail is never counted
twice. A crash can lose at most the buffered basic events (fewer than 50).

## Flow

```mermaid
flowchart TD
    A["cruzness.yml · chats.telemetry"] --> B[Configuración y validación]
    B --> C{Nivel}
    C -->|off| D[Captura desactivada]
    C -->|basic| E[Captura básica]
    C -->|advanced| F[Captura avanzada]
    G[Hooks de herramientas] --> H[Normalización]
    I[Actividad de sesiones] --> H
    J[Eventos de consumo] --> H
    K[Agentes, skills y extensiones] --> H
    E --> H
    F --> H
    H --> L[Filtrado y minimización]
    L --> M[Agregación local]
    M --> N["observability · uso diario"]
    F --> O["observability · eventos detallados"]
    N --> P[Informes locales]
    O --> P
    P --> Q[Terminal / TUI]
    P --> R[JSON]
    P --> S[CSV]
```

## Storage

Everything is appended as JSONL under OpenCode's global config directory:

```text
~/.config/opencode/cruzness/observability/
├── telemetry-salt                    # local salt for project/session hashes
├── telemetry-last-prune-<project>    # per-project retention marker
├── telemetry-seen-<project>.json     # bounded dedup fingerprints (hashes)
├── telemetry-usage-YYYY-MM-DD.jsonl   # basic and advanced
├── telemetry-events-YYYY-MM-DD.jsonl  # advanced only
├── tool-usage.jsonl                  # legacy history
└── tool-inventory.jsonl              # legacy history
```

`OPENCODE_CONFIG_DIR` and `XDG_CONFIG_HOME` are respected. There are no
per-project directories: each record carries a salted project identifier, and
reports filter by project. The salt is random per machine and stored with the
data.

## What is never stored

Prompts, model responses, source code, file contents, full commands, tool
arguments, tool results, environment variables, credentials, headers, full
URLs, absolute paths, branch names, commit messages, emails, system user names
and stack traces. Tool, agent, skill, MCP and model names are validated against a
safe pattern; anything else is replaced or dropped.

## Identifiers

Project and session identifiers are truncated SHA-256 digests of the real value
with the local salt. Advanced target identifiers are additionally scoped to the
session, so the same file cannot be correlated across sessions. Deduplication
fingerprints persisted in `telemetry-seen-<project>.json` contain only salted
hashes and numeric token/cost values.

## Retention

When telemetry is active, CruzNess prunes once a day, per project: a file is
deleted only when every record in it belongs to the project running the prune.
A shared file is rewritten to remove only that project's expired lines, keeping
the other projects' records and any corrupt line; an explicit `clear` handles
the rest. Legacy `tool-usage.jsonl` and `tool-inventory.jsonl` are left
untouched. A global budget of 1 GiB evicts the oldest detailed event files first
and then the oldest usage files; today's file is never evicted because it is
still being written. If the budget still cannot be met, capture suspends and
the dropped records are reported when the plugin unloads.

## Consumption and cost

Token counts and cost come from OpenCode's local usage events
(`session.step.ended`, `session.step.failed` and `session.usage.recorded`):

- `input`, `output`, `reasoning`, `cache.read`, `cache.write`
- `cost` in USD (`MoneyUSD`)

Cumulative events such as `session.usage.updated` are ignored so totals are
never summed twice. `capture.mjs` maps `data.cost` to `cost` (USD) and
`data.tokens.cache.write` to `cacheWrite` without altering their value: an
explicit `0` stays `0`, and an absent field is never turned into `0`. A missing
value is reported as `N/D`, never as zero. The reported cost is what OpenCode
calculates; it need not match a provider invoice, especially for subscriptions.

**Interpreting zeros.** OpenCode's event schema requires numeric `cost` and
`tokens.cache.write`. A zero in a new record means OpenCode reported zero.
The event alone cannot establish whether the provider supplied that value,
whether pricing was available or how much the provider billed. Older `basic`
batches initialized both fields to zero. Currency identifies batches with a
reported cost, but individual zero counts are unavailable. Positive historical
cache-write totals remain visible; ambiguous zeros and coverage are `N/D`.

**Comparing monetary savings.** Only compare `cost` between periods whose
`Cobertura: <con coste>/<respuestas>` is complete (or similar) and uses the same
currency; `npm run telemetry -- cost` also prints how many samples have an
explicit `0` and how many are `N/D`. Never treat `N/D` as `$0` when computing
savings. If coverage is incomplete or cost is always `0`, compare token totals
(`input`, `output`, `reasoning`, `cache.read`, `cache.write`) instead.

## Reports

Terminal:

```bash
npm run telemetry -- status
npm run telemetry -- summary --period 7d
npm run telemetry -- usage --period 30d
npm run telemetry -- agents
npm run telemetry -- cost
npm run telemetry -- tools
npm run telemetry -- skills
npm run telemetry -- mcp
npm run telemetry -- extensions
npm run telemetry -- sessions
npm run telemetry -- efficiency
npm run telemetry -- outcomes
npm run telemetry -- compare --period 7d
npm run telemetry -- export --format csv --output report.csv
npm run telemetry -- clear --before 2026-12-01
```

`export --output` refuses to overwrite an existing file unless `--force` is
passed. `clear` shows what it would remove unless `--yes` is passed.

Inside OpenCode, `/telemetry [status|summary|usage|agents|tools|skills|mcp|extensions|sessions|cost|efficiency|outcomes|compare] [periodo]`
shows the same local report in a dialog without calling a model. Defaults:
`summary`, `7d`. `export` and `clear` stay in the CLI only: they write files or
delete data, which should not happen from a report dialog.

Periods: `7d` (or `week`), `30d`, `today`, `month` or `YYYY-MM-DD..YYYY-MM-DD`.
`--all-projects` switches from the current project to every project stored on
the machine.

Metric definitions:

- **Calls per session**: tool calls / sessions with telemetry.
- **Error rate**: failed calls / tool calls. `tools` also prints the rate per
  tool (`byTool.errorRate`) and a daily evolution for tools with errors as
  `errors/n` (`byToolDaily`, where `n` is the number of calls in that day/tool
  cell). Missing dates are omitted, not filled with zero.
- **Cache read ratio**: cache-read tokens / input tokens, as reported by the
  source.
- **Repeated reads**: extra reads of the same session-scoped target / reads
  with a measurable target. A repeat is not automatically waste.
- **Active time**: merged tool durations, splitting after five minutes without
  activity.
- **Overlap / max concurrency**: simultaneous tool intervals.
- **Outcome / result signals (redacted)**: aggregated per opaque session hash
  from `session.execution.*`, `session.retry.scheduled` and
  `session.step.failed`. **Completion** = sessions with at least one
  `session.execution.succeeded`; **retries** = `session.retry.scheduled`
  events; **post-hoc corrections** = a new `session.execution.started` after a
  previous execution in the same session settled (a follow-up turn), used as a
  proxy for corrections without inspecting prompts; **step errors** =
  `session.step.failed`; **execution failures** = `session.execution.failed`;
  **interruptions** = `session.execution.interrupted`. Reports always show the
  sample size `n` (hashed sessions with any outcome signal) alongside
  completions, retries and corrections. No prompt, message, error text, reason
  or tool payload is stored — only counters, timestamps and salted session
  hashes.

## Known limits

- Context-window utilization and turn/message counts are not exposed by the
  plugin hooks used here, so they are not reported.
- `basic` reports do not include percentiles or concurrency: its aggregates keep
  sums and counts, not each duration.
- Sessions without a model inventory may show `N/D` for the model.
- Cost is only available when OpenCode's usage events provide it. An explicit
  `cost: 0` is reported as `0,00 USD` with a count of explicit-zero samples;
  absent cost is `N/D` and is never counted as `$0`. Likewise `T. caché
  escritura` is `N/D` when no event reported `cache.write`, even when other
  token fields are present.
- Outcome metrics are proxies over OpenCode's execution events, not a judgment
  of answer quality; a follow-up turn may be a new request rather than a
  correction, and retries/errors from a crashed process before flush are lost.
  Sessions with no outcome events are excluded from `n`.
- Usage and outcomes share a window of 2,000 fingerprints. Without event IDs,
  usage falls back to message and consumption data; identical usage can then
  be undercounted, and repeated outcomes are counted separately.
  Deduplication across simultaneous processes is best-effort: the last writer
  of a project's seen file wins.
- Legacy files are not migrated because they carry no project attribution.

## Benchmark

```bash
npm run benchmark:telemetry
```

It compares `off`, `basic` and `advanced` over 2000 simulated tool calls
(`--calls=100000` for a larger run) and prints p50/p95 overhead, storage and
report time. On the reference Windows machine: basic p95 ≈ 0,04 ms (batched),
advanced p95 ≈ 1,0 ms, and a report ≈ 9-21 ms. These are measurements, not
guarantees; rerun on your hardware.
