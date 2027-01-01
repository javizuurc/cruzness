# Changelog

## Unreleased

## 2.4.1 — 2027-01-01

- Add an opt-in Docker backend for Blood Browser on Alpine/musl, bind its versioned MCP container to loopback, and surface startup/port errors.

## 2.4.0 — 2027-01-01

- Relocate heartbeat reporting, closed-task worktree cleanup and chat pruning under the maintenance scheduler; chat pruning now follows maintenance startup, enablement and dry-run settings (#34).
- Pin `codebase-memory-mcp` to a controlled version and orchestrate its lifecycle per session: resolve the real checkout root (monorepos and worktrees), create or verify the index through the host tool catalog, degrade to native tools without retry loops, keep aggregated counters, and restrict read-only agents to graph queries (#47).
- Add a maintenance subsystem that parallelizes bundled plugin setup and exposes a task inventory producer CLI, publishing complete inventories, rolling back failed starts, serializing updates across processes and matching closed states case-insensitively (#50).
- Add a Google Trends view to the frontend package (#44).
- Manage authenticated Blood Browser sessions without Chromium and drive them through authenticated Playwright CDP (#46).

## 2.3.0 — 2026-12-29

- Add redacted, aggregated outcome signals (completion, retries and post-hoc corrections with sample size `n`) to telemetry reports and `/telemetry`, without storing prompts or payloads (#37).
- Distinguish explicit zero cost and `cacheWrite` from missing data with coverage counts and `N/D`, and document `cacheWrite = 0` and monetary-savings comparisons (#38).
- Show per-tool error rate and daily error evolution with `n` per cell in the telemetry tools report, and document the redacted error-cause analysis and tool-catalog review (#39, #41).
- Publish the controlled codebase-memory before/after benchmark harness and results (`n=9` per arm), and update decision #2 to ADJUST/keep TRIAL without claiming token savings (#40).
- Target OpenCode 2.7 and Model Router 2.18, remove the stale `webfetch` allowlist entry and legacy Desktop GUI adapter, rely on OpenCode's built-in session-completion notifications, and adopt the router's Anthropic cost data and one-level delegation enforcement (legacy `chats.notifications` remains accepted but is ignored).
- Avoid eager `@opencode/plugin`, Context Mode and config imports during module evaluation, and parallelize independent startup registrations to cut plugin cold activation time on OpenCode 2.7 (#35, #43).

## 2.2.0 — 2026-12-20

- Rework telemetry into a local-only subsystem with `off`, `basic` and `advanced` levels, independent retention, terminal reports, a `/telemetry` viewer and the `cruzness-telemetry` CLI; see [docs/telemetry.md](docs/telemetry.md).
- Record token usage and USD cost from OpenCode usage events, report missing values as `N/D`, and prune telemetry per project with a global size budget.
- Prefer enabled specialists when delegating, apply the router's local rules on each delegation including follow-ups, and ignore stale `subagentTiers` overrides for enabled specialists.
- Add the chrome-devtools MCP to the frontend extension.

## 2.1.0 — 2026-12-17

- Consolidate the frontend extension into one `frontend/frontend` agent with every package MCP and skill.
- Select the exploration agent deterministically: `fast` with the router and `explore` in `/direct`; skip efficient-exploration when the router is enabled and Ponytail in `fast`.
- Add the agent-deduplication benchmark plan in `metrics/benchmark-agent-dedup.md`.
- Record coarse tool categories, shell command segment counts and anonymized path hashes in tool-usage telemetry; add the `report:tool-usage` analysis CLI and efficient-exploration skill.
- Report unanswerable telemetry metrics as `null` instead of zero, order call runs by start sequence, and count shell segments outside quotes.
- Bundle Context Mode and Ponytail by default and remove the optional `cruzness-setup-plugins` setup command.
- Keep background task-completion notifications but stop playing notification sounds in TUI and Desktop.

## 2.0.0 — 2026-12-14

- Move `GITHUB_PERSONAL_ACCESS_TOKEN` from project `.env.local` to the OpenCode process environment.
- Enable SonarQube separately with `extensions.security.sonarqube.enabled: true`. Keep `SONARQUBE_URL` for remote servers or Cloud; Docker Desktop defaults to local port 9000. Pin the MCP image and update REA to 6.10.1.
- Override or disable the bundled image server via `extensions.frontend.imagetooling`.
- Require `--trust-project` for global router setup. Preserve manual project overrides and apply active tier models to extension agents.
- Validate YAML size, structure and router model settings before applying project configuration.

## 1.2.0 — 2026-12-12

- Integrate `opencode-model-router` via `cruzness.yml`, including trusted global setup, decision models, terminal status and `/direct` for one-message bypass.
- Write observability records to OpenCode's global config directory, shared across projects, instead of each project's `.cruzness/observability/`.

## 1.1.1 — 2026-12-10

- Track and log tool usage per session for observability.

## 1.1.0 — 2026-12-10

- Add the optional security extension package: appsec and pentest agents, SonarQube and REA MCPs, and pinned security skills.
- Add the optional deploy extension package: CI and release agents, read-only GitHub Actions access, the Dokploy MCP, and pinned Docker, GitHub Actions and release-runbook skills.
- Make extension packages self-contained descriptors discovered from `extensions/`, with one shared path for registration, validation, skill loading and registry generation.
- Support exact per-tool MCP permission grants instead of granting whole server namespaces.
- Record and report the tool inventory per session for observability.
- Generate extension test fixtures with Faker and share the isolated OpenCode adapter across packages.

## 1.0.4 — 2026-12-05

- Load task-completion logic from an ESM module in the TUI and server plugins, isolated from the Desktop CommonJS adapter.

## 1.0.3 — 2026-12-05

- Fix TUI plugin loading by accessing the CommonJS notification handler through the module's default export.

## 1.0.2 — 2026-12-05

- Replace legacy project-local plugin adapters with the CruzNess npm plugin.
- Add `cruzness-setup-plugins` to install optional Context Mode and Ponytail plugins only when they are not already configured.
- Include REA as a built-in security MCP.
- Resolve the GitHub MCP token from the project `.env.local` before the OpenCode process environment.
- Refine task-completion notification behavior and add configurable chat retention, preserving pinned sessions.
- Pin patched transitive dependencies with package overrides.
