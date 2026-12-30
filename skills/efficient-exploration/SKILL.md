---
name: efficient-exploration
description: "Trigger: efficient code exploration, targeted code reading, repository exploration. Find implementation quickly with intent-based tool selection."
license: Apache-2.0
metadata:
  author: gentleman-programming
  version: "1.1"
---

## Activation Contract

Use this skill when investigating an unfamiliar codebase or locating the implementation of a feature.

## Hard Rules

- Prefer the smallest useful evidence: discover symbols, outline the file, then fetch only the implementation needed to answer the question.
- Treat tool selection as a soft intent-based preference, not a prohibition. Skip unavailable tools gracefully; fall back to grep, read, and glob.
- Do not force Codebase Memory on simple tasks (one known file, exact literal, git status) and never run the same search through several tools.
- Only the main agent may mutate the graph (`index_repository`, `manage_adr`, `ingest_traces`, `delete_project`). Read-only agents use queries only.

## Graph Readiness (managed by CruzNess)

CruzNess resolves the project root and creates or verifies the Codebase Memory index before structural exploration; its system prompt names the ready project. Do not call `list_projects`, `index_status`, `index_repository` or `check_index_coverage` unless CruzNess reports that indexing failed or the user asks for coverage diagnostics. If the graph is missing, stale, or belongs to another checkout, read the source instead of relying on it. On a connection failure CruzNess switches the session to `grep`/`glob`/`read`; do not retry indexing.

## Intent → Tool

| Intent                             | Preferred tool                                                     | Fallback                                    |
| ---------------------------------- | ------------------------------------------------------------------ | ------------------------------------------- |
| Find exact text                    | grep                                                               | Search available files                      |
| Inspect a known file               | read                                                               | —                                           |
| Inspect many files or ranges       | Batch reads                                                        | Separate targeted reads                     |
| Discover graph schema/capabilities | `get_graph_schema` when needed                                     | This table                                  |
| Architecture, layers, entry points | `get_architecture`                                                 | glob + targeted reads                       |
| Find symbols by name or pattern    | `search_graph`                                                     | grep / glob                                 |
| Declarations in a file             | `get_file_outline`                                                 | Focused read                                |
| Implementation of a symbol         | `get_code_snippet`                                                 | read                                        |
| Callers, callees, data flow        | `trace_path`                                                       | grep + targeted reads                       |
| Impact of a change                 | `detect_changes`                                                   | grep + targeted reads                       |
| Multi-hop structural query         | `query_graph`                                                      | Smaller graph queries + source reads        |
| Coverage / freshness of the graph  | `check_index_coverage`, `index_status` (on demand)                 | Verify by reading the source                |
| Understand a feature or call flow  | explore subagent, or `router_explore` when the harness provides it | Symbol search, then targeted reads          |
| Check repository state             | `router_git_context` when available, else `router_git_status`      | `git status` / `git diff` through the shell |
| Verify a subagent's finished work  | `router_verify` with the delegation's `vrf_` handle                | Re-run the relevant check yourself          |

Tool names vary by session, so use only available tools.

## Execution Steps

1. Trust the readiness notice from CruzNess for structural exploration; otherwise go straight to grep/glob for literal or path lookups.
2. Pick one tool from the table for the intent; use `get_graph_schema` only when the graph schema is unclear.
3. Fetch only the needed implementation using `get_code_snippet` or `read`, and follow callers/callees with `trace_path` when needed. Verify coverage before trusting the graph; read the source to fill gaps.
4. For feature understanding, prefer the `explore` subagent or `router_explore` when available; otherwise follow relevant symbols and references manually.
5. Validate conclusions or changes by running the relevant targeted check. Use `router_verify` only to verify a subagent delegation that returned a `vrf_` handle; it does not validate code.

## Output Contract

Report the relevant symbols and files, concise findings, and any validation performed. Distinguish evidence from inference, and mention when coverage gaps forced source reads.

## References

- `skills/skill-creator/SKILL.md` — project conventions for authoring skills.
