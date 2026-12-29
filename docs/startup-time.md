# Startup time (OpenCode 2.7)

OpenCode 2.7 aborts `opencode debug agents --standalone` and
`opencode models --standalone` if no plugin is active after 5 s
(`PluginsNotLoadedError` / `No plugins were active`).

`node --test tests/plugin-activation.test.mjs` measures the time from
`msg="loading plugin"` in the server log to `state: active` for `cruzness` in
`/api/plugin`. It calibrates against a no-op plugin to separate host cost from
Cruzness overhead.

Observed in this environment: host baseline ~3.4–5.8 s, Cruzness overhead
~0.6–1.1 s; `setup()` takes ~0.4 s with default settings and ~1.7 s with
`router.enabled: true`.

Cruzness avoids eager `@opencode/plugin`, `context-mode`, and YAML/config
imports at module evaluation (~2.8 s saved on cold start), parallelizes
independent registrations, and overlaps router startup with skills and hooks.
`opencode-model-router/server.ts` is imported only when `router.enabled: true`.

The remaining budget is largely host-side: database migrations, file watchers,
and location services run before `setup()` and can consume 4–5 s on their own,
in which case even a no-op plugin exceeds the 5 s limit. Upstream fix: start
the 5 s countdown after plugin activation begins, or make it configurable.
