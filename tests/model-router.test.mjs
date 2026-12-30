import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  registerModelRouter,
  routerGenerate,
  routerSession,
  routerTools,
  specialistRouting,
  syncRouterOverrides,
} from "../src/model-router.mjs";
import { graphMutations, graphQueries } from "../src/codebase-memory.mjs";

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

test("keeps extension models dynamic and preserves unrelated user tiers", async (t) => {
  const { directory, file } = await project(t);
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "opencode-model-router/server.ts") {
        return {
          url: "data:text/javascript,export default { setup() {} }",
          shortCircuit: true,
        };
      }
      if (specifier.endsWith("/classify/index.ts")) {
        return {
          url: "data:text/javascript,export const classify = () => ({})",
          shortCircuit: true,
        };
      }
      if (specifier === "opencode-model-router/src/router/config.ts") {
        return {
          url: "data:text/javascript,export const loadConfig = () => ({ activePreset: 'test', presets: { test: { medium: {} } } })",
          shortCircuit: true,
        };
      }
      return nextResolve(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const agents = new Map([
    [
      "fast",
      {
        mode: "subagent",
        permissions: [
          { action: "*", resource: "*", effect: "deny" },
          { action: "read", resource: "*", effect: "allow" },
          { action: "codebase-memory_trace_path", resource: "*", effect: "deny" },
        ],
      },
    ],
    ["medium", { model: { providerID: "fixture", id: "review", variant: "high" } }],
    ["security/appsec", { mode: "all", permissions: [{ action: "*", effect: "deny" }] }],
  ]);
  const context = {
    location: { directory },
    plugin: { list: async () => ({ data: [] }) },
    command: { transform: async () => {} },
    tool: { hook() {}, transform() {} },
    session: {},
    model: {},
    experimental: { generate: {} },
    agent: {
      async transform(apply) {
        apply({
          get: (id) => agents.get(id),
          update: (id, update) => update(agents.get(id)),
        });
      },
    },
  };
  const extensions = { security: { enabled: true }, frontend: { enabled: false } };
  const read = async () =>
    JSON.parse((await readFile(file, "utf8")).split("\n").slice(1).join("\n"));
  await registerModelRouter(context, { enabled: true }, extensions);
  await assert.rejects(readFile(file), { code: "ENOENT" });
  assert.deepEqual(agents.get("security/appsec"), {
    mode: "all",
    permissions: [{ action: "*", effect: "deny" }],
  });
  const permissions = agents.get("fast").permissions;
  assert.equal(
    permissions.findLast(({ action }) => action === "codebase-memory_trace_path").effect,
    "deny",
  );
  // Query-only allow rules are inserted after the default deny; explicit user
  // restrictions later in the list still win.
  const allowIndex = permissions.findIndex(
    ({ action, effect }) => action === graphQueries[0] && effect === "allow",
  );
  assert.ok(allowIndex > 0);
  for (const [index, action] of graphQueries.entries()) {
    assert.equal(permissions[allowIndex + index].action, action);
    assert.equal(permissions[allowIndex + index].effect, "allow");
  }
  assert.equal(
    permissions.findLast(({ action }) => action === "codebase-memory_trace_path").effect,
    "deny",
  );
  for (const action of graphMutations) {
    assert.equal(permissions.findLast((rule) => rule.action === action).effect, "deny", action);
  }
  const overrides = {
    subagentTiers: {
      "security/appsec": "fast",
      "security/pentest": "heavy",
      "custom/agent": "fast",
    },
  };
  await registerModelRouter(context, { enabled: true, overrides }, extensions);
  assert.deepEqual(await read(), {
    subagentTiers: {
      "custom/agent": "fast",
    },
  });
  await registerModelRouter(
    context,
    { enabled: true, overrides: { subagentTiers: { "custom/agent": "fast" } } },
    { security: { enabled: false }, frontend: { enabled: false } },
  );
  assert.deepEqual(await read(), { subagentTiers: { "custom/agent": "fast" } });
  await registerModelRouter(context, { enabled: true });
  await assert.rejects(readFile(file), { code: "ENOENT" });
});

test("delegates by task, refreshes presets and restricts fast specialist tools", async () => {
  const agent = "deploy/ci";
  const child = { agent, parentID: "parent", model: { providerID: "test", id: "fast" } };
  const hooks = {};
  const session = {
    hook: (name, callback) => (hooks[name] = callback),
    get: async () => child,
    context: async () => [],
  };
  const lookup = { class: "search", risk: "low", confidence: 0.8, scope: "single", needs: [] };
  const tasks = {
    lookup,
    uncertain: { ...lookup, confidence: 0.5 },
    edit: { ...lookup, needs: ["edit"] },
    web: { ...lookup, needs: ["web"] },
    risky: { ...lookup, risk: "high" },
    debug: { ...lookup, class: "debug", scope: "multi" },
  };
  const routing = specialistRouting([agent, "security/appsec"], ({ prompt }) => tasks[prompt]);
  let providerID = "test";
  const editor = {
    get: (id) =>
      id.includes("/")
        ? { description: "Check pipelines" }
        : { model: { providerID, id, variant: id === "heavy" ? "high" : undefined } },
  };
  routing.refresh(editor);
  routerSession(session, routing).hook("context", () => {});
  const before = routerTools({ session, tool: session }, routing).hook("execute.before", () => {});
  const delegate = async (prompt, sessionID) => {
    const input = { agent, prompt, sessionID, model: "test/incorrect" };
    await before({ tool: "subagent", input });
    assert.equal(input.agent, agent);
    return input.model;
  };
  assert.equal(await delegate("lookup"), "test/fast");
  assert.equal(await delegate("uncertain"), "test/medium");
  assert.equal(await delegate("edit", "child"), "test/medium");
  assert.equal(await delegate("web"), "test/medium");
  assert.equal(await delegate("risky"), "test/heavy#high");
  assert.equal(await delegate("debug"), "test/heavy#high");
  const parent = {
    messages: [],
    system: [],
    tools: {
      subagent: { description: "", input: { properties: { agent: { enum: [agent, "fast"] } } } },
    },
  };
  await hooks.context(parent);
  assert.match(parent.system[0].text, /deploy\/ci: Check pipelines/);
  assert.doesNotMatch(parent.system[0].text, /security\/appsec/);
  const request = {
    ...child,
    messages: [],
    system: [],
    tools: {
      read: {},
      webfetch: {},
      websearch: {},
      skill: {},
      execute: {},
      edit: {},
      custom_mutation: {},
      ...Object.fromEntries([...graphQueries, ...graphMutations].map((name) => [name, {}])),
    },
  };
  await hooks.context(request);
  assert.deepEqual(Object.keys(request.tools), ["read", "websearch", "skill", ...graphQueries]);
  await assert.rejects(before({ agent, tool: "edit", sessionID: "child" }), /Read-only/);
  child.model.id = "medium";
  await before({ agent, tool: "edit", sessionID: "child" });
  providerID = "updated";
  routing.refresh(editor);
  assert.equal(await delegate("lookup"), "updated/fast");
  routing.refresh({ get: (id) => editor.get(id === "fast" ? "heavy" : id) });
  assert.equal(await delegate("lookup"), "updated/medium");
  await assert.rejects(
    before({ tool: "subagent", input: { agent: "security/appsec", sessionID: "child" } }),
    /same specialist/,
  );
});

test("never overwrites or removes a hand-written or subsequently edited router file", async (t) => {
  const { directory, file } = await project(t);
  const overrides = { activeMode: "quality" };
  await syncRouterOverrides(directory, overrides);
  await appendFile(file, "// user change\n");
  for (const content of [await readFile(file, "utf8"), '{"activeMode":"deep"}']) {
    await writeFile(file, content);
    await syncRouterOverrides(directory, overrides);
    await syncRouterOverrides(directory);
    assert.equal(await readFile(file, "utf8"), content);
  }
});

test("rejects linked router files without changing their targets", async (t) => {
  const { directory, file } = await project(t);
  const target = path.join(directory, "custom.jsonc");
  await writeFile(target, "{}");
  await mkdir(path.dirname(file));
  try {
    await symlink(target, file);
  } catch (error) {
    if (error.code !== "EPERM") throw error;
    t.skip("Creating file symlinks requires permission on this host");
    return;
  }
  await assert.rejects(syncRouterOverrides(directory, { activeMode: "budget" }), /linked/);
  assert.equal(await readFile(target, "utf8"), "{}");
});

test("rejects linked router folders without changing their targets", async (t) => {
  const { directory, file } = await project(t);
  const folder = path.join(directory, "linked-config");
  await mkdir(folder);
  await symlink(folder, path.dirname(file), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(syncRouterOverrides(directory, { activeMode: "budget" }), /linked/);
  assert.deepEqual(await readdir(folder), []);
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
  const denied = await setup(overrides);
  assert.notEqual(denied.status, 0);
  assert.match(denied.stderr, /--trust-project/);
  await assert.rejects(readFile(target), { code: "ENOENT" });
  assert.equal((await setup(overrides, "--trust-project")).status, 0);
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
  assert.match((await setup({})).stderr, /--trust-project/);
  assert.equal(await readFile(target, "utf8"), body);
  assert.equal((await setup({}, "--trust-project")).status, 0);
  assert.match(await readFile(target, "utf8"), /opencode-go\/jev-1\.14/);
  assert.equal((await setup({}, "--clear")).status, 0);
  await assert.rejects(readFile(target), { code: "ENOENT" });
  await writeFile(target, "// custom");
  assert.match((await setup(overrides, "--trust-project")).stderr, /Refusing to overwrite/);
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

test("/direct permits only explore through continuations without leaking into other turns", async () => {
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
  const subagent = {
    description: "Delegate a task",
    input: {
      type: "object",
      properties: { agent: { type: "string", enum: ["fast", "explore", "medium"] } },
    },
  };
  const request = async (...messages) => {
    const event = {
      messages,
      system: [],
      tools: { subagent, router_verify: {}, read: {} },
    };
    await hooks.context(event);
    return event;
  };
  const direct = await admit("parent", "Find foo", { cruznessDirect: true });
  assert.equal(direct.text, "Find foo");
  assert.deepEqual((await request(direct)).system, []);
  const normal = await admit("parent", "Find bar");
  const routed = await request(direct, normal);
  assert.deepEqual(routed.system, ["routing protocol"]);
  assert.deepEqual(routed.tools.subagent.input.properties.agent.enum, ["fast", "medium"]);
  assert.deepEqual(subagent.input.properties.agent.enum, ["fast", "explore", "medium"]);
  const continuation = await request(
    direct,
    { role: "tool" },
    { role: "user", text: "Instructions" },
  );
  assert.deepEqual(Object.keys(continuation.tools), ["subagent", "read"]);
  assert.deepEqual(continuation.tools.subagent.input.properties.agent.enum, ["explore"]);
  assert.match(continuation.tools.subagent.description, /explore/);
  assert.deepEqual(continuation.system, []);
  assert.equal((await admit("parent", "/direct Find foo")).text, "Find foo");
  assert.equal((await admit("child", "/direct Find foo")).text, "/direct Find foo (routed)");
});

test("enforces the actual delegation target even for forged input and resumed sessions", async () => {
  const session = {
    context: async () => [
      { type: "user", metadata: { cruznessDirect: true } },
      { type: "synthetic" },
      { type: "assistant", id: "direct" },
      { type: "user", metadata: { cruznessDirect: false } },
      { type: "assistant", id: "normal" },
    ],
    get: async ({ sessionID }) => ({ agent: sessionID === "other" ? "medium" : "explore" }),
  };
  let execute;
  let routed = 0;
  const tool = {
    hook(name, hook) {
      execute = hook;
    },
  };
  routerTools({ tool, session }).hook("execute.before", (event) => {
    routed++;
    if (event.input?.redirect) event.input.agent = "medium";
  });
  const call = (messageID, agent, sessionID, redirect) =>
    execute({
      tool: "subagent",
      messageID,
      sessionID: "parent",
      input: { agent, sessionID, redirect },
    });
  await call("direct", "explore");
  await assert.rejects(call("direct", "fast"), /only permits explore/);
  await assert.rejects(call("direct", "explore", "other"), /only permits explore/);
  assert.equal(routed, 1);
  await assert.rejects(call("direct", "explore", undefined, true), /only permits explore/);
  await assert.rejects(call("normal", "explore"), /Use fast/);
  await assert.rejects(call("normal", "fast", "exploration"), /Use fast/);
  await call("normal", "fast");
  await call("normal", "medium", "other");
  await execute({ tool: "read" });
  assert.equal(routed, 5);
});
