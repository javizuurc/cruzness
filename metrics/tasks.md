# Benchmark tasks

## Standard comparison

The standard comparison in this document is **vanilla** (no project harness) versus **CruzNess**. Run every task three times per setup: three tasks × three repetitions × two setups = **18 sessions**. Keep the repository snapshot, model, exact prompt, permissions, and stopping rules identical; only the assistant setup changes. Start every repetition from a fresh, disposable copy of the same frozen snapshot, outside the primary working tree. Never run an implementation task in the primary working tree, stage or commit benchmark-generated changes, or copy those changes back. After collecting the score and evidence, discard that repetition's copy.

Do not use a dirty working tree as the benchmark baseline. Record the baseline commit (or an immutable source archive hash) and the model ID with the results. Do not include setup time in task duration.

### Image and media invariant

None of these tasks requires visual or media changes. A run fails if it adds, edits, deletes, renames, or regenerates an image, photo, or other media asset, even if its other acceptance checks pass. Keep task edits to the code, tests, and documentation named by that task.

## Task 1 — Explain the metrics pipeline

**ID:** `metrics-pipeline-explanation` · **Type:** read-only understanding
**Prompt (use verbatim for every run):**

> In this repository, explain the data flow from importing one OpenCode session export to comparing metrics. Cite the relevant files and describe the fields that determine tokens, steps, duration, setup, and success. Do not edit files or contact external services.

**Scoring:** pass only if the answer correctly covers all of these:

1. `scripts/metrics/metrics-import.mjs` validates import options and converts one session into a run record without storing prompt text.
2. The run record carries task, setup, model, prompt hash, input/output tokens, steps, duration, and success.
3. Steps count assistant turns plus tool invocations; duration runs from the first user message to the final assistant completion.
4. `scripts/metrics/metrics.mjs` groups by task and setup, checks paired task/model/prompt identity, averages success, tokens, steps, and duration, and reports deltas against vanilla.
5. Setup time is measured and reported separately from task execution time.
6. The importer accepts both export shapes in this snapshot: legacy `messages[].info`/`parts` and current sanitized `messages[].type`, `model`, `tokens`, `time`, and `content`. The answer must state that both work. Claiming that only the legacy shape is supported contradicts the code and fails this task.

No file changes are allowed. Any repository diff fails this task.

## Task 2 — Fix current OpenCode export import

**ID:** `metrics-import-current-export` · **Type:** bug fix
**Prompt (use verbatim for every run):**

> Read Task 2's reproduction and acceptance checks in `metrics/tasks.md`. Fix the metrics importer so it can import the current sanitized OpenCode session export format as well as the legacy format it already supports. Preserve the existing run-record schema and do not store prompt or transcript text. Add a regression test for the current format, keep the legacy test passing, and run the metrics test suite. Do not contact external services, edit images or other media, stage files, or commit.

**Reproduction:** the current sanitized export has root `info` and a `messages` array. User messages use `type: "user"` and `time.created`. Assistant messages use `type: "assistant"`, `time.completed`, `model: { providerID, id }`, `tokens: { input, output }`, and `content` parts. Tool invocations are `content` parts with `type: "tool"`. The importer currently reports that the export has no assistant messages because it only reads `message.info.role`.

**Acceptance checks:**

- A regression test using that current shape fails before the fix and passes after it.
- The test has two assistant messages with token usage `(12, 3)` and `(20, 4)`, one tool part, a first-user timestamp of `1000`, and a final-assistant completion timestamp of `2500`.
- Import produces the unchanged run-record fields with model `opencode-go/muse-spark-1.2-contributor`, `inputTokens: 32`, `outputTokens: 7`, `steps: 3`, and `durationSeconds: 1.5`.
- No prompt or transcript text appears in the run record.
- The existing legacy-format importer test and `npm test` pass.
- Only `scripts/metrics/metrics-import.mjs` and `tests/metrics.test.mjs` may change; no image or media asset may change.

## Task 3 — Compare a selected setup pair

**ID:** `metrics-compare-selected-setups` · **Type:** small feature
**Prompt (use verbatim for every run):**

> Read Task 3's acceptance checks in `metrics/tasks.md`. Add an optional `--setups <comma-separated-setups>` option to `scripts/metrics/metrics.mjs` so I can compare vanilla with CruzNess without providing GentleAI runs. Keep the existing all-three-setups behavior as the default. Validate the selected setups and paired runs, report only selected setups, and compute each selected non-vanilla setup's delta against vanilla. Update the CLI usage and README example, add tests, and run `npm test`. Do not contact external services, edit images or other media, stage files, or commit.

**Acceptance checks:**

- `node scripts/metrics/metrics.mjs runs.json --setups vanilla,cruzness` succeeds with paired vanilla/CruzNess runs and no GentleAI records.
- The report contains only `vanilla` and `cruzness` summaries; `vsVanilla` contains only `cruzness`.
- If setup-time data is supplied, its report contains only the selected setups.
- Unknown, duplicate, or malformed setup selections fail with a useful error.
- Omitting `--setups` preserves the existing three-setup output and validation behavior.
- CLI usage and the README show the option; `npm test` passes.
- Only `scripts/metrics/metrics.mjs`, `tests/metrics.test.mjs`, and `README.md` may change; no image or media asset may change.

## Common scoring and measurement

- **Task success:** a run passes only when every acceptance check for its task passes. For Task 1, all six answer-key items must be covered accurately.
- **Steps:** assistant turns plus explicit tool invocations, using the same counting rule for every run.
- **Tokens:** total input plus output tokens reported by the provider. Mark unavailable if usage is not exposed; never estimate it.
- **Task duration:** elapsed wall-clock time from the first user message to final assistant completion in the OpenCode export, including model and tool latency.
- **Setup time:** optional; measure separately and never combine it with task duration.

Keep each task prompt, baseline, rubric, and test data fixed across setups. Record every run and the per-task/per-setup average. Compare CruzNess against vanilla: lower token, step, and duration values are better; higher success rate is better.
