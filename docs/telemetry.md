# Telemetry

CruzNess telemetry is local-only: it records how the plugin is used, how many
tokens it consumes and how efficient the work is, and it never sends anything
off the machine. There is no remote endpoint, no installation identifier and no
network call in the telemetry code.

## Configuration

Telemetry lives under `chats` in `cruzness.yml`, next to chat preferences but
with its own retention:

```yaml
chats:
  notifications: true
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

| Level      | Captured                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| `off`      | Nothing. No hooks, counters, directories or files.                                                            |
| `basic`    | Tool calls, categories, status, durations, per-session agent/model, token counts and USD cost when available. |
| `advanced` | Basic plus per-call events with sequence, session-scoped target hashes, and tool inventory snapshots.         |

`basic` and `advanced` both write one record per event. `basic` keeps a minimal
delta (tool, category, status, duration, session/agent/model) with no sequence,
target hash or inventory; `advanced` adds that detail in the events stream.
Reports aggregate the usage stream only, so the duplicated detail is never
counted twice. Aggregating in memory before writing would lose data on a crash
and need read-modify-write coordination in a directory shared by every project,
so the append-only delta is deliberate.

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
├── telemetry-last-prune              # retention marker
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
session, so the same file cannot be correlated across sessions.

## Retention

When telemetry is active, CruzNess prunes once a day, per project: a shared day
file is deleted only when every record in it belongs to the project running the
prune. Mixed or unattributable files are left for an explicit `clear`, so one
project's retention can never delete another project's data. Legacy
`tool-usage.jsonl` and `tool-inventory.jsonl` are left untouched. A global
budget of 1 GiB evicts the oldest detailed event files first and then the oldest
usage files; today's file is never evicted because it is still being written.

## Consumption and cost

Token counts and cost come from OpenCode's local usage events
(`session.step.ended`, `session.step.failed` and `session.usage.recorded`):

- `input`, `output`, `reasoning`, `cache.read`, `cache.write`
- `cost` in USD (`MoneyUSD`)

Cumulative events such as `session.usage.updated` are ignored so totals are
never summed twice. A missing value is reported as `N/D`, never as zero. The
reported cost is what OpenCode calculates; it need not match a provider invoice,
especially for subscriptions.

## Reports

Terminal:

```bash
npm run telemetry -- status
npm run telemetry -- summary --period 7d
npm run telemetry -- usage --period 30d
npm run telemetry -- agents
npm run telemetry -- cost
npm run telemetry -- tools
npm run telemetry -- efficiency
npm run telemetry -- compare --period 7d
npm run telemetry -- export --format csv --output report.csv
npm run telemetry -- clear --before 2026-12-01
```

Inside OpenCode, `/telemetry [status|summary|usage|agents|tools|cost|efficiency|compare] [periodo]`
shows the same local report in a dialog without calling a model. Defaults:
`summary`, `7d`. `export` and `clear` stay in the CLI only: they write files or
delete data, which should not happen from a report dialog.

Periods: `7d` (or `week`), `30d`, `today`, `month` or `YYYY-MM-DD..YYYY-MM-DD`.
`--all-projects` switches from the current project to every project stored on
the machine.

Metric definitions:

- **Calls per session**: tool calls / sessions with telemetry.
- **Error rate**: failed calls / tool calls.
- **Cache read ratio**: cache-read tokens / input tokens, as reported by the
  source.
- **Repeated reads**: extra reads of the same session-scoped target / reads
  with a measurable target. A repeat is not automatically waste.
- **Active time**: merged tool durations, splitting after five minutes without
  activity.
- **Overlap / max concurrency**: simultaneous tool intervals.

## Known limits

- Context-window utilization and turn/message counts are not exposed by the
  plugin hooks used here, so they are not reported.
- Sessions without a model inventory may show `N/D` for the model.
- Cost is only available when OpenCode's usage events provide it.
- Legacy files are not migrated because they carry no project attribution.

## Benchmark

```bash
npm run benchmark:telemetry
```

It compares `off`, `basic` and `advanced` over 2000 simulated tool calls
(`--calls=100000` for a larger run) and prints p50/p95 overhead, storage and
report time. On the reference Windows machine: basic p95 ≈ 0.4-0.6 ms,
advanced p95 ≈ 0.9-1.1 ms, and a 2000-record report ≈ 13-21 ms. These are
measurements, not guarantees; rerun on your hardware.
