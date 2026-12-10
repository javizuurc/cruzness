---
name: Release Checklist
description: Evidence-based checklist to prepare, verify, and roll back a deployment without guessing the current state.
---

# Release Checklist

A release is a state change with a way back. Fill this in before advising,
using only evidence you actually have.

## 1. Identify the artifact and the target

- Version, commit, or image digest being released, and where it was built.
- Target project, application, environment, and URL.
- What is running there now: recorded version, deployment ID, and timestamp.

If the target or the artifact is unknown, stop and ask. Do not infer it from a
branch name.

## 2. Check the gates before deploying

- The CI run for that exact commit is green, and you know which jobs gated it.
- Tests and migrations were run (or explicitly skipped with a reason).
- Configuration and environment changes are applied _before_ the new version
  needs them.
- No secret is committed; new variables are named, not printed.

## 3. Record the way back

- Previous version or image digest that would be restored.
- Exact rollback command or pipeline step, and who can run it.
- For destructive migrations: backup or forward-only decision written down.

Without a rollback target the release is not ready, only the deploy is.

## 4. Verify after the change

- Health endpoint, version endpoint, or a smoke request returns the new build.
- Startup logs show no crash loop, missing variable, or migration error.
- Errors, latency, and saturation are compared against the pre-release values.
- The deployment record shows success, not just "started".

## 5. Decide and report

| Field        | Value                               |
| ------------ | ----------------------------------- |
| Released     | version / digest                    |
| Target       | project / application / environment |
| Verified     | checks with their result            |
| Not verified | gap and why                         |
| Rollback     | target and exact step               |

Roll back when the health signals regress and the cause is not obvious within
the agreed window. Report the decision and evidence, not just the outcome.
