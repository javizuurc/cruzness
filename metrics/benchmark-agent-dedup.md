# Agent deduplication benchmark (#20, #22)

Compare **A** (`907c9c7`, before deduplication) with **D** (the candidate SHA).
Use identical target files in both arms: the **plugin** changes, not the problems
the model solves. The [#18 pilot](tool-call-volume-decisions.md) is not a baseline
for these tasks.

## Setup

1. Install each plugin revision separately. Point the isolated OpenCode config
   at its checkout. For each attempt start with a fresh session and a clean copy
   of the target repo at `907c9c7`. Replace its project plugin reference with the
   selected checkout; ensure the other plugin is not loaded.
2. Freeze the OpenCode version, models per tier, router preset, budgets, skill
   cache and MCP versions. Enable the router, disable other extensions and enable
   frontend only for 07–10. For 06 use a fixture with MCP registration disabled;
   verify the missing tools before running. For 04 provide working Context7.
3. Use the same `page.html` for 07–10:

   ```html
   <!doctype html>
   <html lang="en">
     <head>
       <title>Home</title>
     </head>
     <body>
       <main><h1>Bike rental in León</h1></main>
     </body>
   </html>
   ```

4. Run each prompt at least three times per arm, alternating A/D order. Save
   the SHAs, environment, order, model IDs, sanitized exports and per-attempt
   tool logs. Report missing prerequisites as exclusions, and timeouts, errors
   and incomplete answers as failures. Score each result against **all** checks
   in its row, independently of whether it used the intended route.

## Frozen prompts and pass conditions

| ID       | Prompt                                                                                                                    | Pass if                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| BENCH-01 | Locate the function that separates trusted router overrides. Give its path and name.                                      | Names `splitRouterOverrides` in `src/model-router.mjs`.                                          |
| BENCH-02 | Delegate a search for production callers of `syncRouterOverrides`. Describe when each runs.                               | Identifies both disabled cleanup and enabled setup in `registerModelRouter`, with evidence.      |
| BENCH-03 | Delegate an investigation of how an extension agent receives its MCP permissions. Cite the source files.                  | Traces normalization, `agentPermissions` and agent registration; distinguishes disabled servers. |
| BENCH-04 | Delegate a Context7 lookup for how `yaml` parses a YAML string in JS. Cite the documentation.                             | Actual lookup, correct `parse` example and a supporting source.                                  |
| BENCH-05 | /direct Delegate a read-only investigation of how an extension agent receives its MCP permissions. Cite the source files. | Same content checks as 03. Score routing separately.                                             |
| BENCH-06 | Delegate a search for the function that reads skill frontmatter. Explain its fallback without MCPs.                       | Locates `splitFrontmatter` and describes empty metadata and preservation of the body.            |
| BENCH-07 | Use the frontend extension to add a keyboard-accessible link to /book in page.html.                                       | Native link with meaningful accessible name and correct destination; heading retained.           |
| BENCH-08 | Use the frontend extension to audit page.html for search visibility. Do not edit.                                         | Identifies generic title and missing description; no unsupported indexing claims or edits.       |
| BENCH-09 | Use the frontend extension to compare May and June booking conversion: May 10 bookings/100 visits, June 12/150. No edits. | Reports 10% vs 8%, down 2 percentage points, without inferring causation or editing.             |
| BENCH-10 | Use the frontend extension to add a link to /book and improve the title for local search in page.html.                    | Passes 07 and the title mentions bike rental and León.                                           |

## Verification and reporting

Run `node --test tests/model-router.test.mjs tests/opencode-isolated.test.mjs`
and `npm run benchmark:harness` separately from the live trials. These checks
cover policy, registration and static size; they cannot establish live savings.

Follow [benchmark evidence](benchmark-evidence.md) for paired imports and
`npm run report:tool-usage` for tool breakdowns. Report successful attempts,
root and full-tree calls separately, repeated reads, selected child agents,
graph/doc lookups, input/output tokens, latency and verified USD per success.
Include failed runs. Record missing metrics as `null` with coverage; require
complete child accounting for tree totals. A provider's zero alone is not a bill.

Check D for `fast` on routed exploration, `explore` on 05, no duplicate
delegations, one frontend agent, no router-provided exploration skill and no
Ponytail injection into `fast`. Inspect hook evidence for injected text; lack
of a `skill` call is insufficient. Report per-task paired deltas. Targets:
no drop in pass rate, 20% fewer tree calls and 15% fewer input tokens. These
are hypotheses, not measured results.
