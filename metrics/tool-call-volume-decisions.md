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

## Controlled pilot (2026-12-15)

Design: task 1 (`metrics-pipeline-explanation`, read-only) from `metrics/tasks.md` with the prompt verbatim, model `opencode-go/subq-savant-1.4-free` fixed, three repetitions per arm in alternating order. Arm `before` is `0c4524d` (main, pre-change harness); arm `after` is `e12a90c` (this branch, with the efficient-exploration skill). Every run used a detached worktree with `node_modules` junctioned, an isolated `OPENCODE_CONFIG_DIR` so telemetry could be sliced per run, a minimal `cruzness.yml` (router enabled, no extensions) and `opencode run --standalone --auto --format json`. Exports were imported with `metrics-import.mjs` under one prompt hash; success comes from the task-1 rubric (all six checks required).

| Rep | Arm    | Success | Steps | Root tool calls | Tokens (in+out) | Duration (s) |
| --- | ------ | ------- | ----: | --------------: | --------------: | -----------: |
| 1   | before | yes     |    48 |              26 |          90,080 |        636.8 |
| 2   | before | no      |    11 |               5 |          22,649 |        128.2 |
| 3   | before | no      |    13 |               6 |          28,709 |        369.8 |
| 1   | after  | yes     |    18 |              10 |          31,741 |        186.1 |
| 2   | after  | no      |    21 |              10 |          26,149 |        220.9 |
| 3   | after  | yes     |    57 |              43 |          62,107 |        263.1 |

| Arm    | Success | Mean steps | Mean root calls | Mean tokens | Mean duration |
| ------ | ------: | ---------: | --------------: | ----------: | ------------: |
| before |     1/3 |       24.0 |            12.3 |      47,146 |       378.3 s |
| after  |     2/3 |       32.0 |            21.0 |      39,999 |       223.4 s |

Whole-session-tree telemetry, `npm run report:tool-usage -- <before.jsonl> <after.jsonl>`:

| Arm    | Calls | Sessions | read | shell | grep | glob | subagent | ctx_* |
| ------ | ----: | -------: | ---: | ----: | ---: | ---: | -------: | ----: |
| before |   173 |       12 |   79 |    42 |   13 |    7 |        8 |    22 |
| after  |    80 |        5 |   41 |     0 |    9 |   10 |        2 |    17 |

Total calls fell from 173 to 80 (-53.8%). Runs of three or more fell from 16 to 7 and the longest run from 17 to 9.

How to read it:

- **Success gate:** 1/3 to 2/3, no regression in this sample, but three repetitions cannot establish answer quality.
- **Tokens and latency:** mean tokens -15% and mean duration -41%, with tree calls -54%.
- **Aggregation vs real work:** root-session tool calls rose from 37 to 63 (+71%) while whole-tree calls fell 54%, because the before arm did much more work in child sessions (12 sessions vs 5). This is exactly the distinction the issue asked telemetry to expose.
- **Cost:** the provider reports `cost: 0` for this free model; no verified USD billing is available, so no cost per success is claimed.
- **Not conclusive:** variance is large (before rep 1 took 636.8 s vs 128.2 s for rep 2). `repeatedReads` (10 in after) is only comparable from now on because `targetHash` did not exist before. The full matrix (3 tasks x 3 repetitions x 2 setups) remains to be run.

## Acceptance status

| Criterion                                              | Status                         | Evidence                                                                                                                                                                                            |
| ------------------------------------------------------ | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Telemetry distinguishes reduced work from aggregation  | **PARTIAL**                    | New category, `aggregationShare`, and `targetHash` fields exist. Nested aggregate calls remain invisible because of the host payload gap.                                                           |
| Controlled before/after benchmark on the same task set | **PILOT RUN**                  | Six sessions (task 1 x 3 repetitions x before/after) with success, tokens, duration, root calls and whole-tree telemetry; see the pilot section. Not conclusive at n=3; the full matrix is pending. |
| Decision documented per candidate                      | **DONE**                       | Every issue item has a decision above.                                                                                                                                                              |
| No regression in task success                          | **No regression in the pilot** | Rubric success 1/3 to 2/3, mean tokens -15%, mean duration -41%, tree calls -54%. Existing suites still pass; n=3 cannot establish answer quality.                                                  |
| Codebase-memory reason or measured improvement         | **DONE**                       | The index exists and is watched; awareness is the remaining hypothesis.                                                                                                                             |
