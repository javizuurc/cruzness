import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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
const { default: plugin } = await import("../plugin/index.js");

async function setupPlugin(directory) {
  let contextHook;
  await plugin.setup({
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
    tool: { hook: async () => {} },
  });
  return contextHook;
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

  const hook = await setupPlugin(directory);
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

  const output = await readFile(
    path.join(directory, "cruzness/observability/tool-inventory.jsonl"),
    "utf8",
  );
  const [record] = output.trim().split("\n").map(JSON.parse);
  assert.deepEqual(record.tools, ["execute", "probe_allowed"]);
  assert.equal(record.toolCount, 2);
  assert.ok(!record.tools.includes("probe_denied"));
  assert.equal(record.sessionID, "ses_context_fixture");
  assert.equal(record.agent, "build");
});
