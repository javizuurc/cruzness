---
name: efficient-exploration
description: "Trigger: efficient code exploration, targeted code reading, repository exploration. Find implementation quickly with intent-based tool selection."
license: Apache-2.0
metadata:
  author: gentleman-programming
  version: "1.0"
---

## Activation Contract

Use this skill when investigating an unfamiliar codebase or locating the implementation of a feature.

## Hard Rules

- Prefer the smallest useful evidence: discover symbols, outline the file, then fetch only the implementation needed to answer the question.
- Treat tool selection as a soft intent-based preference, not a prohibition. Skip unavailable tools gracefully; fall back to grep, read, and glob.
- When available, use codebase-memory MCP tools such as `search_graph`, `get_file_outline`, `get_code_snippet`, and `trace_path`.

## Decision Gates

| Intent                            | Preferred tool                                                     | Fallback                                    |
| --------------------------------- | ------------------------------------------------------------------ | ------------------------------------------- |
| Find exact text                   | grep                                                               | Search available files                      |
| Inspect a known file              | read                                                               | —                                           |
| Inspect many files or ranges      | Batch reads                                                        | Separate targeted reads                     |
| Understand a feature or call flow | explore subagent, or `router_explore` when the harness provides it | Symbol search, then targeted reads          |
| Check repository state            | `router_git_context` when available, else `router_git_status`      | `git status` / `git diff` through the shell |
| Verify a subagent's finished work | `router_verify` with the delegation's `vrf_` handle                | Re-run the relevant check yourself          |

Use a single grep directly when it answers the question; do not force it through MCP. Tool names vary by session, so use only available tools.

## Execution Steps

1. Discover relevant symbols with `search_graph` when available; otherwise use grep or glob to locate likely files and symbols.
2. Outline promising files with `get_file_outline` when available; otherwise inspect file structure with a focused read.
3. Fetch only the needed implementation using `get_code_snippet` or `read`. Use `trace_path` to follow callers or callees when needed.
4. For feature understanding, prefer the `explore` subagent or `router_explore` when available; otherwise follow relevant symbols and references manually.
5. Validate conclusions or changes by running the relevant targeted check. Use `router_verify` only to verify a subagent delegation that returned a `vrf_` handle; it does not validate code.

## Output Contract

Report the relevant symbols and files, concise findings, and any validation performed. Distinguish evidence from inference.

## References

- `skills/skill-creator/SKILL.md` — project conventions for authoring skills.
