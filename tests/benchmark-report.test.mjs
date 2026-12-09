import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../scripts/metrics/benchmark-report.mjs", import.meta.url));
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "benchmark-evidence-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const save = async (name, value) => {
    await writeFile(join(dir, name), typeof value === "string" ? value : JSON.stringify(value));
    return name;
  };
  const report = async (value, args = []) => {
    await save("attempts.json", value);
    return spawnSync(process.execPath, [cli, "attempts.json", ...args], {
      cwd: dir,
      encoding: "utf8",
    });
  };
  return { save, report };
}

const attempt = (setup, repetition, props = {}) => ({
  task: "fix",
  setup,
  repetition,
  model: "provider/model",
  promptHash: "sha256:example",
  status: "completed",
  measurements: { tokens: 40, steps: 4, durationSeconds: 10 },
  rubric: { behavior: true, tests: true },
  ...props,
});
const manifest = (...attempts) => ({ criteria: { fix: ["behavior", "tests"] }, attempts });

test("records acceptance per criterion and reports unmeasured outcomes without pairing them", async (t) => {
  const { report } = await fixture(t);
  const input = manifest(
    attempt("vanilla", 1, { verifiedCostUsd: 0.3 }),
    attempt("cruzness", 1, {
      rubric: { behavior: false },
      measurements: { tokens: 30, steps: 3, durationSeconds: 8 },
      verifiedCostUsd: 0.1,
    }),
    attempt("vanilla", 2, { status: "timeout", verifiedCostUsd: 0.2 }),
    attempt("cruzness", 2, { verifiedCostUsd: 0.3 }),
    attempt("vanilla", 3, { status: "runner-error", verifiedCostUsd: 0 }),
    attempt("cruzness", 3, { status: "invalid" }),
    attempt("vanilla", 4, { rubric: { behavior: true }, verifiedCostUsd: 0 }),
  );
  const result = await report(input);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const { tasks } = JSON.parse(result.stdout);
  const { attempts, setups, pairs, paired } = tasks.fix;
  assert.deepEqual(attempts[1].rubric, {
    results: { behavior: false, tests: null },
    passed: 0,
    failed: 1,
    unknown: 1,
  });
  assert.deepEqual(setups.vanilla.outcomes, {
    passed: 1,
    failed: 0,
    unscored: 1,
    timeout: 1,
    "runner-error": 1,
    invalid: 0,
  });
  assert.deepEqual(setups.cruzness.criteria.tests, { passed: 1, failed: 0, unknown: 1 });
  assert.equal(
    setups.vanilla.costPerSuccessUsd,
    null,
    "unknown rubric would distort the denominator",
  );
  assert.equal(setups.cruzness.costPerSuccessUsd, null, "invalid attempt has no verified cost");
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].repetition, 1);
  assert.equal(pairs[0].delta.durationSeconds, -2);
  assert.deepEqual(paired.durationSeconds, { count: 1, meanDelta: -2 });
  assert.deepEqual(paired.sessionTreeTokens, { count: 0, meanDelta: null });
  assert.equal(attempts[2].measurements, null);
  assert.equal(attempts[2].rubric, null);

  input.attempts.pop();
  input.attempts.at(-1).verifiedCostUsd = 0.1;
  const priced = JSON.parse((await report(input)).stdout).tasks.fix.setups;
  assert.equal(priced.vanilla.costPerSuccessUsd, 0.5);
  assert.equal(priced.cruzness.costPerSuccessUsd, 0.5);
});

test("counts failed tools, trusts only observed retries and deduplicates a complete nested export tree", async (t) => {
  const { save, report } = await fixture(t);
  const session = (id, parentID, input, content = []) => ({
    info: { id, parentID },
    messages: [
      {
        type: "assistant",
        cost: 0,
        tokens: { input, output: 3, reasoning: 2, cache: { read: 5, write: 1 } },
        content,
      },
    ],
  });
  const root = await save(
    "root.json",
    session("ses_root", undefined, 10, [
      { type: "tool", name: "read", state: { status: "error", error: "secret error text" } },
      { type: "tool", name: "read", state: { status: "completed" } },
      { type: "tool", name: "subagent", state: { status: "completed" } },
    ]),
  );
  const child = await save("child.json", session("ses_child", "ses_root", 8));
  const leaf = await save("leaf.json", session("ses_leaf", "ses_child", 1));
  const input = manifest(
    attempt("vanilla", 1, {
      sessionExport: root,
      sessionTree: { complete: true, children: [child, leaf, child] },
      observedToolRetries: 1,
    }),
    attempt("cruzness", 1, {
      sessionExport: root,
      sessionTree: { complete: false, children: [child] },
    }),
    attempt("vanilla", 2, {
      sessionExport: root,
      sessionTree: { complete: true, children: [leaf] },
    }),
  );
  const result = await report(input);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /secret error text|ses_root|ses_leaf|root\.json/);
  const { attempts, setups } = JSON.parse(result.stdout).tasks.fix;
  assert.deepEqual(
    attempts.map((r) => r.measurements.toolErrors),
    [1, 1, 1],
  );
  assert.deepEqual(
    attempts.map((r) => r.measurements.toolRetries),
    [1, null, null],
  );
  assert.deepEqual(
    attempts.map((r) => r.measurements.sessionTreeTokens),
    [52, null, null],
  );
  assert.equal(setups.vanilla.costPerSuccessUsd, null, "unverified export cost is ignored");
});

test("rejects duplicate attempts and conflicting pairing identity", async (t) => {
  const { report } = await fixture(t);
  for (const [records, error] of [
    [[attempt("vanilla", 1), attempt("vanilla", 1)], /duplicate/i],
    [[attempt("vanilla", 1), attempt("cruzness", 1, { model: "other/model" })], /model or prompt/i],
  ]) {
    const result = await report(manifest(...records));
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, error);
  }
});

test("reports tool usage from standalone exports without exposing export data or requiring pairs", async (t) => {
  const { save, report } = await fixture(t);
  const sessionExport = await save("session.json", {
    info: { id: "ses_private" },
    messages: [
      {
        type: "assistant",
        agent: "build",
        content: [
          {
            type: "tool",
            tool: "filesystem_read",
            state: {
              status: "completed",
              time: { start: 100, end: 145 },
              input: { path: "secret/path" },
              output: "secret output",
            },
          },
          { type: "tool", tool: "shell", state: { status: "error", error: "secret error" } },
          { type: "tool", tool: "codemode", state: { status: "running" } },
          {
            type: "tool",
            name: "browser_search",
            state: { status: "completed" },
            time: { created: 10, ran: 20, completed: 50 },
          },
        ],
      },
    ],
  });
  const result = await report({
    attempts: [
      {
        task: "docs",
        setup: "cruzness",
        repetition: 1,
        model: "provider/model",
        promptHash: "sha256:example",
        sessionExport,
      },
    ],
  });
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /ses_private|secret|path|output/);
  const reportJSON = JSON.parse(result.stdout);
  assert.equal(reportJSON.tasks.docs.pairs.length, 0);
  assert.equal(reportJSON.tasks.docs.attempts[0].outcome, "unscored");
  assert.deepEqual(reportJSON.tasks.docs.tools, [
    {
      name: "filesystem_read",
      server: null,
      agent: "build",
      calls: 1,
      completed: 1,
      failed: 0,
      unknown: 0,
      sessions: 1,
      availableSessions: null,
      observedSessions: null,
      useRate: null,
      meanDurationMs: 45,
      tasks: ["docs"],
      models: ["provider/model"],
      setups: ["cruzness"],
    },
    {
      name: "shell",
      server: null,
      agent: "build",
      calls: 1,
      completed: 0,
      failed: 1,
      unknown: 0,
      sessions: 1,
      availableSessions: null,
      observedSessions: null,
      useRate: null,
      meanDurationMs: null,
      tasks: ["docs"],
      models: ["provider/model"],
      setups: ["cruzness"],
    },
    {
      name: "codemode",
      server: null,
      agent: "build",
      calls: 1,
      completed: 0,
      failed: 0,
      unknown: 1,
      sessions: 1,
      availableSessions: null,
      observedSessions: null,
      useRate: null,
      meanDurationMs: null,
      tasks: ["docs"],
      models: ["provider/model"],
      setups: ["cruzness"],
    },
    {
      name: "browser_search",
      server: null,
      agent: "build",
      calls: 1,
      completed: 1,
      failed: 0,
      unknown: 0,
      sessions: 1,
      availableSessions: null,
      observedSessions: null,
      useRate: null,
      meanDurationMs: 30,
      tasks: ["docs"],
      models: ["provider/model"],
      setups: ["cruzness"],
    },
  ]);
  assert.match(reportJSON.tasks.docs.toolCoverage[0], /internal Code Mode calls unavailable/);
  const filtered = await report(
    {
      attempts: [
        ["docs", "cruzness", 1, "provider/model", sessionExport],
        ["tests", "cruzness", 1, "provider/model", sessionExport],
      ].map(([task, setup, repetition, model, sessionExport]) => ({
        task,
        setup,
        repetition,
        model,
        promptHash: "sha256:example",
        sessionExport,
      })),
    },
    ["--task", "docs", "--model", "provider/model", "--agent", "build"],
  );
  assert.equal(filtered.status, 0, filtered.stderr);
  assert.deepEqual(Object.keys(JSON.parse(filtered.stdout).tasks), ["docs"]);
});

test("joins context-hook availability by session and reports use rates only with matching evidence", async (t) => {
  const { save, report } = await fixture(t);
  const sessionExport = await save("session.json", {
    info: { id: "ses_join" },
    messages: [
      {
        type: "assistant",
        agent: "build",
        content: [{ type: "tool", tool: "read", state: { status: "completed" } }],
      },
    ],
  });
  const toolInventory = await save(
    "tool-inventory.jsonl",
    `${JSON.stringify({
      source: "session.context",
      sessionID: "ses_join",
      agent: "build",
      tools: ["read", "write"],
    })}\n`,
  );
  const result = await report({
    toolInventory,
    attempts: [
      {
        task: "fix",
        setup: "cruzness",
        repetition: 1,
        model: "provider/model",
        promptHash: "sha256:example",
        sessionExport,
      },
    ],
  });
  assert.equal(result.status, 0, result.stderr);
  const { tools, toolAvailability } = JSON.parse(result.stdout).tasks.fix;
  assert.deepEqual(
    tools.map(({ name, sessions, availableSessions, observedSessions, useRate }) => ({
      name,
      sessions,
      availableSessions,
      observedSessions,
      useRate,
    })),
    [
      { name: "read", sessions: 1, availableSessions: 1, observedSessions: 1, useRate: 1 },
      { name: "write", sessions: 0, availableSessions: 1, observedSessions: 1, useRate: 0 },
    ],
  );
  assert.equal(toolAvailability.enabled, true);
  assert.deepEqual(toolAvailability.sessionsObserved, 1);
});
