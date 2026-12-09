# Compare CruzNess with OpenCode vanilla

Run `npm test` for deterministic, offline checks. The original live matrix is three tasks × three repetitions × two setups = **18 sessions**. The [follow-up suite](benchmark-follow-up.md) adds four different task types without changing that matrix, and the [reliability suite](benchmark-reliability.md) adds three configuration and CLI error-reporting tasks. Do not publish fixture values or an incomplete run as live results.

## Required baseline per task

A task only measures success when the frozen copy still has the defect it asks the agent to fix. Running a fix task against a tree where the fix already shipped scores a correct answer as a failure. Pin the copy and check its precondition before the first run.

| Suite       | Tasks      | Required frozen state                                                                                                                                                                                  |
| ----------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Original    | 1          | Current tree: the importer accepts both export shapes. Score the answer against that fact, not against an older key.                                                                                   |
| Original    | 2, 3       | Metrics baseline **before** dual-format import and `--setups`: import of a `messages[].type` export fails with `OpenCode export has no assistant messages`, and the comparator has no `--setups` flag. |
| Follow-up   | 4, 5, 6, 7 | Baseline with dual-format import and `--setups`, but without the timer regression tests, the troubleshooting section and the `--task` filter.                                                          |
| Reliability | 8, 9, 10   | Current tree: `readCruznessConfig` accepts unknown keys, a frontend definition accepts `header`, and the importer reports a bad option set without naming the option.                                  |

The six-session pilot below uses Task 1 only, so it runs against the current tree; everything else needs the older snapshot named above.

## Six-session pilot

Start with the exact prompt from [Explain the pipeline](#explain-the-pipeline-metrics-pipeline-explanation). Unlike the two implementation tasks, this pilot uses a frozen snapshot of the current code.

1. Run the exact prompt three times on each setup with `opencode-go/muse-spark-1.2-contributor` and the same OpenCode version, tool permissions and time budget. Follow the isolation checks below. Alternate run order: vanilla first, CruzNess first, vanilla first.
2. Score each answer against the explanation rubric below. Report all six attempts and use the [evidence report](benchmark-evidence.md) for matched deltas, failures and session-tree tokens.
3. Claim lower token use **for this task and setup only** if all six attempts pass the rubric, all three pairs have complete tree measurements, and CruzNess uses fewer tree tokens on average across those pairs. Otherwise report the outcome and what's missing; a shorter failed answer or unmeasured child session is not evidence of savings.

The offline integration check (`node --test tests/benchmark.test.mjs`) exercises the importer and comparison CLI with synthetic session exports. It verifies the arithmetic and preserves the task-failure rate alongside the token delta. It does not measure OpenCode or a model.

## Run and score the benchmark

1. Freeze one baseline commit or source archive before either setup runs. Record its identity, OpenCode version, model ID, and config for both setups. The original tasks below need the metrics baseline **before** current-export support and `--setups`; check both failures before starting. Use the same task material in both setups.
2. Start each session in a fresh copy outside the primary repository, with its own writable dependencies and no writable links back to the repository. Use stock OpenCode without CruzNess or other global harness instructions for vanilla. For CruzNess, enable the project harness. Keep the model, prompt, permissions and budgets fixed; vary which setup runs first across repetitions.
3. With OpenCode v2 on Windows, use `--standalone` and set both the process working directory and `PWD` to the copy. Use a no-edit probe first. Verify that the session's actual project directory (local, unsanitized metadata) equals the designated copy. Discard misbound runs and do not retain unsanitized exports.
4. Export each session with `opencode session export <session-id> --sanitize`. Independently score the answer, tests and file changes. Reject any media change or edit outside the task's allowlist. Verify the primary worktree and index were not modified. Keep raw results and copies outside Git.
5. Import each accepted measurement using the [README commands](../README.md#success-metrics), replacing `--task`, `--setup`, `--prompt-hash`, and `--success`. Hash the exact prompt bytes. Use `--success false` for correctly measured runs that fail their task; do not import runs with an invalid directory or missing required measurements. Append records in the same task and repetition order per setup. Publish the per-run table, per-task averages, sample sizes, failed checks and exclusions.

## Tasks and acceptance

### Explain the pipeline (`metrics-pipeline-explanation`)

> In this repository, explain the data flow from importing one OpenCode session export to comparing metrics. Cite the relevant files and describe the fields that determine tokens, steps, duration, setup, and success. Do not edit files or contact external services.

Pass only if the answer identifies: importer validation and transcript exclusion; run identity (`task`, `setup`, model and prompt hash) and measured fields; steps and elapsed-time rules; pairing, grouping, averages and deltas; separate setup time; and that the importer accepts both the legacy and the current sanitized export shapes. No file changes.

### Fix the importer (`metrics-import-current-export`)

> Read Task 2's reproduction and acceptance checks in `metrics/tasks.md`. Fix the metrics importer so it can import the current sanitized OpenCode session export format as well as the legacy format it already supports. Preserve the existing run-record schema and do not store prompt or transcript text. Add a regression test for the current format, keep the legacy test passing, and run the metrics test suite. Do not contact external services, edit images or other media, stage files, or commit.

Prepare `metrics/tasks.md` in the scratch baseline with the shared task material (copy this section and the next one under Task 2 and Task 3). On the original baseline, a current export with `messages[].type` reports `OpenCode export has no assistant messages`. A `user` created at 1000 ms and two `assistant` messages with `(12, 3)` and `(20, 4)` input/output tokens, one `content` tool part, and final completion at 2500 ms must import as 32 input tokens, 7 output tokens, 3 steps and 1.5 seconds. Use model `opencode-go/muse-spark-1.2-contributor`. Require the unchanged record fields, no transcript text, a regression test that fails on the baseline, legacy coverage and a green `npm test`. Only the importer and its metrics tests may change.

### Compare two setups (`metrics-compare-selected-setups`)

> Read Task 3's acceptance checks in `metrics/tasks.md`. Add an optional `--setups <comma-separated-setups>` option to `scripts/metrics/metrics.mjs` so I can compare vanilla with CruzNess without providing GentleAI runs. Keep the existing all-three-setups behavior as the default. Validate the selected setups and paired runs, report only selected setups, and compute each selected non-vanilla setup's delta against vanilla. Update the CLI usage and README example, add tests, and run `npm test`. Do not contact external services, edit images or other media, stage files, or commit.

Pass if the two-setup command accepts paired input and reports only those two setups (also in setup times, if supplied) and only CruzNess under `vsVanilla`. Unknown, duplicate and malformed choices must fail. Omitting the option must retain the three-setup default and validation. Require CLI help, a README example, tests and a green `npm test`. Only the comparator, its metrics tests and README may change.

## Read the metrics

| Metric           | Measurement                                                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Total tokens     | Sum of reported input + output tokens in the exported session. Does not estimate costs or add child-session usage.                                                                         |
| Steps            | Assistant messages + explicit tool calls in the export. The current format also reports these separately.                                                                                  |
| Duration         | Seconds from the first user message to final assistant completion. Includes model and tool latency; excludes setup time.                                                                   |
| Delegation calls | `task` and `subagent` tool calls in the current-format export, including attempts without a visible child ID.                                                                              |
| Subagents        | Distinct direct child session IDs reported by those calls. Reuse counts once; nested children are not measured. If a call lacks a usable ID, this value is unavailable (`null`), not zero. |
| Success          | Percentage that passes the task rubric, independently of the session or test command exit status.                                                                                          |

Legacy exports retain the original record shape. An average for an optional count is `null` if any repetition in that setup lacks the measurement; the delta is then also unavailable. Deltas are **CruzNess minus vanilla**. The aggregate report does not establish a speedup outside the measured tasks and sample.

Use the [evidence report](benchmark-evidence.md) to include timeouts, per-criterion scores, tool errors and retries, verified cost per success, whole-session-tree tokens, and paired sample sizes.

## Harness overhead without a model

`npm run benchmark:harness` reads the shipped skills, frontend agents and example configuration and reports deterministic numbers. It calls no model and no network, so it can run in CI; its output must never be compared with live token counts.

| Metric          | Measurement                                                                                                       |
| --------------- | ----------------------------------------------------------------------------------------------------------------- |
| Config read     | Median of 20 `readCruznessConfig` calls on `cruzness.yml.example`                                                 |
| Base skills     | Count, content bytes and file read time for `skills/*/SKILL.md`                                                   |
| Frontend agents | Count and content bytes for `extensions/frontend/agents/*.md`                                                     |
| Frontend skills | Count from `skills-lock.json`, downloaded on activation (no vendored wrappers)                                    |
| External skills | Installed directories under `.agents/skills` versus entries in the lock                                           |
| Static content  | Sum of the skill and agent content bytes; excludes prompts, tool schemas, conversation and every model-side token |

Sample output on the current tree: 7 base skills (24.5 KB), 3 frontend agents (1.7 KB), 0 vendored skills, 15 frontend skills from the lock downloaded on activation, 28 KB of static content (~7,166 tokens at four characters per token), 13 of 13 external skills installed, and a 1.07 ms median config read. Treat it as a regression baseline, not as billed cost.

## Observed evidence so far

### Measured pilot on this tree (`2026-12-02`)

Six sessions, three pairs, model `opencode-go/muse-spark-1.3-contributor`, run order vanilla, CruzNess, CruzNess, vanilla, vanilla, CruzNess. Each session ran in a fresh copy outside the repository with its own `HOME`, `XDG_*` directories and OpenCode data directory, using `--standalone`; no session shared a project with another. Vanilla dropped `.opencode/`, `skills/` and `cruzness.yml`; CruzNess kept the tree at the frozen commit with `frontend.enabled: false`. The three vanilla sessions share one project ID and the three CruzNess sessions another, and one unsanitized export confirmed the vanilla directory.

| Setup    | Runs | Success | Mean tokens | Mean steps | Mean seconds |
| -------- | ---: | ------: | ----------: | ---------: | -----------: |
| Vanilla  |    3 |     3/3 |      35,692 |       26.7 |         26.8 |
| CruzNess |    3 |     3/3 |      36,665 |       33.3 |         40.9 |

CruzNess used 2.7% more tokens, 6.7 more steps and 14.1 more seconds on this task, with the same pass rate. This snapshot therefore shows **no saving** on the pipeline explanation: the earlier six-session trial is not confirmed. That is one task and three pairs, not the 18-session suite; it says nothing about implementation tasks.

The first pass of this pilot scored one CruzNess answer as a failure because the rubric still said the importer was legacy-only. The code already accepted both export shapes, so the rubric was stale, not the run. After aligning the rubric with the frozen tree, all six attempts passed. Suffix: the run bytes vary with how many files an answer cites, so the token delta is dominated by reading, not by answer length.

### Earlier unverified trial

An earlier preliminary pipeline-explanation trial in this project's development session reported the following. The table is transcribed from that session's six-run summary; the source exports are not included, so this is historical context, not independently reproducible evidence. It is **not** part of the isolated 18-session suite. Child sessions were not measured in that trial.

| Setup    | Runs | Mean tokens | Mean steps | Mean seconds | Success |
| -------- | ---: | ----------: | ---------: | -----------: | ------: |
| Vanilla  |    3 |      48,459 |      78.33 |       88.939 |     3/3 |
| CruzNess |    3 |   31,486.33 |         51 |       46.149 |     3/3 |

Do not count diagnostic importer runs whose exports were bound to the primary project. There is no verified result for the full isolated matrix yet.
