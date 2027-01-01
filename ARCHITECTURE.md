# ARCHITECTURE.md

> Big picture. Clear structure. Scalable.

# Architecture

High-level overview of the project structure, tech stack, and how everything connects.
Section 04 is the normative contract for optional extension packages.

## 01 System Overview

A visual view of the npm plugin and per-project preferences.

```mermaid
flowchart TD
  Dev[Developer] -->|install npm plugin| Runtime["opencode (ADE / runtime)"]
  Dev -->|create per-project file| Cruzness["cruzness.yml (project preferences)"]
  Runtime --> Config["OpenCode config (loads without manual fixes)"]
  Runtime --> CruznessPlugin["CruzNess OpenCode plugin"]
  CruznessPlugin --> MCP["CruzNess MCP servers"]
  Runtime --> Agents["base agents (invokable specialists)"]
  Config --> Task["Task execution under one shared OpenCode configuration"]
  Agents --> Task
  Cruzness --> CruznessPlugin
  CruznessPlugin --> Notification["System notification"]
```

Responses: agent output + file changes in the target project.

- **Developer**: installs the plugin globally or configures it per project; each project owns its YAML.
- **opencode**: executes the harness, owns config, agents and wiring.
- **Plugin package**: npm package with server and TUI entry points, shared assets, and project preferences read at runtime.
- **Target project**: where work happens; the CruzNess plugin runs inside OpenCode, not as a separate service.

## 02 Tech Stack

Tools and technologies used in the project.

- **ADE / Runtime**: opencode (only supported runtime in v1)
- **Baseline code**: JavaScript/TypeScript, aligned with OpenCode's plugin stack
- **Package manager**: npm for plugin distribution and dependencies

Out of v1 (decided in [PRD 1.4](PRD.md#14-non-goals)): profiles/advanced customization, automatic token measurement, multi-IDE support.

## 03 Project Structure

A simplified view of the folder structure.

```text
./
  ARCHITECTURE.md      # this overview
  PRD.md               # scope and acceptance criteria
  README.md            # global/per-project plugin setup
  package.json         # npm package manifest and runtime dependencies
  plugin/              # OpenCode server and TUI package entry points
  cruzness.yml.example # tracked project preference template
  skills/              # base skills, registered by the cruzness plugin through the SDK
  src/                 # config, extension-package pattern, and skill-file helpers
  tests/               # npm test; test:unit, test:integration and test:smoke per layer
  extensions/frontend/ # optional frontend package (UI + SEO + analytics), independent of core
    agents/            # one frontend agent with every package MCP and skill
  extensions/security/ # optional appsec + pentest package, independent of core
    agents/            # appsec + pentest specialists, disjoint MCP allowlists
    skills/            # existing threat-model skill (security-review lives in the core baseline)
  extensions/deploy/   # optional CI/release package, independent of core
    agents/            # ci + release specialists, disjoint MCP allowlists
  .agents/skills/      # legacy manual installs; frontend/security/deploy use .cruzness/cache/
```

- [`README.md`](README.md): how to install the npm plugin globally or per project.
- [`PRD.md`](PRD.md): frozen v1 scope and acceptance criteria.
- `ARCHITECTURE.md`: this overview, kept in sync with the two above.
- `plugin/index.js` and `plugin/tui.js`: npm package entry points; the server
  entry loads the bundled Context Mode and Ponytail plugins;
  registers MCPs, skills, and enabled extensions, while the TUI part handles
  optional router status and telemetry.
- `src/model-router.mjs`: splits `router.overrides` into project and trusted
  settings. On load it syncs only the project JSONC file and, when enabled,
  loads `opencode-model-router/server.ts`. Extension agents use `mode: all`,
  so CruzNess applies their effective tier models after router setup.
  `/direct` gates the router's prompt and context hooks by message metadata.
  The execution hook checks the requested and resolved agents, including resumed
  child sessions: `explore` is exclusive to direct turns when routing is enabled.
  For decision models, the adapter translates the pinned host classifier's
  single and batch questions to `experimental.generate.decisions`. The router
  still handles filtering, classification rules, voting, timeouts and fallback.
- `scripts/setup-router.mjs`: the only writer of global router settings. Applying
  project settings requires `--trust-project`.
  Project startup cannot change classifier destinations or trusted commands.
- `src/router-tui.mjs`: reads status preferences via RPC and loads the upstream
  TUI entry when enabled.
- `extensions/frontend/`: optional UI, SEO and analytics package; CruzNess registers
  its single agent, cached skills from `skills-lock.json`, and MCPs through the OpenCode plugin SDK only
  when `extensions.frontend.enabled` is true.
- `extensions/security/`: optional appsec/pentest package; CruzNess
  registers its agents and skills only when `extensions.security.enabled` is
  true; SonarQube requires the additional
  `extensions.security.sonarqube.enabled` opt-in.
- `extensions/deploy/`: optional CI/release package; CruzNess registers its
  agents, skills, Dokploy, and any declared extras only when
  `extensions.deploy.enabled` is true.
- `cruzness.yml.example`: tracked template; the local `cruzness.yml` is Git-ignored.
- Runtime-only directories are not published or tracked: `data/` (MCP artifacts)
  and `.cruzness/` (skill cache) are Git-ignored, `.opencode/` holds local
  OpenCode wiring, ignored by `knip`, and observability records live in
  OpenCode's global config directory (`~/.config/opencode/cruzness/observability/`),
  shared across projects and outside every repository. Telemetry
  (`chats.telemetry`) writes daily `telemetry-usage-*.jsonl` and, in `advanced`,
  `telemetry-events-*.jsonl` files there; project separation uses a salted
  identifier inside each record, not a directory per project.
- Local OpenCode config files are ignored in this checkout. Load the plugin
  through the package entry points rather than duplicate local adapters.

## 04 Extension Packages

Optional capabilities live in `extensions/<name>/`, are off by default, and
register their agents, skills, and MCPs through the OpenCode plugin SDK. The core
does not depend on a package, and a package depends on the core only through the
shared helpers in `src/`. This section is the normative contract: a package
README documents only its roles, MCPs, skills, and credentials, and this section
wins on any conflict.

Design rules: off by default; no writes to project configuration (the skill
cache lives under `.cruzness/cache/`); no
credentials in the repository (servers yes, accounts/tokens/targets live in the
user's environment); one responsibility per package.

### Activation and tools

```yaml
extensions:
  <name>:
    enabled: true
    tools:
      <role>:
        name: my-server
        type: remote
        url: https://example.test/mcp
```

- `extensions.<name>.enabled` controls the whole package: `false` or absent
  registers no agents, skills, or MCPs. Reload OpenCode after changing settings.
- Built-in servers can have package-specific settings, such as
  `extensions.frontend.imagetooling` and `extensions.security.sonarqube`.
  Their names stay reserved even when disabled.
- `<name>.tools` maps role → one definition or a list; a single-cardinality role
  rejects a list. A definition is `type: remote` with `url` or `type: local` with
  `command`.
- MCP names match `^[a-z0-9][a-z0-9_-]*$`, must not repeat, and must not collide
  with a builtin server or another role (the `_` prefix is compared too). A name
  is unique across packages.
- Legacy keys are rejected with an explicit error naming the replacement; they
  are never accepted silently.

### Package layout

```text
extensions/<name>/
  README.md               # package specifics only; links this section
  extension.mjs           # default export from createExtensionPackage
  agents/<role>.md        # one agent per role: frontmatter + system prompt
  REGISTRY.md             # generated table of external skills (optional)
  skills-lock.json        # pinned external sources (optional)
```

A package without external skills needs no `REGISTRY.md` or `skills-lock.json`.

### Registration and configuration

- `plugin/index.js` reads `cruzness.yml` through `readCruznessConfig` and
  registers enabled extension packages from the installed npm package.
- Agents go through `context.agent.transform`, skills through
  `context.skill.transform`, and MCPs through `context.mcp.transform`. Agent IDs
  are `<name>/<role>`.
- Registration throws when an agent, skill, or server already exists; it never
  overwrites. Configuration errors are not swallowed: an invalid `cruzness.yml`
  fails visibly.
- `src/extensions.mjs` discovers `extension.mjs` descriptors in the installed
  package and imports them dynamically. Descriptors are read for validation;
  agents, skills and MCPs are only registered for enabled extensions. No code
  from project configuration is imported.
- `src/cruzness-config.mjs` validates `extensions.<name>.enabled` and normalizes
  each tool definition once against the reserved names of every package.

### Agents and permissions

- One file per role in `agents/`. Roles have disjoint MCPs; the domain decides how
  many roles exist, not a quota.
- The plugin registers native OpenCode agent permissions. The shared compiler
  denies by default, then grants the role's native actions and the tool and
  resource permissions for its assigned MCPs. Prompts do not grant access.
- MCP grants can allow an entire assigned namespace or named tools only, as
  Deploy does with GitHub and Dokploy. These are agent
  rules, not a sandbox for connectors; session overrides and outer OpenCode
  policies still follow the runtime's precedence.
- When building the MCP registry, extension registration rejects overlapping
  namespaces in the MCP editor, including case and punctuation aliases.

### Skills

- Pin external skills in `skills-lock.json` with `source`, `commit`, and
  `sourceSkillPath`. The first activation fetches them to the project cache;
  later runs reuse it. Disabling an extension removes its cache.
- The shared loader also supports the existing vendored Security skill. The
  loader registers both sources through the same skill transform.
- Run `npm run skills:registry` to regenerate the tables from their locks.
  Review upstream content before updating a pin.

### Shared code and tests

- `src/extension-package.mjs`: factory for tool validation, permissions, and MCP
  registration. Role IDs come from `agentTools`.
- `src/extension-plugin.mjs`: common lifecycle for all enabled extensions.
- `tests/extensions.test.mjs`: shared contract and permissions tests.

### Adding a package

1. Create `extensions/<name>/README.md` with the link to this section.
2. Export `createExtensionPackage(...)` from `extension.mjs` and add a file in
   `agents/` for each role.
3. If the package has skills, add `skills-lock.json` and a `REGISTRY.md` with
   the generated block markers. Run `npm run skills:registry`.
4. Link the package from `README.md` and add its flag to `cruzness.yml.example`.

## 05 Data Flow

CruzNess has no standalone runtime. Execution behaviour belongs to OpenCode; its installed npm plugin reads the current project's `cruzness.yml` and applies supported preferences.

1. Developer installs the npm plugin globally or adds it to one project's OpenCode config, then creates that project's `cruzness.yml` from `cruzness.yml.example`.
2. OpenCode loads the CruzNess package; the plugin registers its MCP servers and base skills from the package, then reads the local YAML. `src/codebase-memory.mjs` pins the `codebase-memory-mcp` version, resolves the active checkout root per session (git toplevel, monorepo subdirectories and distinct linked worktrees; broad roots refused), and drives the `list_projects` → match by canonical `root_path` → `index_status`/`index_repository` (async/status/full, serialized per checkout) → reuse protocol by calling the MCP tools through the host tool catalog, degrading to `grep`/`glob`/`read` on failure without retries and exposing aggregated counters. `src/model-router.mjs` shares the read-only query and mutating tool lists so read-only agents never receive mutating CBM tools.
3. When `extensions.frontend.enabled` is true, CruzNess registers one frontend
   agent, cached skills from `skills-lock.json`, and MCPs through the OpenCode plugin SDK. When false,
   it registers none of the optional package. External frontend skills download
   into `.cruzness/cache/extensions/frontend/`, which OpenCode discovers without a second copy.
   Blood Browser is the default frontend browser MCP on Unix-like systems;
   Playwright MCP runs by default against a separate Blood Browser `serve --cdp`
   instance on a dynamic loopback port. It receives the bearer header through
   its environment. The two transports have independent tabs and lifetimes.
   Chrome DevTools is opt-in. CruzNess adapts Blood Browser's
   stdio MCP to a loopback `serve --mcp` endpoint (`127.0.0.1`) with an
   ephemeral random token, checks availability before connecting, performs
   bounded restarts after failure (browser tabs are lost), and cleans up the
   process when OpenCode closes. Its supported tools are `goto`, `tabs`,
   `tree`, and `screenshot`. Use trusted sites only on hosts with secrets.
   Windows users need a Unix environment such as WSL.
   Security follows the same contract: it registers the appsec and
   pentest agents, their skills, REA, and any MCPs declared under
   `extensions.security.tools` only when `extensions.security.enabled` is true. SonarQube
   also requires `extensions.security.sonarqube.enabled`. Deploy does the
   same with its ci and release agents, Dokploy, and `extensions.deploy.tools`. Every optional
   package follows the same [contract](#04-extension-packages).
4. The developer invokes an agent; OpenCode executes the task.
5. If enabled, the notification plugin sends a system notification after successful task completion.
6. Matched benchmark runs track task success and harness overhead to detect regressions ([metrics](PRD.md#4-success-metrics)).

## 06 Scalability & Future Considerations

Key areas to consider as the product grows.

- Add preferences only when the OpenCode plugin consumes and tests them.
- Watch total MCPs/tools per agent to avoid context bloat and atrophy (no fixed budget yet, to be measured).
- Extend `cruzness.yml` with project-specific modules and integrations as they are implemented.
- Compare shadow routing statistics against verified task outcomes before enabling automatic rerouting.
- Compare task success, token usage, steps, and execution time under matched conditions. Keep setup time separate.
- Pin the supported opencode version; re-verify on upgrade.
- Repeat reference measurements 3x and compare averages (model output varies).
- Consider profiles and multi-IDE only after v1 ships.
