import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  registerModelRouter,
  routerGenerate,
  routerSession,
  syncRouterOverrides,
} from "../src/model-router.mjs";

async function project(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "cruzness-router-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return {
    directory,
    file: path.join(directory, ".opencode", "opencode-model-router.overrides.jsonc"),
  };
}

test("syncs only the project layer and removes unchanged generated overrides when disabled", async (t) => {
  const { directory, file } = await project(t);
  const overrides = {
    activePreset: "openai",
    presets: { openai: { fast: { model: "local/test" } } },
  };
  await syncRouterOverrides(directory, overrides);
  const read = async () =>
    JSON.parse((await readFile(file, "utf8")).split("\n").slice(1).join("\n"));
  assert.deepEqual(await read(), overrides);
  await syncRouterOverrides(directory, { activeMode: "budget" });
  assert.deepEqual(await read(), { activeMode: "budget" });
  await registerModelRouter({ location: { directory } }, { enabled: false });
  await assert.rejects(readFile(file), { code: "ENOENT" });
});

test("never overwrites or removes a hand-written or subsequently edited router file", async (t) => {
  const { directory, file } = await project(t);
  const overrides = { activeMode: "quality" };
  await syncRouterOverrides(directory, overrides);
  await appendFile(file, "// user change\n");
  for (const content of [await readFile(file, "utf8"), '{"activeMode":"deep"}']) {
    await writeFile(file, content);
    await assert.rejects(syncRouterOverrides(directory, overrides), /Refusing to overwrite/);
    await syncRouterOverrides(directory);
    assert.equal(await readFile(file, "utf8"), content);
  }
});

test("global setup applies only the trusted layer and preserves manual changes", async (t) => {
  const { directory, file } = await project(t);
  const target = path.join(directory, ".config", "opencode", path.basename(file));
  const setup = async (overrides, ...args) => {
    const router = { enabled: !!overrides, overrides };
    await writeFile(path.join(directory, "cruzness.yml"), JSON.stringify({ router }));
    return spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../scripts/setup-router.mjs", import.meta.url)), ...args],
      {
        cwd: directory,
        env: { ...process.env, HOME: directory, USERPROFILE: directory },
        encoding: "utf8",
      },
    );
  };
  const overrides = {
    activeMode: "budget",
    routing: {
      engine: "advise",
      classifier: { model: "local/decision", timeoutMs: 2000 },
      executor: { maxParallel: 2, integrationChecks: "auto" },
      outcomes: { path: "~/outcomes", halfLifeDays: 7 },
    },
  };
  assert.equal((await setup(overrides)).status, 0);
  const body = await readFile(target, "utf8");
  assert.deepEqual(JSON.parse(body.slice(body.indexOf("\n"))), {
    routing: {
      classifier: { backend: "host", model: "local/decision", timeoutMs: 2000 },
      executor: { integrationChecks: "auto" },
      outcomes: { path: "~/outcomes" },
    },
  });
  await assert.rejects(readFile(file), { code: "ENOENT" });
  await syncRouterOverrides(directory, overrides);
  const projectFile = await readFile(file, "utf8");
  assert.deepEqual(JSON.parse(projectFile.slice(projectFile.indexOf("\n"))), {
    activeMode: "budget",
    routing: { engine: "advise", executor: { maxParallel: 2 }, outcomes: { halfLifeDays: 7 } },
  });
  assert.notEqual((await setup()).status, 0);
  assert.equal(await readFile(target, "utf8"), body);
  assert.equal((await setup({})).status, 0);
  assert.match(await readFile(target, "utf8"), /opencode-go\/jev-1\.14/);
  assert.equal((await setup({}, "--clear")).status, 0);
  await assert.rejects(readFile(target), { code: "ENOENT" });
  await writeFile(target, "// custom");
  assert.match((await setup(overrides)).stderr, /Refusing to overwrite/);
  assert.match((await setup({}, "--clear")).stderr, /Refusing to overwrite/);
  assert.equal(await readFile(target, "utf8"), "// custom");
});

test("preserves ordinary chat classifiers and grader calls", async () => {
  const generate = routerGenerate({
    experimental: { generate: { text: async ({ prompt }) => ({ text: prompt }) } },
    location: { directory: "." },
    model: {
      list: async () => ({ data: [{ providerID: "other", id: "test", type: "decision" }] }),
    },
  });
  for (const prompt of [
    "You classify one software-engineering task for a model router.\n...",
    "Grade the output",
  ]) {
    assert.deepEqual(await generate.text({ model: { providerID: "local", id: "test" }, prompt }), {
      text: prompt,
    });
  }
});

test("/direct skips delegation through tool continuations without changing other turns or children", async () => {
  const hooks = {};
  const session = routerSession({
    hook(name, callback) {
      hooks[name] = callback;
    },
    get: async ({ sessionID }) => (sessionID === "child" ? { parentID: "parent" } : {}),
  });
  session.hook("prompt", (event) => {
    event.prompt.text += " (routed)";
  });
  session.hook("context", (event) => {
    event.system.push("routing protocol");
  });
  const admit = async (sessionID, text, metadata) => {
    const event = { sessionID, prompt: { text }, metadata };
    await hooks.prompt(event);
    return { role: "user", text: event.prompt.text, metadata: event.metadata };
  };
  const request = async (...messages) => {
    const event = { messages, system: [], tools: { subagent: {}, router_verify: {}, read: {} } };
    await hooks.context(event);
    return event;
  };
  const direct = await admit("parent", "Find foo", { cruznessDirect: true });
  assert.equal(direct.text, "Find foo");
  assert.deepEqual((await request(direct)).system, []);
  const normal = await admit("parent", "Find bar");
  assert.deepEqual((await request(direct, normal)).system, ["routing protocol"]);
  const continuation = await request(
    direct,
    { role: "tool" },
    { role: "user", text: "Instructions" },
  );
  assert.deepEqual(continuation.tools, { read: {} });
  assert.deepEqual(continuation.system, []);
  assert.equal((await admit("parent", "/direct Find foo")).text, "Find foo");
  assert.equal((await admit("child", "/direct Find foo")).text, "/direct Find foo (routed)");
});
