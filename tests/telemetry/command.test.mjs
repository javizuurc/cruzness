import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { observabilityDirectory } from "../../src/telemetry/storage.mjs";
import { runTelemetryCommand } from "../../src/telemetry/command.mjs";
import { projectIdFor } from "../../src/telemetry/capture.mjs";
import { registerTelemetryCommand } from "../../src/telemetry/tui.mjs";

async function fixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "cruzness-command-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const environment = { OPENCODE_CONFIG_DIR: path.join(directory, "config") };
  await writeFile(
    path.join(directory, "cruzness.yml"),
    "chats:\n  telemetry: basic\n  telemetry_days: 30\n",
  );
  const project = await projectIdFor(directory, environment);
  const observability = observabilityDirectory(environment);
  await mkdir(observability, { recursive: true });
  const at = new Date().toISOString();
  const records = [
    {
      v: 1,
      type: "tool",
      at,
      project,
      session: "s_demo",
      agent: "fast",
      tool: "read",
      category: "file-explore",
      status: "success",
      durationMs: 120,
    },
    {
      v: 1,
      type: "model",
      at,
      project,
      session: "s_demo",
      agent: "fast",
      model: "provider/model",
      input: 1000,
      output: 100,
      cost: 0.25,
      currency: "USD",
    },
  ];
  await writeFile(
    path.join(observability, `telemetry-usage-${at.slice(0, 10)}.jsonl`),
    `${records.map((record) => JSON.stringify(record)).join("\n")}\n`,
  );
  return { directory, environment };
}

test("resolves /telemetry commands locally", async (t) => {
  const { directory, environment } = await fixture(t);
  const summary = await runTelemetryCommand({ directory, environment, input: "summary 7d" });
  assert.match(summary, /CRUZNESS · TELEMETRY/);
  assert.match(summary, /0,25 USD/);

  const tools = await runTelemetryCommand({ directory, environment, input: "tools" });
  assert.match(tools, /read/);

  const compare = await runTelemetryCommand({ directory, environment, input: "compare 7d" });
  assert.match(compare, /COMPARATIVA CON EL PERIODO ANTERIOR/);
  assert.match(compare, /Sesiones/);

  const week = await runTelemetryCommand({ directory, environment, input: "week" });
  assert.match(week, /últimos 7 días/);

  const sessions = await runTelemetryCommand({ directory, environment, input: "sessions" });
  assert.match(sessions, /SESIONES/);
  assert.match(sessions, /provider\/model/);

  const skills = await runTelemetryCommand({ directory, environment, input: "skills" });
  assert.match(skills, /Sin datos/);

  const status = await runTelemetryCommand({ directory, environment, input: "status" });
  assert.match(status, /Nivel\s+basic/);

  await assert.rejects(
    runTelemetryCommand({ directory, environment, input: "summary nope" }),
    /periodo no válido/,
  );
});

test("tools report shows per-tool error rate and daily evolution with n", async (t) => {
  const { directory, environment } = await fixture(t);
  const observability = observabilityDirectory(environment);
  const at = new Date().toISOString();
  const day = at.slice(0, 10);
  const project = await projectIdFor(directory, environment);
  const file = path.join(observability, `telemetry-usage-${day}.jsonl`);
  const records = [
    {
      v: 1,
      type: "tool",
      at,
      project,
      session: "s_demo",
      agent: "fast",
      tool: "patch",
      category: "file-edit",
      status: "error",
      durationMs: 20,
    },
    {
      v: 1,
      type: "tool",
      at,
      project,
      session: "s_demo",
      agent: "fast",
      tool: "patch",
      category: "file-edit",
      status: "success",
      durationMs: 30,
    },
  ];
  await writeFile(file, `${records.map((record) => JSON.stringify(record)).join("\n")}\n`, {
    flag: "a",
  });
  const tools = await runTelemetryCommand({ directory, environment, input: "tools" });
  assert.match(tools, /tasa\s+50,0 %/);
  assert.match(tools, /EVOLUCIÓN DIARIA DE ERRORES POR HERRAMIENTA/);
  assert.match(tools, new RegExp(`${day}[\\s\\S]*patch\\s+1\\/2\\s+50,0 %`));
});

test("a report with telemetry off does not create the store", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "cruzness-readonly-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const environment = { OPENCODE_CONFIG_DIR: path.join(directory, "config") };
  const output = await runTelemetryCommand({ directory, environment, input: "summary" });
  assert.match(output, /CRUZNESS · TELEMETRY/);
  await assert.rejects(readdir(observabilityDirectory(environment)), { code: "ENOENT" });
});

test("registers a /telemetry slash command that shows a local dialog", async (t) => {
  const { directory, environment } = await fixture(t);
  const previous = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = environment.OPENCODE_CONFIG_DIR;
  t.after(() => {
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = previous;
  });

  let factory;
  const alerts = [];
  registerTelemetryCommand({
    location: { directory },
    keymap: {
      layer: (callback) => {
        factory = callback;
      },
    },
    ui: { dialog: { alert: async (options) => alerts.push(options) } },
  });
  const command = factory().commands[0];
  assert.equal(command.slash.name, "telemetry");
  await command.run("summary 7d");
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].message, /CRUZNESS · TELEMETRY/);
});
