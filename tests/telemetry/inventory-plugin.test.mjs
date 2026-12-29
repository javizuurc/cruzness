import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { test } from "node:test";
const unregister = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "context-mode" || specifier === "@dietrichgebert/ponytail") {
      return {
        url: "data:text/javascript,export%20default%20%7B%20async%20setup()%20%7B%7D%20%7D",
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});
const { default: plugin } = await import("../../plugin/index.js");

async function setupPlugin(directory, events = []) {
  let contextHook;
  const delivered = Promise.withResolvers();
  const cleanup = await plugin.setup({
    location: { directory },
    plugin: { list: async () => ({ data: [] }) },
    mcp: { transform: (transform) => transform({ set() {} }) },
    skill: {
      transform: (transform) => transform({ get: () => undefined, add() {} }),
    },
    rpc: { register: async () => {} },
    session: {
      hook: async (name, callback) => {
        assert.equal(name, "context");
        contextHook = callback;
      },
    },
    ...(events.length
      ? {
          event: {
            subscribe: ({ signal, types } = {}) => ({
              async *[Symbol.asyncIterator]() {
                for (const event of events) if (types.includes(event.type)) yield event;
                delivered.resolve();
                await new Promise((resolve) => {
                  if (signal?.aborted) return resolve();
                  signal?.addEventListener("abort", resolve, { once: true });
                });
              },
            }),
          },
        }
      : {}),
    tool: { hook: async () => {} },
  });
  if (events.length) await delivered.promise;
  return { hook: contextHook, cleanup };
}

test("records only names supplied in every context snapshot", async (t) => {
  t.after(unregister);
  const directory = await mkdtemp(path.join(tmpdir(), "tool-inventory-plugin-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const previousConfigDir = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = directory;
  t.after(() => {
    if (previousConfigDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = previousConfigDir;
  });

  await writeFile(path.join(directory, "cruzness.yml"), "chats:\n  telemetry: advanced\n");
  const { hook } = await setupPlugin(directory);
  assert.equal(typeof hook, "function");
  await hook({
    sessionID: "ses_context_fixture",
    agent: "build",
    model: { providerID: "provider", id: "model" },
    tools: {
      execute: {},
      probe_allowed: {},
    },
  });

  const observability = path.join(directory, "cruzness/observability");
  const [eventsFile] = (await readdir(observability)).filter((name) =>
    name.startsWith("telemetry-events-"),
  );
  const output = await readFile(path.join(observability, eventsFile), "utf8");
  const record = output
    .trim()
    .split("\n")
    .map(JSON.parse)
    .find((entry) => entry.type === "inventory");
  assert.deepEqual(record.tools, ["execute", "probe_allowed"]);
  assert.equal(record.toolCount, 2);
  assert.ok(!record.tools.includes("probe_denied"));
  assert.match(record.session, /^s_[0-9a-f]{12}$/);
  assert.equal(record.agent, "build");
  assert.equal(record.model, "provider/model");
});

test("captures model usage from the local event stream and stops on cleanup", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "tool-inventory-plugin-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const previousConfigDir = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = directory;
  t.after(() => {
    if (previousConfigDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = previousConfigDir;
  });

  await writeFile(path.join(directory, "cruzness.yml"), "chats:\n  telemetry: basic\n");
  const { cleanup } = await setupPlugin(directory, [
    {
      type: "session.step.ended",
      created: Date.parse("2026-12-18T10:00:00.000Z"),
      location: { directory },
      data: {
        sessionID: "ses_context_fixture",
        assistantMessageID: "msg_fixture",
        finish: "stop",
        cost: 0.1,
        tokens: { input: 10, output: 2, reasoning: 0, cache: { read: 1, write: 0 } },
      },
    },
    {
      type: "session.usage.recorded",
      created: Date.parse("2026-12-18T10:00:01.000Z"),
      location: { directory },
      data: {
        sessionID: "ses_context_fixture",
        source: "generate",
        cost: 0.2,
        tokens: { input: 20, output: 4, reasoning: 0, cache: { read: 2, write: 0 } },
      },
    },
  ]);
  await cleanup();

  const observability = path.join(directory, "cruzness/observability");
  const [usageFile] = (await readdir(observability)).filter((name) =>
    name.startsWith("telemetry-usage-"),
  );
  const [batch] = (await readFile(path.join(observability, usageFile), "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse)
    .filter((record) => record.type === "model.batch");
  assert.equal(batch.entries.length, 2);
  const [step] = batch.entries;
  assert.equal(step.cost, 0.1);
  assert.equal(step.currency, "USD");
  assert.equal(step.input, 10);
  assert.equal(step.finish, "stop");
  const usage = batch.entries.find((entry) => entry.origin === "generate");
  assert.equal(usage.cost, 0.2);
  assert.equal(usage.input, 20);
  assert.match(step.session, /^s_[0-9a-f]{12}$/);
  assert.doesNotMatch(JSON.stringify(batch), /ses_context_fixture|msg_fixture/);
});
