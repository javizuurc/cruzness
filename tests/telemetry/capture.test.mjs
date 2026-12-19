import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { observabilityDirectory } from "../../src/telemetry/storage.mjs";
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

test("basic batches a sanitized usage record with a stable project and hashed session", async (t) => {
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
  await capture.flush();

  const names = await readdir(observabilityDirectory(environment));
  const usageFile = findFile(names, "telemetry-usage-");
  assert.ok(usageFile);
  assert.equal(findFile(names, "telemetry-events-"), undefined);
  const text = await readFile(path.join(observabilityDirectory(environment), usageFile), "utf8");
  assert.doesNotMatch(text, /private|secret|ses_secret_value|git status/);
  const [record] = text.trim().split("\n").map(JSON.parse);
  assert.equal(record.type, "tool.batch");
  assert.match(record.project, /^p_[0-9a-f]{12}$/);
  const [entry] = record.entries;
  assert.match(entry.session, /^s_[0-9a-f]{12}$/);
  assert.equal(entry.category, "git");
  assert.equal(entry.segments, 2);
  assert.equal(entry.calls, 1);
  assert.equal(entry.successes, 1);
  assert.equal(entry.durationSamples, 1);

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
    "telemetry-usage-2026-01-03.jsonl (1)",
  ]);
  assert.deepEqual((await readdir(directory)).sort(), [
    "telemetry-usage-2026-01-03.jsonl",
    "telemetry-usage-2026-12-18.jsonl",
    "tool-usage.jsonl",
  ]);
  const mixed = await readFile(path.join(directory, "telemetry-usage-2026-01-03.jsonl"), "utf8");
  assert.doesNotMatch(mixed, /p_a/);
  assert.match(mixed, /p_b/);
});

test("suspends capture after the storage budget is exceeded", async (t) => {
  const { directory, environment } = await scratch(t);
  const capture = createTelemetryCapture({
    directory,
    level: "basic",
    environment,
    storageBudgetBytes: 200,
  });
  const event = (index) => ({
    id: `call_${index}`,
    sessionID: "ses",
    agent: "fast",
    tool: "read",
    input: { filePath: `C:\\private\\${index}.txt` },
    status: "completed",
  });
  capture.beginToolCall(event(0));
  await capture.recordToolUsage(event(0));
  await capture.flush();
  assert.equal(capture.stats().suspended, true);

  capture.beginToolCall(event(1));
  await capture.recordToolUsage(event(1));
  await capture.flush();
  assert.equal(capture.stats().dropped, 1);
});

test("keeps model event deduplication across capture reloads", async (t) => {
  const { directory, environment } = await scratch(t);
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
  const first = createTelemetryCapture({ directory, level: "advanced", environment });
  await first.recordModelUsage(event);
  await first.close();

  const second = createTelemetryCapture({ directory, level: "advanced", environment });
  await second.recordModelUsage(event);
  await second.close();

  const names = await readdir(observabilityDirectory(environment));
  const usageFile = findFile(names, "telemetry-usage-");
  const models = (await readFile(path.join(observabilityDirectory(environment), usageFile), "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse)
    .filter((record) => record.type === "model");
  assert.equal(models.length, 1);

  const seenFile = findFile(names, "telemetry-seen-");
  assert.ok(seenFile);
  const seen = await readFile(path.join(observabilityDirectory(environment), seenFile), "utf8");
  assert.doesNotMatch(seen, /ses_raw|msg_1/);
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
  await capture.flush();

  const names = await readdir(observabilityDirectory(environment));
  const usageFile = findFile(names, "telemetry-usage-");
  const [batch] = (
    await readFile(path.join(observabilityDirectory(environment), usageFile), "utf8")
  )
    .trim()
    .split("\n")
    .map(JSON.parse)
    .filter((record) => record.type === "model.batch");
  assert.equal(batch.entries.length, 1);
  assert.equal(batch.entries[0].responses, 2);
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
  await Promise.all([first.flush(), second.flush()]);

  const names = await readdir(observabilityDirectory(environment));
  const usageFile = findFile(names, "telemetry-usage-");
  const records = (
    await readFile(path.join(observabilityDirectory(environment), usageFile), "utf8")
  )
    .trim()
    .split("\n")
    .map(JSON.parse);
  // One batch per capture process, both append-only and complete.
  assert.equal(records.length, 2);
  assert.equal(
    records.reduce(
      (total, record) =>
        total + record.entries.reduce((subtotal, entry) => subtotal + entry.calls, 0),
      0,
    ),
    20,
  );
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

  await capture.flush();

  const names = await readdir(observabilityDirectory(environment));
  const usageFile = findFile(names, "telemetry-usage-");
  const [batch] = (
    await readFile(path.join(observabilityDirectory(environment), usageFile), "utf8")
  )
    .trim()
    .split("\n")
    .map(JSON.parse)
    .filter((record) => record.type === "model.batch");
  assert.equal(batch.entries.length, 1);
  const [entry] = batch.entries;
  assert.equal(entry.agent, "fast");
  assert.equal(entry.model, "provider/model");
  assert.equal(entry.input, 1000);
  assert.equal(entry.output, 100);
  assert.equal(entry.reasoning, 10);
  assert.equal(entry.cacheRead, 400);
  assert.equal(entry.cacheWrite, 50);
  assert.equal(entry.cost, 0.25);
  assert.equal(entry.currency, "USD");
  assert.equal(entry.source, "session.step.ended");
  assert.match(entry.session, /^s_[0-9a-f]{12}$/);
  assert.doesNotMatch(JSON.stringify(batch), /ses_raw|msg_1/);
});
