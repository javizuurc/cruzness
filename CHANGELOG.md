# Changelog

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
