# CruzNess

CruzNess is an **OpenCode plugin** that provides shared agents, skills, and MCPs. Install it globally or per project; each project keeps its own preferences in `cruzness.yml`.

> Status: early stage. Scope: [PRD](PRD.md).

## Why CruzNess?

Start from the same setup across repositories instead of configuring each one from scratch. Keep project-specific preferences in `cruzness.yml` and leave optional features, such as the frontend package, off when you do not need them. Details: [PRD 1.1](PRD.md#11-problem-statement).

## What you get

- One npm plugin install, global or per project.
- Context Mode and Ponytail are included and loaded by default.
- MCP servers configured and distributed by the CruzNess plugin.
- Base skills (`find-skills`, `security-review`, `skill-*`, doc design, work-unit commits) registered by the plugin, so the baseline reads them without copying files.
- Native OpenCode notifications for completed sessions.
- Optional frontend package (one agent for UI, SEO and analytics, MCPs and skills), off unless enabled.
- Optional security package (appsec + pentest agents, MCPs, skills), off unless enabled.
- Optional deploy package (CI + release agents, GitHub Actions reads, Dokploy, skills), off unless enabled.
- Optional [model router](#model-router-optional) with per-tier models and a separate task classifier.
- Shared [contract](ARCHITECTURE.md#04-extension-packages) for optional extension packages.
- `cruzness.yml` for project-level CruzNess preferences.

Acceptance criteria: [PRD FR-001..FR-004](PRD.md#21-functional-requirements).

## Install as an OpenCode plugin

Requirements:

- `opencode` installed and working
- `node` 26+ and `npm`

Publish a package version by creating and publishing a GitHub Release with a
`vX.Y.Z` tag. The `publish-npm.yml` workflow derives the npm version from that
tag, runs lint and tests, then stages or publishes the package from GitHub
Actions.

For the first release, add an npm stage-only granular access token as the
repository Actions secret `NPM_TOKEN`. GitHub Actions stages the package;
review and approve that first staged version on npm with 2FA. Once the package
exists, configure npm Trusted Publishing for `javizuurc/cruzness` with workflow
file `publish-npm.yml` and allow `npm publish`. Remove `NPM_TOKEN`; later GitHub
Releases publish directly through GitHub OIDC and include provenance. See npm's
[Trusted Publishers guide](https://docs.npmjs.com/trusted-publishers/) and
[staged publishing guide](https://docs.npmjs.com/staged-publishing/).

Install the published package globally:

```sh
opencode plugin add @javizuurc/cruzness@latest
```

To load it only in one project, add it to that project's `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["@javizuurc/cruzness@latest"]
}
```

Create `cruzness.yml` in each project root, using the bundled `cruzness.yml.example` as a starting point. The plugin reads only `cruzness.yml`; project settings remain separate from the globally installed plugin.

Context Mode and Ponytail are bundled and load with CruzNess. If your project or
global OpenCode configuration lists either plugin separately, remove that entry;
CruzNess refuses to load while a standalone copy is configured.

For local development, run `npm install` in this repository and add `"./"` to
the `plugins` list of its local `opencode.json`. This checkout ignores
`opencode.json` and `opencode.jsonc` so machine-specific paths stay local.

When migrating a project that copied the old baseline, remove the local
`.opencode/plugins/cruzness.js`, `cruzness-frontend.js`, `cruzness-security.js`,
and `cruzness-notifications/` adapters before enabling the package.
Context Mode and Ponytail are loaded from CruzNess's dependencies rather than
local adapters.

## Success metrics

Run `npm test` for the offline CruzNess suite, or `npm run test:unit`, `npm run test:integration` and `npm run test:smoke` for one layer. `npm run benchmark:harness` measures the static harness without a model. The live benchmark compares task success, token usage, steps, and execution time under OpenCode vanilla and CruzNess. Use it to spot regressions and understand trade-offs, not as a promise of token, time, or billing savings. See the [benchmark guide](metrics/benchmark.md) for task prompts, scoring, isolation checks, and observed results.

From a scratch directory, import each sanitized export into a shared run file and compare the paired setups:

```sh
opencode session export <session-id> --sanitize > session.json
node <cruzness-path>/scripts/metrics/metrics-import.mjs session.json runs.json --task fix-bug --prompt-hash sha256:replace-with-same-prompt-hash --setup cruzness --success true
node <cruzness-path>/scripts/metrics/metrics.mjs runs.json --setups vanilla,cruzness
```

Omit `--setups` for the original vanilla/GentleAI/CruzNess report. To include optional setup times, pass `setup-times.json` before `--setups`. For setup time, start from a clean project clone, copy the baseline and verify it loads before stopping. Keep state/result files outside the project and use a new state file per clone:

```sh
node <cruzness-path>/scripts/metrics/setup-timer.mjs start <state.json> cruzness
# copy the baseline and verify it loads
node <cruzness-path>/scripts/metrics/setup-timer.mjs stop <state.json> setup-times.json
```

The timer records which setup was measured and requires the same project root and commit when stopped.

Structure and data flow: [ARCHITECTURE](ARCHITECTURE.md).

### Startup time (OpenCode 2.7)

OpenCode 2.7 aborts `opencode debug agents --standalone` and `opencode models --standalone` if no plugin is active after 5 s (`PluginsNotLoadedError` / `No plugins were active`). `node --test tests/plugin-activation.test.mjs` measures the time from `msg="loading plugin"` in the server log to `state: active` for `cruzness` in `/api/plugin`, calibrating against a no-op plugin to separate host cost from Cruzness overhead. In this environment: host baseline ~3.4 s, Cruzness ~4.5 s (overhead ~1.0 s); `setup()` itself takes ~0.4 s with default settings and ~1.7 s with `router.enabled: true`.

Cruzness avoids eager `@opencode/plugin`, `context-mode`, and YAML/config imports at module evaluation (~2.8 s saved on cold start), parallelizes independent registrations, and overlaps router startup with skills and hooks; `opencode-model-router/server.ts` is imported only when `router.enabled: true`.

The remaining budget is largely host-side: database migrations, file watchers, and location services run before `setup()` and can consume 4–5 s on their own, in which case even a no-op plugin exceeds the 5 s limit. Upstream fix: start the 5 s countdown after plugin activation begins, or make it configurable.

## Configuration

`cruzness.yml` holds project-level CruzNess preferences. It is ignored by Git; start by copying `cruzness.yml.example`. Use JSON-compatible YAML up to 1 MiB.

```yaml
chats:
  delete_days: 30
  # telemetry: basic      # off (default) | basic | advanced
  # telemetry_days: 30
```

OpenCode 2.7 provides session-completion notifications. Configure them in OpenCode; CruzNess no longer emits duplicate alerts. Existing `chats.notifications` values are accepted for compatibility but ignored.

`chats.delete_days` keeps chat hygiene: the maintenance job deletes sessions of the current project older than that many days on startup and its periodic schedule, always preserving pinned sessions. It is retention, not a full wipe, and it never touches the context-mode store. Omit it or set it to `null` to disable pruning.

`chats.telemetry` enables local telemetry: `off` by default, `basic` for aggregated usage, or `advanced` for per-call detail, session-scoped target hashes, and inventory snapshots. `chats.telemetry_days` (1–365, default 30) is its retention and is independent from `chats.delete_days`: pruning chats never deletes telemetry, and pruning telemetry never deletes chats. Project and session identifiers are salted hashes; the salt stays in the same local directory. When OpenCode emits its local usage events, Cruzness also records per-step token counts and USD cost; reports show `N/D`, never zero, when a source is unavailable. Inspect it with `npm run telemetry -- summary --period 7d` (also `status`, `tools`, `agents`, `efficiency`, `compare`, `export`, `clear`) or, inside OpenCode, `/telemetry [status|summary|usage|agents|tools|skills|mcp|extensions|sessions|cost|efficiency|compare] [period]`. `export` and `clear` remain CLI-only because they write or delete files. Full reference: [docs/telemetry.md](docs/telemetry.md).

With telemetry enabled, Cruzness records tool usage and, at the context hook, the tool names visible at that point, with session, agent, model, and timestamp metadata. Records append to daily `telemetry-usage-*.jsonl` files (and `telemetry-events-*.jsonl` in `advanced`) under `cruzness/observability/` in OpenCode's global config directory (`~/.config/opencode`, or the directory set by `OPENCODE_CONFIG_DIR`/`XDG_CONFIG_HOME`), so no project repository tracks them. They contain no prompts, schemas, arguments, command text, file paths, or tool results. The hook snapshot is the registered tool catalog at CruzNess's place in hook order, before OpenCode applies permission rules and other later transforms; it can include tools the model never received. Legacy `tool-usage.jsonl` and `tool-inventory.jsonl` files are kept as history and are still read by `npm run report:tool-usage`.

### Maintenance

`maintenance` runs chat pruning, heartbeat reporting, and closed-task Git cleanup on startup and every `interval_minutes` (default 60). Task checks stay idle until `tasks_file` is configured; start with `dry_run: true` to report planned actions without modifying tasks, chats, or Git resources, then disable dry-run once the rules are validated. Heartbeat reporting flags tasks past `heartbeat_timeout_minutes` (measuring from `lastHeartbeat`, or `startedAt` when absent) but never terminates them. Closed-task Git cleanup respects `closed_retention_days`, rechecks status and ownership immediately before cleanup, and requires a clean worktree and a branch fully merged into its base; protected or checked-out branches are never removed. It uses no force operations and never modifies remote branches.

Set `tasks_file` to a JSON task inventory (an array or `{ "tasks": [...] }`) whose entries contain `id`, `status`, `startedAt`, `lastHeartbeat`, `closedAt`, `worktrees`, and `branches`. `cruzness-tasks` (or `npm run tasks --`) is the built-in producer: `start <id>` creates `.cruzness/worktrees/<id>` and branch `task/<id>` from `maintenance.default_base` (overridable with `--base`) and writes the task entry; `heartbeat <id>` refreshes `lastHeartbeat`; `close <id>` sets `status` and `closedAt` so the cleanup check can reclaim the worktree and merged branch after `closed_retention_days`. Use `--directory <path>` to target another checkout. Ignore `.cruzness/worktrees/` and the inventory file in Git. Each run reports flagged tasks, removed or proposed resources, skips, and errors.

Concurrent `cruzness-tasks` commands take turns updating the same inventory. Each waits up to 10 seconds for the `<tasks_file>.lock` directory to disappear. If a process crashes and leaves the directory behind, verify that no writer is running before removing the empty directory with `rmdir`.

To load the Desktop integration, install the plugin globally. The preference still comes from each project's `cruzness.yml`.

The plugin also registers CruzNess's MCP servers, so projects only need to load the plugin; server definitions stay with the harness.
The GitHub MCP reads `GITHUB_PERSONAL_ACCESS_TOKEN` from the OpenCode process environment. It stays disabled when that variable is unset. CruzNess does not read tokens from project files.

### Codebase Memory integration

CruzNess registers `codebase-memory-mcp` at a pinned version (`codebaseMemoryVersion` in `src/codebase-memory.mjs`, currently `0.13.0`) so installs are reproducible without a global CBM install. Update policy: bump that constant only after checking the upstream changelog and running the test suite; never switch back to an unpinned `npx -y codebase-memory-mcp`. CruzNess never writes the user's global CBM configuration.

For each session, `src/codebase-memory.mjs` resolves the real project root from the session directory using Git toplevel (subdirectories of monorepos and linked worktrees each resolve to their own checkout) with a local-project fallback for non-Git trees. It refuses broad roots (`/`, `$HOME`, parent directories such as `/home`) and injects a deterministic, root-derived CBM project name so worktrees never share or confuse graphs.

The plugin drives the lifecycle itself through the host tool catalog on the first context hook of each session: `list_projects` → match by canonical `root_path` → reuse a fresh index or run `index_repository` with the resolved `repo_path`, `name`, `index_worktree: true`, `async: true`, `mode: "full"` and poll with `status: true` → inject the ready project name so agents use the graph directly. Indexing is serialized per checkout root, so concurrent sessions on the same worktree never start duplicate jobs, while distinct worktrees keep separate projects. On a connection or indexing failure CruzNess stops trying for that session, injects a `grep`/`glob`/`read` fallback instruction and blocks retry loops. The agent is instructed not to call `index_repository` or `check_index_coverage`; `check_index_coverage` still detects gaps on demand and the exploration policy says when to read the source.

Tool hooks keep aggregated counters only (tool usage, index starts/successes/reuses/failures, connection errors, coverage gaps), with no paths or code; error counts are reported once on plugin cleanup. MCP registration never overwrites a server entry the user already configured.

All 13 read-only CBM graph queries are available to read-only agents; the 4 mutating tools (`index_repository`, `delete_project`, `ingest_traces`, `manage_adr`) stay denied by default and require explicit user authorization. `skills/efficient-exploration/SKILL.md` maps exploration intent to the right tool and defines when to trust the graph versus the source.

### Model router (optional)

CruzNess includes the [opencode-model-router](https://github.com/marco-jardim/opencode-model-router)
V2 server and terminal status. Remove any separate router installation first.
Set `router.enabled: true` in `cruzness.yml` and run `/reload`. Your selected
chat model orchestrates work across `fast`, `medium` and `heavy` subagents.
Use `/direct Review the migration` to skip tier routing for one message, including
tool continuations. Only `explore` may be delegated during that turn. With the
router enabled, normal exploration uses `fast` instead. `/bypass on` lasts until
you turn it off with `/bypass off`.

With Model Router 2.18 on OpenCode 2, subagents are limited to one delegation
level by default; the router now enforces this limit instead of only warning.

The router replaces the bundled `efficient-exploration` skill. `fast` skips
Ponytail and can use native reads, Context7 when available, `ctx_search` and
four Codebase Memory queries (search, outline, snippet and call paths).

#### Choose models and a classifier

`router.models` names the models the router uses. Omit any you want to inherit.

```yaml
router:
  enabled: true
  models:
    classifier: opencode-go/jev-1.14
    fast: openai/gpt-6-luna-fast
    medium: openai/gpt-6.1-sol-fast
    heavy: openai/gpt-6-astra-fast
  overrides:
    routing:
      engine: enforce
```

- `fast`, `medium` and `heavy` are the chat models that explore, implement and
  analyse. Define all three, or keep `overrides.activePreset` to change only
  some tiers of that preset. `/tiers` shows the effective ones. Your own chat
  model still orchestrates.
- When delegating, the orchestrator is prompted to prefer enabled specialists
  whose descriptions match the task. CruzNess uses the router's local rules on
  each delegation, including follow-ups: `fast` for simple read-only lookups,
  `medium` for implementation or uncertain requests, and `heavy` for high-risk,
  repository-wide or complex analysis. Fast lookups use a restricted tool set.
  Remove old extension entries from `router.overrides.subagentTiers`; CruzNess
  ignores them for enabled specialists. Other subagent mappings still apply.
- `classifier` identifies the kind of task when local rules are uncertain. It
  does not execute the task. To switch, use a model ID from `/router models`,
  such as `opencode-go/gpt-6-luna-decision`, and apply the classifier again.
- `overrides.activeMode` is optional (default `normal`, balanced).
  `/budget budget` favours cheaper tiers, `/budget quality` stronger ones and
  `/budget deep` extended analysis.

#### When does the classifier run?

Only in a turn where all of these are true:

1. `routing.engine` is not `static`, so the cost engine is active.
2. The task text is not decided confidently by the router's local rules
   (confidence below `routing.minClassConfidence`, 0.7 by default).
3. The task does not name a credential and nothing sensitive had to be redacted.
4. A classifier backend is configured. Otherwise only local rules run.

So simple lookups and clearly complex tasks never reach it. A timeout or an
invalid answer falls back to the rules result. The `host` backend sends chat
models through text generation and `decision` models (Jev, Luna Decision)
through OpenCode's decision API.

**Apply the classifier** with `npm run setup:router -- --trust-project` in a CruzNess checkout.
For an installed package, run this from the directory containing `cruzness.yml`:

```sh
npx --package=@javizuurc/cruzness cruzness-setup-router --trust-project
```

Then run `/reload`. The router requires a machine-wide choice of where task
excerpts can be sent. Opening a project never applies that choice. Without
global classifier settings, or on timeout or invalid output, it uses local rules.

#### What `routing.engine` changes

These are [upstream cost engine modes](https://github.com/marco-jardim/opencode-model-router/blob/master/docs/ROUTING_ENGINE.md).
For example, suppose the orchestrator picks `medium` but the engine prefers `fast`:

| Engine                      | What happens                                                                            |
| --------------------------- | --------------------------------------------------------------------------------------- |
| `static` (upstream default) | The orchestrator uses the usual tier rules. No cost comparison runs.                    |
| `shadow`                    | `medium` runs. The engine records its preference for `fast` in `/router stats`.         |
| `advise`                    | The orchestrator sees the recommendation for `fast` and decides.                        |
| `enforce`                   | The engine can switch to `fast` if expected savings, evidence and permissions allow it. |

#### Advanced settings

Set only the values you need under `router.overrides`. For example:

```yaml
router:
  enabled: true
  models: { classifier: opencode-go/jev-1.14 }
  overrides:
    activePreset: openai
    activeMode: budget
    presets:
      openai:
        fast: { costRatio: 1, steps: 30 }
    tierCaps: { fast: 8, medium: 5, heavy: 3 }
    enforcement: { mode: advisory }
    routing:
      engine: enforce
      classifier: { timeoutMs: 1500, samples: 1, maxStateChars: 2000 }
  tui: { runningRow: true, maxRows: 4 }
```

`enforcement.mode` controls verification and guards, independently of the cost
engine. `router.tui` controls terminal status. See the
[router reference](https://github.com/marco-jardim/opencode-model-router/blob/master/docs/CONFIG_REFERENCE.md)
for all fields. Objects merge recursively; lists and scalars replace inherited
values. Precedence, lowest first:

1. Bundled `tiers.json`.
2. `~/.config/opencode/opencode-model-router.overrides.jsonc` (explicit setup).
3. `.opencode/opencode-model-router.overrides.jsonc` (on plugin load).
4. Saved `/preset`, `/budget` and `/router enforce` selections.

CruzNess separates the two files automatically. Setup replaces the generated
global layer (classifier, custom agents, trusted work roots and commands,
outcome path and other global-only settings). Review those settings before
passing `--trust-project`: they apply to every project. Use
`npm run setup:router -- --clear` to remove that generated file.
Clearing `overrides` or disabling the router removes only the generated project
file. CruzNess preserves manually created or edited files. A manual project file
takes the place of the layer CruzNess would otherwise generate from `cruzness.yml`.

### Development methodology (optional)

Select SDD with GitHub Spec Kit in `cruzness.yml`:

```yaml
development:
  method: sdd
  tool: spec-kit
```

If `development` is omitted, no methodology is selected. To initialize Spec
Kit's OpenCode integration explicitly, run
`npx --yes --package=@javizuurc/cruzness cruzness-setup-development` from the
project root. This uses `uvx` and may add `.specify/` and `.opencode/commands/`
files; review the resulting diff. For a non-empty repository, opt in to Spec
Kit's overwrite behavior only after committing or stashing your work:
`npx --yes --package=@javizuurc/cruzness cruzness-setup-development --force`.
CruzNess never runs the setup automatically.

### Frontend package (optional)

`extensions.frontend.enabled: true` enables one frontend agent for UI, SEO and
analytics work, its 15 skills from `skills-lock.json` through the OpenCode plugin
SDK, and starts the bundled Blood Browser, imagetooling and Storybook MCPs.
Playwright controls Blood Browser over authenticated CDP without installing Chromium.
The direct Blood Browser MCP has its own tabs. Chrome DevTools is opt-in.
Windows users should use a Unix environment such as
WSL. CruzNess starts Blood Browser on demand, checks its authenticated loopback
endpoint, restarts it after a crash and stops it when the MCP connection closes.
See [browser settings](extensions/frontend/README.md#blood-browser) for backend,
version and port overrides. The package is off by default. Reload OpenCode after changing the flag.
Configure additional
frontend MCPs under `extensions.frontend.tools`:

```yaml
extensions:
  frontend:
    enabled: true
    tools:
      frontend:
        - name: my-seo
          type: remote
          url: https://example.test/mcp
        - name: my-analytics
          type: remote
          url: https://example.test/mcp
```

To replace the bundled `imagetooling` server for one project, set
`extensions.frontend.imagetooling` in `cruzness.yml`.
See the [Docker and Compose examples](extensions/frontend/README.md#imagetooling)
for project mounts and `protocol: legacy`. Omit the entry to keep the default.

See the [frontend guide](extensions/frontend/README.md) for Storybook
prerequisites, the built-in OSP marketing tools for SEO, agent permissions, and
how to provide credentials without committing them. SonarQube lives in the
[security package](#security-package-optional).

### Security package (optional)

`extensions.security.enabled: true` enables the `appsec` and `pentest` agents and their
skills (`threat-model` vendored plus 8 cached from `skills-lock.json`), plus REA.
SonarQube requires the additional opt-in below and Docker. By default, set
`SONARQUBE_TOKEN` and optionally `SONARQUBE_URL` for Cloud or a remote server. The Docker Desktop default is
`http://host.docker.internal:9000`. See [environment variables](.env.example).

```yaml
extensions:
  security:
    enabled: true
    sonarqube:
      enabled: true
```

For the [local Compose stack](extensions/security/README.md#sonarqube-local),
add `local: true` under `sonarqube`. The package launches the same MCP image
on the stack's network with a read-only workspace. It reads `sonar.projectKey`
from the project's `sonar-project.properties` and `SONARQUBE_MCP_TOKEN`
(or `SONARQUBE_TOKEN`) from the environment or the project's `.env.local`.

Extra scanners (Semgrep, Trivy, Snyk, Socket, GitGuardian, Burp, ZAP) are
optional and go under `extensions.security.tools.<role>`. `appsec` accepts several;
`pentest` accepts exactly one. See the [security guide](extensions/security/README.md)
for scanner choices, role boundaries, and external skills.

### Deploy package (optional)

`extensions.deploy.enabled: true` enables the `ci` and `release` agents, their
skills (Docker builds, GitHub Actions workflows and release runbooks, pinned in `skills-lock.json`),
and Dokploy. Dokploy is part of the package, not a YAML option: it needs the
`DOKPLOY_URL` and `DOKPLOY_API_KEY` variables documented in `.env.example`. If
they are missing, the MCP reports a connection failure and the agents keep
working with logs you provide. The release agent gets named read-only Dokploy
tools, never the whole server.

```yaml
extensions:
  deploy:
    enabled: true
```

The `ci` agent reuses the core GitHub MCP, limited to read-only Actions tools,
to diagnose failing checks; `release` verifies deployments and prepares a
rollback without executing it. Extra MCPs go under
`extensions.deploy.tools.<role>`. See the [deploy guide](extensions/deploy/README.md)
for roles, permissions, and credential limits.

## Roadmap

Future work only; nothing here is committed or scheduled. Every future package follows the [shared package contract](ARCHITECTURE.md#04-extension-packages) and the optional [frontend package](#frontend-package-optional) model: off by default, enabled per project in `cruzness.yml`, and registering only its own agents, skills, and MCPs.

### Agent packages

| Package     | Agents                                | Covers                                                                             |
| ----------- | ------------------------------------- | ---------------------------------------------------------------------------------- |
| Review      | testing, code-review                  | Quality gates: coverage gaps, flaky-test triage, missing tests, diff and PR review |
| Docs        | api-docs, changelog, guides           | API reference, changelogs, user and contributor guides                             |
| Backend     | api-engineer, backend-architect       | HTTP APIs, service boundaries, error handling and data contracts                   |
| Database    | database-engineer, migration-reviewer | Schema changes, migrations, query review and rollback plans                        |
| Performance | profiler, performance-reviewer        | Profiling, hot paths and regressions backed by measurements                        |
| Mobile      | mobile-engineer                       | Mobile clients and platform-specific review                                        |

The Review package registers its tooling once (coverage and test-runner wrappers) and its agents share it, so a project enables one package instead of repeating the same tools per domain. Boundaries between packages stay open until each one is specified. Security and Deploy already ship as optional packages (see [Security package](#security-package-optional) and [Deploy package](#deploy-package-optional)); Review keeps testing and code review.

### Plugin capabilities

Capabilities that live in the plugin itself rather than in an agent package:

| Capability         | What it would add                                                                                                                                                             |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Doctor             | A `/cruzness doctor` check of the plugin set, `cruzness.yml`, loaded skills and MCP authentication, reported as pass/warn/fail with concrete fixes.                           |
| Init               | A `/cruzness init` that detects the project stack and proposes which extensions to enable before writing `cruzness.yml`.                                                      |
| Smart verification | Extends `router_verify` to pick checks from the change itself: typecheck, lint, affected tests, API contracts, migrations and docs links.                                     |
| Context budget     | Per-task token budget, repeated-read and failed-call detection, delegation limits, and model escalation only when there is evidence of being stuck.                           |
| Telemetry insights | A `/cruzness insights` report over a period: repeated reads, failed calls, unused MCP tools, tokens per task, model/agent breakdown and regressions. Needs telemetry enabled. |
| Project memory     | Per-project memory of decisions, conventions, verified fixes and working commands under `.cruzness/memory/`, retrieved selectively and expired when stale.                    |
| Status dashboard   | A TUI panel (and the experimental GUI part) with model, router preset, context use, tokens, tool calls, errors and enabled extensions.                                        |

If pursued, the order follows dependencies: Doctor and Init first, then Review with smart verification, then telemetry insights and context budget on top of data already captured, then project memory, and the dashboard last.

### Tooling to evaluate

Candidates from tooling research, not adopted and not measured yet. Each one is a trial, not a package: it needs a matched benchmark ([metrics](PRD.md#4-success-metrics)) before it changes the baseline, and anything adopted goes through the [shared package contract](ARCHITECTURE.md#04-extension-packages).

| Candidate                                   | What it would change                                                               | Before adopting                                                                                             |
| ------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| [RTK](https://github.com/rtk-ai/rtk)        | Compresses command output for OpenCode                                             | Measure whether it saves beyond context-mode; the advertised saving is on command output, not total cost    |
| [tgrep](https://github.com/microsoft/tgrep) | Indexes a repository for repeated searches                                         | Trial in large repos only; it has no native OpenCode integration and its benchmarks assume a prebuilt index |
| Parallel CI jobs                            | Splits lint, format, and test into parallel jobs, keeping one required final check | High fit with the current sequential `ci.yml`; each job repeats `npm ci`, so compare runner minutes         |
| Knip (adopted: `npm run knip`, also in CI)  | Reports unused files, exports, and dependencies                                    | Already covering what `oxlint` does not; keep `knip.json` ignores minimal                                   |
| Landmines                                   | Extra Oxlint rules for CI                                                          | Verify compatibility with the pinned `oxlint` version and no duplicated rules                               |
| Matt Pocock skills                          | TDD, clarify-before-implement, and error-triage ideas                              | Adapt the useful ideas as OpenCode skills; do not vendor the Claude Code package                            |

Already evaluated and covered, so not repeated here: context-mode, ponytail, SonarQube (in the [security package](#security-package-optional)), and Spec Kit (an optional method).

### Not planned

More MCPs enabled by default, specialist agents with overlapping responsibilities, a vector database without a demonstrated need, a second compaction system beside Context Mode, automatic router tuning without a benchmark, and a standalone web dashboard that needs another server.

Scalability and technical constraints stay with [ARCHITECTURE 06](ARCHITECTURE.md#06-scalability--future-considerations).

## Contributing

Early project: open an issue first to discuss any change. `npm install` enables the pre-commit hook (lint + format check); CI also runs `knip` and the test suite.

## License

To be decided.

## Acknowledgements

Built on [opencode](https://github.com/sst/opencode).
