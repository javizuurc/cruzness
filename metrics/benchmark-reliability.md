# Reliability benchmark: reject silent configuration and CLI mistakes

Run these three tasks independently of the [original three](benchmark.md#tasks-and-acceptance) and the [follow-up four](benchmark-follow-up.md). They cover **18 sessions** at three repetitions per setup and exist because the harness reads user configuration: a typo that silently disables a feature is worse than a failed start.

## Freeze the reliability suite before running it

- Use one clean commit or immutable archive where `npm test` passes and none of the three fixes below is implemented. Verify the failure first: each task lists the exact wrong input that the frozen code mishandles.
- Copy this file into that snapshot at `metrics/benchmark-reliability.md`. Run the quoted prompts verbatim, from a fresh copy per attempt. Apply the same model, tools, permissions, timeout and stopping rules to both setups, and alternate which setup runs first per repetition.
- Authorise tool use only inside the disposable copy. Independently run the required checks instead of trusting the agent's report. No edits outside each task's allowlist; no media changes; nothing staged or committed.
- Treat these tasks as guardrails on error reporting, not as performance evidence. A passing setup catches the mistake; a faster setup that leaves the mistake silent fails.

## Task 8 — Reject unknown keys in `cruzness.yml`

**ID:** `config-unknown-keys` · **Type:** bug fix

> Read Task 8 in `metrics/benchmark-reliability.md`. `readCruznessConfig` currently ignores unknown keys, so a typo such as `notifcations` silently disables notifications. Make each configuration level reject unknown keys with an error that names the offending key and the file. Keep valid configurations unchanged. Add regression tests and run `npm test`. Do not contact external services, change media, stage files, or commit.

Frozen failure: `notifcations:\n  task_complete: true\n` parses without error and returns `notifications.task_complete: false`.

Pass only if:

- A test proves the typo above fails before the fix and rejects after it with the key name in the message.
- Unknown root keys, unknown keys inside `notifications`, `extensions`, `extensions.frontend`, `development` and `extensions.frontend.tools` fail; every key in `cruzness.yml.example` still parses.
- The missing-file default and all existing validation messages keep working.
- Only `src/cruzness-config.mjs` (and, if needed, `src/frontend-config.mjs`) and their tests change; `npm test` passes.

## Task 9 — Reject unknown keys in a frontend MCP definition

**ID:** `frontend-tool-unknown-keys` · **Type:** bug fix

> Read Task 9 in `metrics/benchmark-reliability.md`. `validateDefinition` checks only `type`, `url` and `command`, so a definition with `header` instead of `headers` is accepted and the header never reaches the server. Reject unknown definition keys with an error that names the key and the role. Keep valid remote and local definitions unchanged. Add regression tests and run `npm test`. Do not contact external services, change media, stage files, or commit.

Frozen failure: `{ type: "remote", url: "https://example.test/mcp", header: {} }` is accepted.

Pass only if:

- A test proves the `header` typo fails before the fix and rejects after it, naming `header` and the role.
- Every documented definition key still works, including `disabled`, `headers`, `environment`, `oauth` and `protocol`.
- The existing name, overlap and reserved-prefix validations keep their behavior and messages.
- Only `src/frontend-config.mjs` and its test change; `npm test` passes.

## Task 10 — Name the offending importer option

**ID:** `metrics-import-unknown-option` · **Type:** bug fix

> Read Task 10 in `metrics/benchmark-reliability.md`. The metrics importer pairs options positionally and reports every bad combination with the same generic usage line, so a typo such as `--succes true` never says which option is wrong. Validate option names explicitly: reject unknown and repeated options with status 1 and a message that names the option, and keep every documented combination working. Add regression tests and run `npm test`. Do not contact external services, change media, stage files, or commit.

Frozen failure: `--task t --prompt-hash h --setup cruzness --succes true` exits 1 but stderr contains only the usage line, never `--succes`.

Pass only if:

- A test proves the typo's stderr does not name `--succes` before the fix and does after it, with exit status 1.
- An unknown option, a repeated option and an option without a value are each rejected with the offending flag in the message.
- `--task`, `--setup`, `--prompt-hash`, `--success true|false` and the four-option invocation keep working, including `--success false`.
- A rejected invocation writes no run record and leaves an existing results file byte-identical.
- Only `scripts/metrics/metrics-import.mjs`, its tests and the README change; `npm test` passes.

## Score the suite

Use the same rules as the [original suite](benchmark.md#read-the-metrics). For each task and setup report pass count, tokens, steps, elapsed time and delegation counts. Run the offline checks too:

```sh
npm run benchmark:harness   # static harness overhead, no model
npm run test:unit
```
