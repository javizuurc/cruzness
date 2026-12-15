# Tool-call volume decisions

Issue #18 proposed reducing net tool calls by 20–30% with measurement. The decisions below separate changes supported by current evidence from proposals that need a controlled benchmark or belong upstream.

## Context and method

The baseline was re-captured on this branch with the new CLI:

```text
node scripts/metrics/tool-usage-report.mjs ~/.config/opencode/cruzness/observability/tool-usage.jsonl --inventory .../tool-inventory.jsonl
```

It covers machine-wide telemetry from 2026-12-12 to 2026-12-15: 82 sessions and 1,610 calls.

| Measure                     |                                                                                                                                                              Observed |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------: |
| Top tools                   | shell 447; read 404; grep 158; glob 76; patch 70; execute 61; router_git_diff 56; subagent 55; skill 41; webfetch 33; edit 31; router_verify 30; router_git_status 26 |
| MCP calls                   |                                                                                                                                                                    98 |
| Skill calls                 |                                                                                                                                                                    41 |
| Runs of three or more calls |                                                                                                                                                                   145 |
| Longest run                 |                                                                                                                                                                    26 |
| Average duration            |                                                                                                                                                             ~2,189 ms |
| Inventory                   |                                                                                                    1,168 snapshots; 440 unique tools; average 22.65 tools per session |

Older records lack the newer fields. Therefore, `byCategory` is `unknown` for all 1,610 calls, and `repeatedReads` and `chainedShellCalls` are 0 because `commandSegments` and `targetHash` were not recorded—not because those behaviors did not occur. This is why observability came first.

## Decisions

| #   | Proposal                                                                                    | Decision                       | Evidence and rationale                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Observability first                                                                         | **ADOPT**                      | Implemented in `src/tool-usage.mjs` and `src/tool-inventory.mjs`: coarse intent category, shell `commandSegments`, anonymized `targetHash` (12-character SHA-256 of a path, never the raw path), and `toolCount`. The host payload does not expose `inputBytes`/`outputBytes` (no event type declarations were found under `node_modules/@opencode/plugin`), tokens, turn ID, nested calls executed by an aggregate tool, or task outcome. Tests: `tests/tool-usage.test.mjs`, `tests/tool-inventory.test.mjs`, and `tests/tool-inventory-plugin.test.mjs`. |
| 2   | Explain zero codebase-memory usage                                                          | **TRIAL — explanation found**  | The MCP holds this repository as project `C-Users-javie-Desktop-cruzness`: 799 nodes, 1,661 edges, ready status, active watch (git strategy, 5,000 ms poll), last scan `2026-12-15T19:39:55Z`. Zero usage was not caused by a missing index. Awareness/description bias remains the hypothesis; the new skill references graph tools when available. No agent-level restriction was found in `src/cruzness-config.mjs`.                                                                                                                                     |
| 3   | Re-evaluate Context Mode                                                                    | **TRIAL**                      | Context Mode 2.2.4 is bundled by default in `plugin/index.js`, yet no `ctx_*` calls appear in the 1,610-call baseline. In the pilot both arms used `ctx_search`/`ctx_execute`/`ctx_resume`/`ctx_batch`, so the tools are reachable; their benefit is still unmeasured. Keep and measure rather than stacking more changes.                                                                                                                                                                                                                                  |
| 4–7 | `router_explore`, `router_read_many`, `router_git_context`, full `router_verify` resolution | **REJECT for this repository** | These `router_*` tools are defined in the `opencode-model-router` npm dependency, not CruzNess; these proposals are upstream. Current baseline usage is `router_git_diff` 56, `router_git_status` 26, `router_git_ls_files` 8, `router_git_log` 2, and `router_verify` 30, unlike the earlier issue snapshot. Consolidate only with measurements.                                                                                                                                                                                                           |
| 8   | Soft tool-selection policy                                                                  | **ADOPT**                      | Added as a soft policy table in the new skill. It imposes no hard prohibitions; unavailable tools fall back to `grep`/`read`/`glob`.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 9   | Efficient-exploration skill                                                                 | **ADOPT**                      | Added `skills/efficient-exploration/SKILL.md` with the exploration loop: symbols → outline → targeted fetch → validate. Top-level skills are auto-discovered from `skills/<id>/SKILL.md` by `src/skill-files.mjs`, so no registry refresh is needed.                                                                                                                                                                                                                                                                                                        |
| 10  | Benchmark external alternatives                                                             | **REJECT for now**             | There is no controlled evidence yet. Avoid stacking semantic engines (Serena, Code Review Graph, Code Search Graph, RTK) before the before/after benchmark exists.                                                                                                                                                                                                                                                                                                                                                                                          |

## Controlled pilot (2026-12-15, n=6 per arm)

Design: task 1 (`metrics-pipeline-explanation`, read-only) from `metrics/tasks.md` with the prompt verbatim, model `opencode-go/subq-savant-1.4-free` fixed, six repetitions per arm in alternating order. Arm `before` is `0c4524d` (main, pre-change harness); arm `after` is `e12a90c` (this branch, with the efficient-exploration skill). Every run used a detached worktree with `node_modules` junctioned, an isolated `OPENCODE_CONFIG_DIR` so telemetry could be sliced per run, a minimal `cruzness.yml` (router enabled, no extensions) and `opencode run --standalone --auto --format json`. Exports were imported with `metrics-import.mjs` under one prompt hash; success comes from the task-1 rubric (all six checks required), scored strictly. One `before` run (rep 5) ended with a runner error (exit 1, unknown child session) and counts as a failure even though its text covered the rubric.

| Arm    | Success | Mean steps | Mean root calls | Mean tokens | Mean duration |
| ------ | ------: | ---------: | --------------: | ----------: | ------------: |
| before |     2/6 |       19.5 |             9.2 |      35,778 |       294.9 s |
| after  |     3/6 |       32.8 |            20.8 |      33,647 |       164.7 s |

Whole-session-tree telemetry, `npm run report:tool-usage -- <before.jsonl> <after.jsonl>`:

| Arm    | Calls | Sessions | read | grep | glob | shell | subagent | ctx_* |
| ------ | ----: | -------: | ---: | ---: | ---: | ----: | -------: | ----: |
| before |   245 |       22 |  114 |   24 |   10 |    44 |       14 |    35 |
| after  |   150 |        9 |   93 |   19 |   11 |     3 |        3 |    19 |

Total calls fell from 245 to 150 (-38.8%). Runs of three or more fell from 24 to 13; the longest run rose from 17 to 24.

How to read it:

- **Success gate:** 2/6 to 3/6, no regression in this sample, but six repetitions cannot establish answer quality.
- **Tokens and latency:** mean tokens -6% and mean duration -44%, with tree calls -39%.
- **Aggregation vs real work:** mean root-session tool calls rose from 9.2 to 20.8 while whole-tree calls fell 39%, because the before arm spread much more work across child sessions (22 sessions vs 9). This is exactly the distinction the issue asked telemetry to expose.
- **Cost:** the provider reports `cost: 0` for this free model; no verified USD billing is available, so no cost per success is claimed.
- **Not conclusive:** variance is large (durations ranged from 61 s to 637 s). `repeatedReads` is only comparable from now on because `targetHash` did not exist before. Tasks 2 and 3 of the standard matrix are already implemented in this tree, so they cannot be measured on this baseline; more paired repetitions of task 1 (or the follow-up and reliability suites) are the remaining path.

## Acceptance status

| Criterion                                              | Status                         | Evidence                                                                                                                                                                                                           |
| ------------------------------------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Telemetry distinguishes reduced work from aggregation  | **PARTIAL**                    | New category, `aggregationShare`, and `targetHash` fields exist. Nested aggregate calls remain invisible because of the host payload gap.                                                                          |
| Controlled before/after benchmark on the same task set | **PILOT RUN**                  | Twelve sessions (task 1 x 6 repetitions x before/after) with success, tokens, duration, root calls and whole-tree telemetry; see the pilot section. Not conclusive at n=6; more tasks and repetitions are pending. |
| Decision documented per candidate                      | **DONE**                       | Every issue item has a decision above.                                                                                                                                                                             |
| No regression in task success                          | **No regression in the pilot** | Rubric success 2/6 to 3/6, mean tokens -6%, mean duration -44%, tree calls -39%. Existing suites still pass; n=6 cannot establish answer quality.                                                                  |
| Codebase-memory reason or measured improvement         | **DONE**                       | The index exists and is watched; awareness is the remaining hypothesis.                                                                                                                                            |
