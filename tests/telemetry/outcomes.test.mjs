import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { observabilityDirectory } from "../../src/telemetry/storage.mjs";
import { createTelemetryCapture, projectIdFor } from "../../src/telemetry/capture.mjs";
import { loadTelemetry, summarize } from "../../src/telemetry/report.mjs";
import { formatCost, formatOutcomes, formatSummary } from "../../src/telemetry/format.mjs";
import { runTelemetryCommand } from "../../src/telemetry/command.mjs";

const PROMPT = "CONFIDENCIAL: clave secreta del prompt 12345";
const PROJECT = "p_aaaaaaaaaaaa";
const AT = new Date().toISOString();

async function scratch(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "cruzness-outcomes-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { directory, environment: { OPENCODE_CONFIG_DIR: directory } };
}

async function writeRecords(environment, name, records) {
  const directory = observabilityDirectory(environment);
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, name),
    `${records.map((record) => JSON.stringify(record)).join("\n")}\n`,
  );
}

function outcomeEvent(type, directory, overrides = {}) {
  return {
    type,
    created: Date.parse(AT),
    location: { directory },
    data: { sessionID: "ses_raw", ...overrides },
    metadata: { prompt: PROMPT },
  };
}

test("captures redacted outcome counters and never persists prompt text", async (t) => {
  const { directory, environment } = await scratch(t);
  const capture = createTelemetryCapture({ directory, level: "basic", environment });
  await capture.recordToolInventory({
    sessionID: "ses_raw",
    agent: "fast",
    model: { providerID: "provider", id: "model" },
    tools: { read: {} },
  });
  for (const event of [
    outcomeEvent("session.execution.started", directory, {
      parts: [{ type: "text", text: PROMPT }],
    }),
    outcomeEvent("session.execution.succeeded", directory),
    outcomeEvent("session.retry.scheduled", directory, { attempt: 3, error: { message: PROMPT } }),
    outcomeEvent("session.step.failed", directory, { error: { message: PROMPT } }),
    outcomeEvent("session.execution.started", directory, { text: PROMPT }),
    outcomeEvent("session.execution.failed", directory, { error: { message: PROMPT } }),
    outcomeEvent("session.execution.started", directory),
    outcomeEvent("session.execution.interrupted", directory, { reason: PROMPT }),
    outcomeEvent("session.execution.succeeded", directory),
    outcomeEvent("session.step.ended", directory, { finish: "stop", text: PROMPT }),
  ]) {
    await capture.recordOutcome(event);
  }
  await capture.flush();

  const names = await readdir(observabilityDirectory(environment));
  const file = names.find((name) => name.startsWith("telemetry-usage-"));
  const text = await readFile(path.join(observabilityDirectory(environment), file), "utf8");
  const [batch] = text
    .trim()
    .split("\n")
    .map(JSON.parse)
    .filter((record) => record.type === "outcome.batch");
  assert.equal(batch.entries.length, 1);
  const [entry] = batch.entries;
  assert.equal(entry.completed, 2);
  assert.equal(entry.retries, 1);
  assert.equal(entry.corrections, 2);
  assert.equal(entry.errors, 1);
  assert.equal(entry.executionFailures, 1);
  assert.equal(entry.interrupted, 1);
  assert.match(entry.session, /^s_[0-9a-f]{12}$/);
  assert.doesNotMatch(text, /CONFIDENCIAL|ses_raw|clave secreta/);
});

test("aggregates outcomes with sample size and exposes them via reports and /telemetry", async (t) => {
  const { directory: repo, environment } = await scratch(t);
  const project = await projectIdFor(repo, environment);
  const base = { v: 1, at: AT, project, level: "basic" };
  await writeRecords(environment, `telemetry-usage-${AT.slice(0, 10)}.jsonl`, [
    {
      ...base,
      type: "outcome.batch",
      entries: [
        {
          session: "s_111111111111",
          completed: 2,
          retries: 1,
          corrections: 1,
          errors: 0,
          executionFailures: 0,
          interrupted: 0,
        },
        {
          session: "s_222222222222",
          completed: 0,
          retries: 3,
          corrections: 0,
          errors: 2,
          executionFailures: 1,
          interrupted: 1,
        },
      ],
    },
  ]);

  const loaded = await loadTelemetry(environment, { project });
  const summary = summarize(loaded.records);
  assert.deepEqual(summary.outcomes, {
    sessions: 2,
    completedSessions: 1,
    retries: 4,
    corrections: 1,
    errors: 2,
    executionFailures: 1,
    interrupted: 1,
    completionRate: 0.5,
  });
  assert.match(formatOutcomes(summary), /n=2 sesiones/);
  assert.match(formatOutcomes(summary), /1\/2 sesiones/);
  assert.match(formatOutcomes(summary), /Reintentos\s+4/);
  assert.match(formatOutcomes(summary), /Correcciones posteriores\s+1/);
  assert.match(formatSummary(summary), /Finalización\s+1\/2 sesiones \(n=2\)/);

  await writeFile(path.join(repo, "cruzness.yml"), "chats:\n  telemetry: basic\n");
  const report = await runTelemetryCommand({
    directory: repo,
    input: "outcomes 30d",
    environment,
  });
  assert.match(report, /RESULTADO \(AGREGADO Y REDACTADO\)/);
  assert.match(report, /Reintentos\s+4/);
  assert.doesNotMatch(report, /CONFIDENCIAL/);
});

test("deduplicates delivery by event ID independently for usage and outcomes", async (t) => {
  const { directory, environment } = await scratch(t);
  const capture = createTelemetryCapture({ directory, environment, level: "advanced" });
  for (const [id, type, write] of [
    ["a", "session.usage.recorded", 0],
    ["b", "session.usage.recorded", 80],
    ["c", "session.usage.recorded", 80],
    ["d", "session.step.failed", 0],
    ["e", "session.retry.scheduled", 0],
  ]) {
    const event = {
      ...outcomeEvent(type, directory, { cost: 0, tokens: { input: 20, cache: { write } } }),
      id: `private_event_${id}`,
    };
    for (let delivery = 0; delivery < 2; delivery++) {
      await capture.recordModelUsage(event);
      await capture.recordOutcome(event);
    }
  }
  await capture.close();
  const summary = summarize((await loadTelemetry(environment)).records);
  assert.equal(summary.cost.records, 4);
  assert.equal(summary.tokens.cacheWrite, 160);
  assert.equal(summary.outcomes.retries, 1);
  assert.equal(summary.outcomes.errors, 1);
  const store = observabilityDirectory(environment);
  const seen = (await readdir(store)).find((name) => name.startsWith("telemetry-seen-"));
  assert.doesNotMatch(await readFile(path.join(store, seen), "utf8"), /private_event_/);
});

test("keeps historical cache writes without inventing coverage", () => {
  for (const cacheWrite of [0, 80]) {
    const summary = summarize([
      {
        stream: "usage",
        type: "model.batch",
        at: AT,
        entries: [{ session: "s_111111111111", responses: 2, cacheWrite }],
      },
    ]);
    const report = formatSummary(summary);
    assert.match(report, cacheWrite ? /T\. caché escritura\s+80/ : /T\. caché escritura\s+N\/D/);
    assert.match(report, /Cobertura caché escr\.\s+N\/D/);
  }
});

test("keeps explicit zero cost and cacheWrite distinct from absent values in capture", async (t) => {
  const { directory, environment } = await scratch(t);
  const capture = createTelemetryCapture({ directory, level: "basic", environment });
  await capture.recordToolInventory({
    sessionID: "ses_raw",
    agent: "fast",
    model: { providerID: "provider", id: "model" },
    tools: { read: {} },
  });
  const base = {
    type: "session.step.ended",
    location: { directory },
    data: { sessionID: "ses_raw", assistantMessageID: "msg_1" },
  };
  await capture.recordModelUsage({
    ...base,
    data: {
      ...base.data,
      cost: 0,
      tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } },
    },
  });
  await capture.recordModelUsage({
    ...base,
    data: { ...base.data, assistantMessageID: "msg_2", tokens: { input: 20, output: 5 } },
  });
  await capture.recordModelUsage({
    ...base,
    data: {
      ...base.data,
      assistantMessageID: "msg_3",
      cost: 0.25,
      tokens: { input: 30, output: 5, reasoning: 0, cache: { read: 0, write: 50 } },
    },
  });
  await capture.flush();

  const names = await readdir(observabilityDirectory(environment));
  const [batch] = (
    await readFile(
      path.join(
        observabilityDirectory(environment),
        names.find((n) => n.startsWith("telemetry-usage-")),
      ),
      "utf8",
    )
  )
    .trim()
    .split("\n")
    .map(JSON.parse)
    .filter((record) => record.type === "model.batch");
  const usd = batch.entries.find((entry) => entry.currency === "USD");
  assert.equal(usd.responses, 2);
  assert.equal(usd.cost, 0.25);
  assert.equal(usd.costSamples, 2);
  assert.equal(usd.costZeroSamples, 1);
  assert.equal(usd.cacheWrite, 50);
  assert.equal(usd.cacheWriteSamples, 2);
  const missing = batch.entries.find((entry) => !entry.currency);
  assert.equal(missing.responses, 1);
  assert.equal(missing.costSamples, 0);
  assert.equal(missing.costZeroSamples, undefined);
  assert.equal("cost" in missing, false);
  assert.equal(missing.cacheWriteSamples, 0);
  assert.equal("cacheWrite" in missing, false);
  assert.equal(
    batch.entries.reduce((total, entry) => total + entry.tokenSamples, 0),
    3,
  );
});

test("reports absent cost and cacheWrite as N/D and explicit zero as zero", async (t) => {
  const { environment } = await scratch(t);
  const base = {
    v: 1,
    type: "model",
    at: AT,
    project: PROJECT,
    session: "s_111111111111",
    agent: "fast",
    model: "provider/model",
  };
  await writeRecords(environment, `telemetry-usage-${AT.slice(0, 10)}.jsonl`, [
    { ...base, input: 100, output: 10, cacheRead: 5, cacheWrite: 0, cost: 0, currency: "USD" },
    { ...base, input: 200, output: 20, cacheRead: 10 },
    { ...base, input: 300, output: 30, cacheRead: 15, cacheWrite: 40, cost: 0.5, currency: "USD" },
  ]);

  const loaded = await loadTelemetry(environment, { project: PROJECT });
  const summary = summarize(loaded.records);
  assert.equal(summary.cost.records, 3);
  assert.equal(summary.cost.samples, 2);
  assert.equal(summary.cost.zeroSamples, 1);
  assert.deepEqual(summary.cost.byCurrency, { USD: 0.5 });
  assert.equal(summary.tokens.cacheWriteSamples, 2);
  assert.equal(summary.tokens.cacheWrite, 40);

  const costText = formatCost(summary);
  assert.match(costText, /0,50 USD/);
  assert.match(costText, /2\/3 respuestas con coste disponible/);
  assert.match(costText, /1 con coste 0 explícito/);
  assert.match(costText, /1 N\/D/);

  const onlyZero = summarize([
    { ...base, stream: "usage", input: 100, output: 10, cacheRead: 5, cost: 0, currency: "USD" },
    { ...base, stream: "usage", input: 200, output: 20, cacheRead: 10 },
  ]);
  assert.match(formatCost(onlyZero), /0,00 USD/);
  assert.match(formatCost(onlyZero), /1 N\/D/);

  const noCacheWrite = summarize([
    { ...base, stream: "usage", input: 100, output: 10, cacheRead: 5 },
  ]);
  assert.equal(noCacheWrite.tokens.cacheWriteSamples, 0);
  assert.match(formatSummary(noCacheWrite), /T\. caché escritura\s+N\/D/);
  assert.match(formatCost(noCacheWrite), /Coste: N\/D/);
  assert.doesNotMatch(formatCost(noCacheWrite), /0,00 USD/);
});

async function outcomeBatches(environment) {
  const [file] = (await readdir(observabilityDirectory(environment))).filter((name) =>
    name.startsWith("telemetry-usage-"),
  );
  if (!file) return [];
  const text = await readFile(path.join(observabilityDirectory(environment), file), "utf8");
  return text
    .trim()
    .split("\n")
    .filter(Boolean)
    .map(JSON.parse)
    .filter((record) => record.type === "outcome.batch");
}

test("flushes outcome counters per telemetry level without waiting for close", async (t) => {
  const advanced = await scratch(t);
  const advancedCapture = createTelemetryCapture({
    directory: advanced.directory,
    level: "advanced",
    environment: advanced.environment,
  });
  for (let index = 0; index < 60; index++) {
    await advancedCapture.recordOutcome(
      outcomeEvent("session.execution.succeeded", advanced.directory),
    );
  }
  const advancedBatches = await outcomeBatches(advanced.environment);
  assert.ok(advancedBatches.length > 0);
  assert.equal(
    advancedBatches.reduce((total, batch) => total + batch.entries[0].completed, 0),
    60,
  );

  const basic = await scratch(t);
  const basicCapture = createTelemetryCapture({
    directory: basic.directory,
    level: "basic",
    environment: basic.environment,
  });
  for (let index = 0; index < 49; index++) {
    await basicCapture.recordOutcome(outcomeEvent("session.execution.succeeded", basic.directory));
  }
  assert.equal((await outcomeBatches(basic.environment)).length, 0);
  await basicCapture.recordOutcome(outcomeEvent("session.execution.succeeded", basic.directory));
  const basicBatches = await outcomeBatches(basic.environment);
  assert.equal(basicBatches.length, 1);
  assert.equal(basicBatches[0].entries[0].completed, 50);
});

test("counts explicit zero costs from basic batches in cost coverage", async (t) => {
  const { environment } = await scratch(t);
  await writeRecords(environment, `telemetry-usage-${AT.slice(0, 10)}.jsonl`, [
    {
      v: 1,
      type: "model.batch",
      at: AT,
      project: PROJECT,
      level: "basic",
      entries: [
        {
          session: "s_111111111111",
          agent: "fast",
          model: "provider/model",
          source: "session.step.ended",
          currency: "USD",
          responses: 3,
          input: 30,
          output: 6,
          tokenSamples: 3,
          cost: 0,
          costSamples: 3,
          costZeroSamples: 3,
        },
      ],
    },
  ]);

  const loaded = await loadTelemetry(environment, { project: PROJECT });
  const summary = summarize(loaded.records);
  assert.equal(summary.cost.samples, 3);
  assert.equal(summary.cost.zeroSamples, 3);
  assert.deepEqual(summary.cost.byCurrency, { USD: 0 });
  assert.match(
    formatCost(summary),
    /3\/3 respuestas con coste disponible · 3 con coste 0 explícito/,
  );
});
