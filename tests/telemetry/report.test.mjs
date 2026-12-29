import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { observabilityDirectory } from "../../src/telemetry/storage.mjs";
import {
  clearTelemetry,
  exportRecords,
  loadTelemetry,
  parsePeriod,
  summarize,
} from "../../src/telemetry/report.mjs";

const PROJECT = "p_aaaaaaaaaaaa";
const OTHER = "p_bbbbbbbbbbbb";
const SESSION = "s_cccccccccccc";

async function scratch(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "cruzness-telemetry-report-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { environment: { OPENCODE_CONFIG_DIR: directory } };
}

async function writeRecords(environment, name, records) {
  const directory = observabilityDirectory(environment);
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, name),
    `${records.map((record) => JSON.stringify(record)).join("\n")}\n`,
  );
}

function seed(toolOverrides = {}) {
  const base = { v: 1, at: "2026-12-18T10:00:00.000Z", project: PROJECT, session: SESSION };
  return [
    {
      ...base,
      type: "tool",
      agent: "fast",
      tool: "read",
      category: "file-explore",
      status: "success",
      durationMs: 100,
      ...toolOverrides,
    },
    {
      ...base,
      type: "tool",
      agent: "fast",
      tool: "grep",
      category: "file-explore",
      status: "success",
      durationMs: 300,
    },
    {
      ...base,
      type: "tool",
      agent: "fast",
      tool: "read",
      category: "file-explore",
      status: "error",
      durationMs: 200,
    },
    {
      ...base,
      type: "session",
      agent: "fast",
      model: "provider/model",
      toolCount: 10,
    },
    {
      ...base,
      type: "model",
      agent: "fast",
      model: "provider/model",
      input: 1000,
      output: 100,
      cacheRead: 500,
      cost: 0.5,
      currency: "USD",
    },
    {
      ...base,
      type: "model",
      agent: "fast",
      model: "provider/model",
      input: 500,
      output: 50,
      cost: 0.25,
      currency: "USD",
    },
    {
      ...base,
      type: "model",
      agent: "fast",
      model: "provider/model",
      cost: 9.99,
    },
  ];
}

test("summarizes usage, agent x model, tokens and cost without inventing values", async (t) => {
  const { environment } = await scratch(t);
  const usage = [
    ...seed(),
    {
      v: 1,
      type: "tool",
      at: "2026-12-18T10:00:00.000Z",
      project: OTHER,
      session: SESSION,
      agent: "fast",
      tool: "read",
      category: "file-explore",
      status: "success",
      durationMs: 100,
    },
  ];
  const events = [
    {
      v: 1,
      type: "tool",
      at: "2026-12-18T10:00:00.000Z",
      project: PROJECT,
      session: SESSION,
      tool: "read",
      target: "t_111111111111",
    },
    {
      v: 1,
      type: "tool",
      at: "2026-12-18T10:01:00.000Z",
      project: PROJECT,
      session: SESSION,
      tool: "read",
      target: "t_111111111111",
    },
    {
      v: 1,
      type: "inventory",
      at: "2026-12-18T10:02:00.000Z",
      project: PROJECT,
      session: SESSION,
      agent: "fast",
      model: "provider/model",
      tools: ["read", "grep", "bash"],
      toolCount: 3,
    },
  ];
  await writeRecords(environment, "telemetry-usage-2026-12-18.jsonl", usage);
  await writeRecords(environment, "telemetry-events-2026-12-18.jsonl", events);

  const loaded = await loadTelemetry(environment, { project: PROJECT });
  assert.equal(loaded.records.length, 10);
  const summary = summarize(loaded.records, { label: "test" });

  assert.equal(summary.sessions, 1);
  assert.equal(summary.activeDays, 1);
  assert.equal(summary.tools.calls, 3);
  assert.equal(summary.tools.failures, 1);
  assert.equal(summary.tools.p95DurationMs, 300);
  assert.equal(summary.byTool.find((entry) => entry.tool === "read").calls, 2);
  assert.equal(summary.byTool.find((entry) => entry.tool === "read").errorRate, 0.5);
  assert.deepEqual(summary.byToolDaily, [
    { day: "2026-12-18", tool: "read", calls: 2, errors: 1, errorRate: 0.5 },
    { day: "2026-12-18", tool: "grep", calls: 1, errors: 0, errorRate: 0 },
  ]);

  const pair = summary.agentModels.find(
    (entry) => entry.agent === "fast" && entry.model === "provider/model",
  );
  assert.equal(pair.calls, 3);
  assert.equal(pair.responses, 3);
  assert.equal(pair.input, 1500);
  assert.equal(pair.output, 150);
  assert.equal(pair.cacheRead, 500);
  assert.deepEqual(pair.cost, { USD: 0.75 });

  assert.deepEqual(summary.cost.byCurrency, { USD: 0.75 });
  assert.equal(summary.cost.withoutCurrency, 1);
  assert.equal(summary.tokens.cacheReadRatio, 500 / 1500);
  assert.equal(summary.efficiency.repeatedReads, 1);
  assert.equal(summary.efficiency.repeatedReadShare, 0.5);
  assert.equal(summary.efficiency.errorRate, 1 / 3);
  assert.deepEqual(summary.inventory.unusedTools, ["bash"]);
  assert.equal(summary.sessionDetails.length, 1);
  assert.equal(summary.sessionDetails[0].calls, 3);
  assert.equal(summary.sessionDetails[0].responses, 3);
  assert.equal(summary.sessionDetails[0].agent, "fast");
  assert.equal(summary.sessionDetails[0].model, "provider/model");
  assert.deepEqual(summary.sessionDetails[0].cost, { USD: 0.75 });
});

test("attributes MCP calls to enabled extensions", async (t) => {
  const { environment } = await scratch(t);
  const at = "2026-12-18T10:00:00.000Z";
  await writeRecords(environment, "telemetry-usage-2026-12-18.jsonl", [
    {
      v: 1,
      type: "tool",
      at,
      project: PROJECT,
      session: SESSION,
      agent: "fast",
      tool: "scan",
      category: "mcp",
      status: "success",
      durationMs: 10,
      server: "security-mcp",
    },
    {
      v: 1,
      type: "tool",
      at,
      project: PROJECT,
      session: SESSION,
      agent: "fast",
      tool: "other",
      category: "tool",
      status: "success",
      durationMs: 10,
      server: "unmapped",
    },
  ]);
  const loaded = await loadTelemetry(environment, { project: PROJECT });
  const summary = summarize(
    loaded.records,
    {},
    { extensionServers: { "security-mcp": "security" } },
  );
  assert.deepEqual(summary.extensions, { security: 1 });
});

test("summarizes basic batches without double counting", async (t) => {
  const { environment } = await scratch(t);
  const at = "2026-12-18T10:00:00.000Z";
  await writeRecords(environment, "telemetry-usage-2026-12-18.jsonl", [
    {
      v: 1,
      type: "session",
      at,
      project: PROJECT,
      session: SESSION,
      agent: "fast",
      model: "provider/model",
      toolCount: 2,
    },
    {
      v: 1,
      type: "tool.batch",
      at,
      project: PROJECT,
      level: "basic",
      window: { from: "2026-12-18T09:59:00.000Z", to: at },
      entries: [
        {
          session: SESSION,
          agent: "fast",
          tool: "read",
          category: "file-explore",
          from: "2026-12-18T09:59:00.000Z",
          to: at,
          calls: 2,
          successes: 2,
          errors: 0,
          cancelled: 0,
          unknown: 0,
          durationMs: 200,
          durationSamples: 2,
          segments: 0,
          segmentSamples: 0,
        },
      ],
    },
    {
      v: 1,
      type: "model.batch",
      at,
      project: PROJECT,
      level: "basic",
      entries: [
        {
          session: SESSION,
          agent: "fast",
          model: "provider/model",
          source: "session.step.ended",
          currency: "USD",
          responses: 2,
          input: 1000,
          output: 100,
          reasoning: 0,
          cacheRead: 500,
          cacheWrite: 0,
          cost: 0.5,
          tokenSamples: 2,
        },
      ],
    },
  ]);
  const loaded = await loadTelemetry(environment, { project: PROJECT });
  const summary = summarize(loaded.records);
  assert.equal(summary.tools.calls, 2);
  assert.equal(summary.tools.successes, 2);
  assert.equal(summary.byTool[0].tool, "read");
  assert.equal(summary.byTool[0].calls, 2);
  assert.equal(summary.byTool[0].averageDurationMs, 100);
  assert.equal(summary.byTool[0].p95DurationMs, null);
  assert.equal(summary.tokens.input, 1000);
  assert.equal(summary.tokens.samples, 2);
  assert.deepEqual(summary.cost.byCurrency, { USD: 0.5 });
  assert.equal(summary.agentModels[0].calls, 2);
  assert.equal(summary.agentModels[0].responses, 2);
  assert.equal(summary.sessionDetails[0].calls, 2);
  assert.equal(summary.sessionDetails[0].responses, 2);
  assert.equal(summary.efficiency.callsPerSession, 2);
});

test("parses relative and explicit periods", () => {
  const now = new Date("2026-12-18T12:00:00.000Z");
  assert.equal(parsePeriod("7d", now).from.toISOString(), "2026-12-12T00:00:00.000Z");
  assert.equal(parsePeriod("week", now).from.toISOString(), "2026-12-12T00:00:00.000Z");
  assert.equal(parsePeriod("today", now).from.toISOString(), "2026-12-18T00:00:00.000Z");
  assert.equal(parsePeriod("month", now).from.toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(
    parsePeriod("2026-12-01..2026-12-02", now).to.toISOString(),
    "2026-12-02T23:59:59.999Z",
  );
  assert.throws(() => parsePeriod("nope", now), /periodo no válido/);
  assert.throws(() => parsePeriod("2026-12-02..2026-12-01", now), /periodo no válido/);
});

test("tolerates truncated lines and reports them as corrupt", async (t) => {
  const { environment } = await scratch(t);
  const directory = observabilityDirectory(environment);
  await mkdir(directory, { recursive: true });
  const at = "2026-12-18T10:00:00.000Z";
  await writeFile(
    path.join(directory, "telemetry-usage-2026-12-18.jsonl"),
    `${JSON.stringify({ v: 1, type: "tool", at, project: PROJECT, session: SESSION, tool: "read" })}\n` +
      "not-json\n" +
      '{"v":1,"type":"tool","at":"2026-12-18T11:00:00.000Z","project":"p_aaaa',
  );
  const loaded = await loadTelemetry(environment);
  assert.equal(loaded.records.length, 1);
  assert.equal(loaded.corrupt, 2);
});

test("exports JSON without internal fields and neutralizes CSV formulas", () => {
  const records = [
    {
      v: 1,
      type: "tool",
      at: "2026-12-18T10:00:00.000Z",
      project: PROJECT,
      session: SESSION,
      agent: "=cmd",
      tool: "read",
      stream: "usage",
      file: "telemetry-usage-2026-12-18.jsonl",
    },
  ];
  const json = JSON.parse(exportRecords(records, "json"));
  assert.equal(json[0].stream, undefined);
  assert.equal(json[0].file, undefined);

  const csv = exportRecords(records, "csv");
  assert.match(csv.split("\n")[0], /^type,at,project,session,agent/);
  assert.match(csv, /'=cmd/);
  assert.throws(() => exportRecords(records, "xml"), /formato no válido/);
});

test("clears by project, by date and everything, preserving unrelated lines", async (t) => {
  const { environment } = await scratch(t);
  const file = path.join(observabilityDirectory(environment), "telemetry-usage-2026-12-18.jsonl");
  await writeRecords(environment, "telemetry-usage-2026-12-18.jsonl", [
    {
      v: 1,
      type: "tool",
      at: "2026-12-17T10:00:00.000Z",
      project: PROJECT,
      session: SESSION,
    },
    {
      v: 1,
      type: "tool",
      at: "2026-12-18T10:00:00.000Z",
      project: OTHER,
      session: SESSION,
    },
  ]);
  await writeFile(file, "not-json\n", { flag: "a" });

  const dry = await clearTelemetry(environment, { project: PROJECT, dryRun: true });
  assert.equal(dry.recordsRemoved, 1);
  assert.match(await readFile(file, "utf8"), new RegExp(PROJECT));

  const result = await clearTelemetry(environment, { project: PROJECT });
  assert.equal(result.recordsRemoved, 1);
  const remaining = await readFile(file, "utf8");
  assert.doesNotMatch(remaining, new RegExp(PROJECT));
  assert.match(remaining, new RegExp(OTHER));
  assert.match(remaining, /not-json/);

  await writeRecords(environment, "telemetry-usage-2026-12-17.jsonl", [
    {
      v: 1,
      type: "tool",
      at: "2026-12-17T10:00:00.000Z",
      project: OTHER,
      session: SESSION,
    },
    {
      v: 1,
      type: "tool",
      at: "2026-12-18T10:00:00.000Z",
      project: OTHER,
      session: SESSION,
    },
  ]);
  const before = await clearTelemetry(environment, {
    allProjects: true,
    before: new Date("2026-12-18T00:00:00.000Z"),
  });
  assert.equal(before.recordsRemoved, 1);

  const all = await clearTelemetry(environment, { allProjects: true });
  assert.ok(all.filesDeleted >= 1);
});
