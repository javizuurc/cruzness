import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { observabilityDirectory } from "../../src/observability.mjs";
import {
  createTelemetryCapture,
  enforceStorageBudget,
  projectIdFor,
  pruneTelemetry,
} from "../../src/telemetry/capture.mjs";

async function scratch(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "cruzness-telemetry-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { directory, environment: { OPENCODE_CONFIG_DIR: directory } };
}

function findFile(names, prefix) {
  return names.find((name) => name.startsWith(prefix));
}

test("off captures nothing and creates no telemetry files", async (t) => {
  const { directory, environment } = await scratch(t);
  assert.equal(createTelemetryCapture({ directory, level: "off", environment }), null);
  await assert.rejects(readdir(observabilityDirectory(environment)), { code: "ENOENT" });
});

test("basic keeps a sanitized usage record with a stable project and hashed session", async (t) => {
  const { directory, environment } = await scratch(t);
  const capture = createTelemetryCapture({ directory, level: "basic", environment });
  capture.beginToolCall({ id: "call_1" });
  await capture.recordToolUsage({
    id: "call_1",
    sessionID: "ses_secret_value",
    agent: "fast",
    tool: "shell",
    input: { command: "git status && cat private.txt", filePath: "C:\\private\\secret.txt" },
    status: "completed",
  });

  const names = await readdir(observabilityDirectory(environment));
  const usageFile = findFile(names, "telemetry-usage-");
  assert.ok(usageFile);
  assert.equal(findFile(names, "telemetry-events-"), undefined);
  const text = await readFile(path.join(observabilityDirectory(environment), usageFile), "utf8");
  assert.doesNotMatch(text, /private|secret|ses_secret_value|git status/);
  const [record] = text.trim().split("\n").map(JSON.parse);
  assert.match(record.project, /^p_[0-9a-f]{12}$/);
  assert.match(record.session, /^s_[0-9a-f]{12}$/);
  assert.equal(record.category, "git");
  assert.equal(record.segments, 2);
  assert.equal(record.status, "success");
  assert.equal(typeof record.durationMs, "number");

  const salt = await readFile(
    path.join(observabilityDirectory(environment), "telemetry-salt"),
    "utf8",
  );
  assert.match(salt.trim(), /^[0-9a-f]{32}$/);
  assert.equal(
    await projectIdFor(directory, environment),
    await projectIdFor(directory, environment),
  );
  assert.notEqual(
    await projectIdFor(path.join(directory, "other"), environment),
    await projectIdFor(directory, environment),
  );
});

test("advanced adds session-scoped targets and a deduplicated inventory", async (t) => {
  const { directory, environment } = await scratch(t);
  const capture = createTelemetryCapture({ directory, level: "advanced", environment });
  capture.beginToolCall({ id: "call_2" });
  await capture.recordToolUsage({
    id: "call_2",
    sessionID: "ses_x",
    agent: "build",
    tool: "read",
    input: { filePath: "C:\\private\\file.txt" },
    status: "completed",
  });
  const inventory = {
    sessionID: "ses_x",
    agent: "build",
    model: { providerID: "provider", id: "model" },
    tools: { read: {}, grep: {} },
  };
  await capture.recordToolInventory(inventory);
  await capture.recordToolInventory(inventory);

  const names = await readdir(observabilityDirectory(environment));
  const eventsFile = findFile(names, "telemetry-events-");
  const text = await readFile(path.join(observabilityDirectory(environment), eventsFile), "utf8");
  assert.doesNotMatch(text, /private|file\.txt|ses_x/);
  const records = text.trim().split("\n").map(JSON.parse);
  const tool = records.find((record) => record.type === "tool");
  assert.match(tool.target, /^t_[0-9a-f]{12}$/);
  const inventories = records.filter((record) => record.type === "inventory");
  assert.equal(inventories.length, 1);
  assert.deepEqual(inventories[0].tools, ["grep", "read"]);
  assert.equal(inventories[0].model, "provider/model");
  assert.equal(inventories[0].toolCount, 2);
});

test("retention only deletes files that belong entirely to the calling project", async (t) => {
  const { environment } = await scratch(t);
  const directory = observabilityDirectory(environment);
  await mkdir(directory, { recursive: true });
  const line = (project) =>
    `${JSON.stringify({ v: 1, type: "tool", at: "2026-01-01T10:00:00.000Z", project, session: "s_x" })}\n`;
  await writeFile(path.join(directory, "telemetry-usage-2026-01-01.jsonl"), line("p_a"));
  await writeFile(path.join(directory, "telemetry-events-2026-01-02.jsonl"), line("p_a"));
  await writeFile(
    path.join(directory, "telemetry-usage-2026-01-03.jsonl"),
    `${line("p_a")}${line("p_b")}`,
  );
  await writeFile(path.join(directory, "telemetry-usage-2026-12-18.jsonl"), line("p_a"));
  await writeFile(path.join(directory, "tool-usage.jsonl"), "{}\n");

  const removed = await pruneTelemetry(
    environment,
    30,
    new Date("2026-12-18T12:00:00.000Z"),
    "p_a",
  );
  assert.deepEqual(removed.sort(), [
    "telemetry-events-2026-01-02.jsonl",
    "telemetry-usage-2026-01-01.jsonl",
  ]);
  assert.deepEqual((await readdir(directory)).sort(), [
    "telemetry-usage-2026-01-03.jsonl",
    "telemetry-usage-2026-12-18.jsonl",
    "tool-usage.jsonl",
  ]);
});

test("storage budget evicts the oldest detailed events first", async (t) => {
  const { environment } = await scratch(t);
  const directory = observabilityDirectory(environment);
  await mkdir(directory, { recursive: true });
  const body = "x".repeat(400);
  await writeFile(path.join(directory, "telemetry-events-2026-01-01.jsonl"), body);
  await writeFile(path.join(directory, "telemetry-usage-2026-01-02.jsonl"), body);
  await writeFile(path.join(directory, "telemetry-usage-2026-01-03.jsonl"), body);

  const removed = await enforceStorageBudget(
    environment,
    900,
    new Date("2026-12-18T12:00:00.000Z"),
  );
  assert.deepEqual(removed, ["telemetry-events-2026-01-01.jsonl"]);
});

test("deduplicates non-consecutive redeliveries of the same model event", async (t) => {
  const { directory, environment } = await scratch(t);
  const capture = createTelemetryCapture({ directory, level: "basic", environment });
  const event = {
    type: "session.step.ended",
    created: Date.parse("2026-12-18T10:00:00.000Z"),
    location: { directory },
    data: {
      sessionID: "ses_raw",
      assistantMessageID: "msg_1",
      cost: 0.25,
      tokens: { input: 100, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
    },
  };
  await capture.recordModelUsage(event);
  await capture.recordModelUsage({
    ...event,
    data: { ...event.data, assistantMessageID: "msg_2" },
  });
  await capture.recordModelUsage(event);

  const names = await readdir(observabilityDirectory(environment));
  const usageFile = findFile(names, "telemetry-usage-");
  const models = (await readFile(path.join(observabilityDirectory(environment), usageFile), "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse)
    .filter((record) => record.type === "model");
  assert.equal(models.length, 2);
});

test("concurrent captures append complete lines without losing records", async (t) => {
  const { directory, environment } = await scratch(t);
  const first = createTelemetryCapture({ directory, level: "basic", environment });
  const second = createTelemetryCapture({ directory, level: "basic", environment });
  const call = (capture, index) => {
    const event = {
      id: `call_${index}`,
      sessionID: "ses_concurrent",
      agent: "fast",
      tool: "read",
      input: { filePath: `C:\\private\\${index}.txt` },
      status: "completed",
    };
    capture.beginToolCall(event);
    return capture.recordToolUsage(event);
  };
  await Promise.all(
    Array.from({ length: 20 }, (_, index) =>
      index % 2 ? call(first, index) : call(second, index),
    ),
  );

  const names = await readdir(observabilityDirectory(environment));
  const usageFile = findFile(names, "telemetry-usage-");
  const lines = (await readFile(path.join(observabilityDirectory(environment), usageFile), "utf8"))
    .trim()
    .split("\n");
  assert.equal(lines.length, 20);
  for (const line of lines) assert.doesNotThrow(() => JSON.parse(line));
});

test("records model consumption from local usage events and ignores cumulative or foreign ones", async (t) => {
  const { directory, environment } = await scratch(t);
  const capture = createTelemetryCapture({ directory, level: "basic", environment });
  await capture.recordToolInventory({
    sessionID: "ses_raw",
    agent: "fast",
    model: { providerID: "provider", id: "model" },
    tools: { read: {} },
  });

  await capture.recordModelUsage({
    type: "session.step.ended",
    created: Date.parse("2026-12-18T10:00:00.000Z"),
    location: { directory },
    data: {
      sessionID: "ses_raw",
      assistantMessageID: "msg_1",
      cost: 0.25,
      tokens: { input: 1000, output: 100, reasoning: 10, cache: { read: 400, write: 50 } },
    },
  });
  // Cumulative session totals are not deltas and must not be summed.
  await capture.recordModelUsage({
    type: "session.usage.updated",
    created: Date.parse("2026-12-18T10:00:01.000Z"),
    location: { directory },
    data: {
      sessionID: "ses_raw",
      cost: 99,
      tokens: { input: 9999, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    },
  });
  await capture.recordModelUsage({
    type: "session.step.ended",
    created: Date.parse("2026-12-18T10:00:02.000Z"),
    location: { directory: path.join(directory, "other") },
    data: {
      sessionID: "ses_other",
      assistantMessageID: "msg_2",
      cost: 5,
      tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
    },
  });

  const names = await readdir(observabilityDirectory(environment));
  const usageFile = findFile(names, "telemetry-usage-");
  const records = (
    await readFile(path.join(observabilityDirectory(environment), usageFile), "utf8")
  )
    .trim()
    .split("\n")
    .map(JSON.parse)
    .filter((record) => record.type === "model");
  assert.equal(records.length, 1);
  assert.equal(records[0].agent, "fast");
  assert.equal(records[0].model, "provider/model");
  assert.equal(records[0].input, 1000);
  assert.equal(records[0].output, 100);
  assert.equal(records[0].reasoning, 10);
  assert.equal(records[0].cacheRead, 400);
  assert.equal(records[0].cacheWrite, 50);
  assert.equal(records[0].cost, 0.25);
  assert.equal(records[0].currency, "USD");
  assert.equal(records[0].source, "session.step.ended");
  assert.match(records[0].session, /^s_[0-9a-f]{12}$/);
  assert.doesNotMatch(JSON.stringify(records), /ses_raw|msg_1/);
});
