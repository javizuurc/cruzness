import assert from "node:assert/strict";
import { test } from "node:test";
import { excludeAgents, registerBundledPlugins } from "../src/bundled-plugins.mjs";

test("rejects standalone bundled plugins by id or package source", async () => {
  for (const [entry, plugin] of [
    [{ id: "context-mode" }, { id: "context-mode", package: "context-mode" }],
    [
      { id: "other", source: { target: "-@dietrichgebert/ponytail@5.3.3" } },
      { id: "ponytail", package: "@dietrichgebert/ponytail" },
    ],
  ]) {
    let setupCalled = false;
    await assert.rejects(
      registerBundledPlugins({ plugin: { list: async () => ({ data: [entry] }) } }, [
        { ...plugin, setup: () => (setupCalled = true) },
      ]),
      /Remove the standalone/,
    );
    assert.equal(setupCalled, false);
  }
});

test("keeps prompt hooks out of excluded agents only", async () => {
  const registered = [];
  const context = {
    session: {
      hook: (name, callback) => registered.push({ name, callback }),
      prompt: () => "prompt",
    },
  };
  const wrapped = excludeAgents(context, ["fast"]);
  assert.equal(wrapped.session.prompt(), "prompt");
  wrapped.session.hook("context", (event) => event.system.push("ponytail"));
  wrapped.session.hook("compaction", (event) => event.system.push("ponytail"));
  wrapped.session.hook("prompt", (event) => (event.prompt.text += "!"));
  const [contextHook, compactionHook, promptHook] = registered;
  const fast = { agent: "fast", system: [] };
  await contextHook.callback(fast);
  await compactionHook.callback(fast);
  assert.deepEqual(fast.system, []);
  const medium = { agent: "medium", system: [] };
  await contextHook.callback(medium);
  assert.deepEqual(medium.system, ["ponytail"]);
  const prompt = { prompt: { text: "x" } };
  await promptHook.callback(prompt);
  assert.equal(prompt.prompt.text, "x!");
});

test("sets up bundled plugins with shared context and cleans up in reverse order", async () => {
  const context = { plugin: { list: async () => ({ data: [] }) } };
  const calls = [];
  const cleanup = await registerBundledPlugins(
    context,
    ["first", "second"].map((name) => ({
      id: name,
      package: name,
      setup: (receivedContext) => {
        assert.equal(receivedContext, context);
        calls.push(`setup:${name}`);
        return () => calls.push(`cleanup:${name}`);
      },
    })),
  );
  await cleanup();
  assert.deepEqual(calls, ["setup:first", "setup:second", "cleanup:second", "cleanup:first"]);
});
