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
            subscribe: ({ signal } = {}) => ({
              async *[Symbol.asyncIterator]() {
                for (const event of events) yield event;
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
  ]);
  await new Promise((resolve) => setTimeout(resolve, 50));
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
  assert.equal(batch.entries.length, 1);
  const [entry] = batch.entries;
  assert.equal(entry.cost, 0.1);
  assert.equal(entry.currency, "USD");
  assert.equal(entry.input, 10);
  assert.equal(entry.finish, "stop");
  assert.match(entry.session, /^s_[0-9a-f]{12}$/);
  assert.doesNotMatch(JSON.stringify(batch), /ses_context_fixture|msg_fixture/);
});
