# PRD: Cruzness

**Version**: 0.1
**Date**: 2026-11-17
**Author**: TBD
**Status**: Draft

---

## 1. Overview

### 1.1 Problem Statement

Setting up OpenCode independently in each repository repeats configuration work and makes agents, plugins, and tools harder to keep consistent. CruzNess centralizes that setup in an installable OpenCode npm plugin while keeping project-specific preferences local.

### 1.2 Solution Summary

A minimal npm package for OpenCode: shared agents, skills, MCPs, and a plugin that consumes project preferences from CruzNess-owned YAML.

### 1.3 Goals

- **Primary**: Make it straightforward to adopt a documented OpenCode setup in a new project.
- **Secondary**: Keep the baseline consistent across projects while allowing optional integrations.
- Keep per-project CruzNess preferences in `cruzness.yml`.

### 1.4 Non-Goals

Out of v1, per scope decision (opencode only):

- Profiles and advanced customization.
- Multi-IDE support.

---

## 2. Requirements

### 2.1 Functional Requirements

#### P0 (Must Have)

| ID     | Requirement                             | Acceptance Criteria                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------ | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-001 | Installable OpenCode npm plugin         | Installing the package globally or adding it to a project config loads its server and TUI parts without copying source files                                                                                                                                                                                                                                                                                                        |
| FR-002 | Plugin resources shipped in npm package | The packed npm artifact contains runtime code, skills, and extension assets needed by the plugin                                                                                                                                                                                                                                                                                                                                    |
| FR-003 | Base agents shipped with the plugin     | Each documented agent is invokable from opencode and its purpose is described in one line                                                                                                                                                                                                                                                                                                                                           |
| FR-004 | Project preferences in `cruzness.yml`   | The OpenCode plugin reads the local YAML; `chats.notifications: true` notifies on successful task completion, `false` suppresses it, `chats.delete_days` prunes sessions older than N days (pinned preserved, `null` disables it), `chats.telemetry` (`off`/`basic`/`advanced`) enables local telemetry with its own `chats.telemetry_days` retention independent from chat pruning, and the tracked `.example` provides a template |

#### P1 (Should Have)

Out of scope for v1. TBD.

#### P2 (Nice to Have)

Out of scope for v1. TBD.

### 2.2 Non-Functional Requirements

| Category    | Requirement                                              | Target                                                                   |
| ----------- | -------------------------------------------------------- | ------------------------------------------------------------------------ |
| Performance | Make the harness overhead on reference tasks visible     | Report tokens, steps, and execution time alongside task success          |
| Portability | Plugin installs globally or per project                  | npm package loads in OpenCode; each project reads its own `cruzness.yml` |
| Reliability | Shipped OpenCode config, plugin, and agents load cleanly | No load errors in opencode                                               |

---

## 3. Constraints

- Must integrate with opencode only in v1.
- Must run wherever opencode runs.
- OpenCode plugin code must use the supported OpenCode plugin API.
- Node.js and npm provide the YAML configuration reader and its dependency.

---

## 4. Success Metrics

Verify adoption by following the README from a fresh checkout and checking that the documented setup loads without manual fixes. Use the [benchmark guide](metrics/benchmark.md) to compare vanilla, GentleAI, and CruzNess on the same tasks, repository snapshot, model, and run conditions. Report task success, steps, input-plus-output tokens, and execution time across three repetitions per setup. Measure setup time separately when included. Use these measurements to spot regressions and explain trade-offs; lower token use, shorter runs, and lower billed cost are not product promises.

---

## 5. Risks

| Risk                                                 | Likelihood | Impact | Mitigation                                                                          |
| ---------------------------------------------------- | ---------- | ------ | ----------------------------------------------------------------------------------- |
| Scope creep (adding skills/MCPs before v1 lands)     | Medium     | Medium | Keep runtime behavior in OpenCode; defer unimplemented integrations explicitly      |
| Harness overhead grows unnoticed                     | Medium     | Medium | Compare matched reference runs and report resource use alongside task success       |
| opencode drift (upstream changes break the baseline) | Medium     | Medium | Pin the supported opencode version in the [README](README.md); re-verify on upgrade |
| Measurement noise (model output varies run to run)   | Medium     | Low    | Repeat the reference task 3 times and compare averages                              |

---

## 6. Timeline

| Milestone | Description                                | Target Date |
| --------- | ------------------------------------------ | ----------- |
| M1        | v1 scope frozen                            | TBD         |
| M2        | Baseline ships (FR-001..FR-003 verifiable) | TBD         |
