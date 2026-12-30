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

test("starts independent setup concurrently and waits for every setup", async () => {
  const pending = [];
  const context = { plugin: { list: async () => ({ data: [] }) } };
  const setup = (id) => ({
    id,
    package: id,
    setup: () => new Promise((resolve) => pending.push(() => resolve(() => {}))),
  });
  let finished = false;
  const registration = registerBundledPlugins(context, [setup("one"), setup("two")]).then(() => {
    finished = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pending.length, 2);
  assert.equal(finished, false);
  pending[1]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(finished, false);
  pending[0]();
  await registration;
  assert.equal(finished, true);
});

test("waits for failed setup siblings and cleans successful setups in reverse order", async () => {
  const error = new Error("setup failed");
  const calls = [];
  let releaseSibling;
  const context = { plugin: { list: async () => ({ data: [] }) } };
  const registration = registerBundledPlugins(context, [
    { id: "first", package: "first", setup: () => () => calls.push("cleanup:first") },
    { id: "failure", package: "failure", setup: () => Promise.reject(error) },
    {
      id: "sibling",
      package: "sibling",
      setup: () =>
        new Promise((resolve) => {
          releaseSibling = () =>
            resolve(() => {
              calls.push("cleanup:sibling");
              throw new Error("cleanup failed");
            });
        }),
    },
  ]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
  releaseSibling();
  await assert.rejects(registration, (caught) => caught === error);
  assert.deepEqual(calls, ["cleanup:sibling", "cleanup:first"]);
});
