# ARCHITECTURE.md

> Big picture. Clear structure. Scalable.

# Architecture

High-level overview of the project structure, tech stack, and how everything connects.
Section 04 is the normative contract for optional extension packages.

## 01 System Overview

A visual view of how the baseline works and the main pieces involved.

```mermaid
flowchart TD
  Dev[Developer] -->|clone + copy| Target["Target project + CruzNess baseline"]
  Target --> Runtime["opencode (ADE / runtime)"]
  Runtime --> Config["OpenCode config (loads without manual fixes)"]
  Runtime --> CruznessPlugin["CruzNess OpenCode plugin"]
  CruznessPlugin --> MCP["CruzNess MCP servers"]
  CruznessPlugin --> Cruzness["cruzness.yml (project preferences)"]
  Runtime --> Agents["base agents (invokable specialists)"]
  Config --> Task["Task execution under one shared OpenCode configuration"]
  Agents --> Task
  Cruzness --> CruznessPlugin
  CruznessPlugin --> Notification["System notification"]
```

Responses: agent output + file changes in the target project.

- **Developer**: clones CruzNess, copies the baseline into any project.
- **opencode**: executes the harness, owns config, agents and wiring.
- **Baseline**: OpenCode config, base agents, and project preferences ([FR-002..FR-004](PRD.md#21-functional-requirements)).
- **Target project**: where work happens; the CruzNess plugin runs inside OpenCode, not as a separate service.

## 02 Tech Stack

Tools and technologies used in the project.

- **ADE / Runtime**: opencode (only supported runtime in v1)
- **Baseline code**: JavaScript/TypeScript, aligned with OpenCode's plugin stack
- **Package manager**: npm for the YAML parser dependency

Out of v1 (decided in [PRD 1.4](PRD.md#14-non-goals)): profiles/advanced customization, automatic token measurement, multi-IDE support.

## 03 Project Structure

A simplified view of the folder structure.

```text
./
  ARCHITECTURE.md      # this overview
  PRD.md               # scope and acceptance criteria
  README.md            # clone + copy usage (FR-001)
  package.json         # harness runtime dependencies
  .opencode/plugins/   # auto-discovered plugins and adapters (FR-002)
  cruzness.yml.example # tracked project preference template
  skills/              # base skills, registered by the cruzness plugin through the SDK
  src/                 # config, extension-package pattern, and skill-file helpers
  tests/               # npm test; test:unit, test:integration and test:smoke per layer
  extensions/frontend/ # optional frontend package (UI + SEO + analytics), independent of core
    agents/            # ui + seo + analytics specialists, disjoint MCP allowlists
    skills/            # REGISTRY.md and vendored skill wrappers
    scripts/           # external skill sync and registry generation
    skills-lock.json   # pinned external skill sources
  extensions/security/ # optional appsec + pentest package, independent of core
    agents/            # appsec + pentest specialists, disjoint MCP allowlists
    skills/            # threat-model wrapper (security-review lives in the core baseline)
  .agents/skills/      # external frontend skills installed by sync-skills
```

- [`README.md`](README.md): how to clone and copy the baseline ([FR-001](PRD.md#21-functional-requirements)).
- [`PRD.md`](PRD.md): frozen v1 scope and acceptance criteria.
- `ARCHITECTURE.md`: this overview, kept in sync with the two above.
- `.opencode/plugins/`: auto-discovered harness plugins; `cruzness` registers the MCP servers and the base skills.
- `extensions/frontend/`: optional UI/SEO package; `cruzness.frontend` registers
  its agents, vendored skills, and MCPs through the OpenCode plugin SDK only
  when `extensions.frontend.enabled` is true.
- `extensions/security/`: optional appsec/pentest package; `cruzness.security`
  registers its agents, skills, SonarQube, and any declared extras only when
  `extensions.security.enabled` is true.
- `cruzness.yml.example`: tracked template; the local `cruzness.yml` is Git-ignored.
- `.opencode/plugins/cruzness-notifications/`: local OpenCode plugin whose `tui.js` part reads the preference and handles notifications. Flat files under `.opencode/plugins/` load as server parts and cannot use the TUI context.

## 04 Extension Packages

Optional capabilities live in `extensions/<name>/`, are off by default, and
register their agents, skills, and MCPs through the OpenCode plugin SDK. The core
does not depend on a package, and a package depends on the core only through the
shared helpers in `src/`. This section is the normative contract: a package
README documents only its roles, MCPs, skills, and credentials, and this section
wins on any conflict.

Design rules: off by default; no effects outside OpenCode (no writes to
`.opencode/`, no skills installed at startup, no changes to the project); no
credentials in the repository (servers yes, accounts/tokens/targets live in the
user's environment); one responsibility per package.

### Activation and tools

```yaml
<name>:
  enabled: true
  tools:
    <role>:
      name: my-server
      type: remote
      url: https://example.test/mcp
```

- `<name>.enabled` is a boolean and the only switch: `false` or absent registers
  no agents, skills, or MCPs. Reload OpenCode after changing it or
  `<name>.tools`.
- `<name>.tools` maps role → one definition or a list; a single-cardinality role
  rejects a list. A definition is `type: remote` with `url` or `type: local` with
  `command`.
- MCP names match `^[a-z0-9][a-z0-9_-]*$`, must not repeat, and must not collide
  with a builtin server or another role (the `_` prefix is compared too). A name
  is unique across packages: declare SonarQube in one package, not in two.
- Legacy keys are rejected with an explicit error naming the replacement; they
  are never accepted silently.

### Package layout

```text
extensions/<name>/
  README.md               # package specifics only; links this section
  agents/<role>.md        # one agent per role: frontmatter + system prompt
  skills/<skill>/SKILL.md # small vendored wrappers (optional)
  skills/REGISTRY.md      # generated table of external skills (optional)
  skills-lock.json        # pinned external sources (optional)
  scripts/                # skill sync and registry (optional)
```

Nothing that does not exist is created. A package without external skills needs
no `REGISTRY.md`, `skills-lock.json`, or `scripts/`.

### Registration and configuration

- `.opencode/plugins/cruzness-<name>.js` defines
  `Plugin.define({ id: "cruzness.<name>" })`, reads `cruzness.yml` through
  `readCruznessConfig`, and returns without registering anything when the
  directory is missing or the package is disabled.
- Agents go through `context.agent.transform`, skills through
  `context.skill.transform`, and MCPs through `context.mcp.transform`. Agent IDs
  are `<name>/<role>`.
- Registration throws when an agent, skill, or server already exists; it never
  overwrites. Configuration errors are not swallowed: an invalid `cruzness.yml`
  fails visibly.
- `src/<name>-config.mjs` is the package descriptor (roles, cardinalities,
  builtin servers, normalization, per-role permissions, MCP registration) built on
  `createExtensionPackage`. `src/cruzness-config.mjs` imports it, validates
  `<name>.enabled`, and normalizes `<name>.tools` against the reserved names of
  every package.

### Agents and permissions

- One file per role in `agents/`. Roles have disjoint MCPs; the domain decides how
  many roles exist, not a quota.
- The plugin registers native OpenCode agent permissions. The shared compiler
  denies by default, then grants the role's native actions and the tool and
  resource permissions for its assigned MCPs. Prompts do not grant access.
- MCP grants trust the entire assigned server namespace. These are agent
  rules, not a sandbox for connectors; session overrides and outer OpenCode
  policies still follow the runtime's precedence.
- When building the MCP registry, extension registration rejects overlapping
  namespaces in the MCP editor, including case and punctuation aliases.

### Skills

- Vendored: small wrappers in `extensions/<name>/skills/`, read with `readSkills`
  and registered through the SDK.
- External: installed with
  `npx skills add <repo> --skill <name> --agent opencode --copy --yes` into
  `.agents/skills/`, which OpenCode discovers without a second copy, and pinned in
  `skills-lock.json` with `source`, `skillPath`, `commit`, `computedHash`, and
  `installMode`.
- Sync runs in a temporary directory, is idempotent, and removes stale copies in
  `.opencode/skills/` so IDs are not duplicated. Skills are never installed at
  OpenCode startup: the user runs the sync and reviews the lock diff. Skills run
  with the agent's full permissions, so they are reviewed before being pinned.

### Shared code and tests

- `src/extension-package.mjs`: tool and name validation, per-role permissions, and
  the MCP transform, instantiated with `createExtensionPackage({ label, roles,
  agentTools, noAgentMcp, singleRoles, builtinServers, builtinRole, builtinRoles })`.
- `src/extension-plugin.mjs`: agent and vendored-skill registration from the
  package directory.
- Tests: `tests/extensions.test.mjs` guards this contract, `tests/<name>.test.mjs`
  covers the package, and the configuration cases live in
  `tests/cruzness-config.test.mjs`.

### Adding a package

1. Create `extensions/<name>/README.md` with the link to this section.
2. Add `src/<name>-config.mjs` on `createExtensionPackage`.
3. Wire `extensions.<name>.enabled` and `extensions.<name>.tools` in `src/cruzness-config.mjs`.
4. Add `.opencode/plugins/cruzness-<name>.js` and `agents/<role>.md`.
5. Add vendored skills and/or `skills-lock.json` plus its sync.
6. Add `tests/<name>.test.mjs` and link the package from `README.md`.

## 05 Data Flow

CruzNess has no standalone runtime. Execution behaviour belongs to opencode; its local plugin reads `cruzness.yml` and applies supported preferences.

1. Developer copies the baseline into a target project, installs npm dependencies, and copies `cruzness.yml.example` to `cruzness.yml`.
2. OpenCode loads its project config and CruzNess plugin; the plugin registers its MCP servers, its base skills from `skills/`, and reads the local YAML.
3. When `extensions.frontend.enabled` is true, `cruzness.frontend` registers frontend
   agents, vendored skills, and MCPs through the OpenCode plugin SDK. When false,
   it registers none of the optional package. External frontend skills install
   into `.agents/skills/`, which OpenCode discovers without a second copy.
   `cruzness.security` follows the same contract: it registers the appsec and
   pentest agents, their skills, SonarQube, and any MCPs declared under
   `extensions.security.tools` only when `extensions.security.enabled` is true. Every optional package
   follows the same [contract](#04-extension-packages).
4. The developer invokes an agent; OpenCode executes the task.
5. If enabled, the notification plugin sends a system notification after successful task completion.
6. Matched benchmark runs track task success and harness overhead to detect regressions ([metrics](PRD.md#4-success-metrics)).

## 06 Scalability & Future Considerations

Key areas to consider as the product grows.

- Add preferences only when the OpenCode plugin consumes and tests them.
- Watch total MCPs/tools per agent to avoid context bloat and atrophy (no fixed budget yet, to be measured).
- Extend `cruzness.yml` with project-specific modules and integrations as they are implemented.
- Later, a model and agent router could assign tasks by capability and cost; see the [roadmap](README.md#roadmap).
- Compare task success, token usage, steps, and execution time under matched conditions. Keep setup time separate.
- Pin the supported opencode version; re-verify on upgrade.
- Repeat reference measurements 3x and compare averages (model output varies).
- Consider profiles and multi-IDE only after v1 ships.
