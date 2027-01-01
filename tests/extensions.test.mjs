import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { faker } from "@faker-js/faker";
import { readCruznessConfig } from "../src/cruzness-config.mjs";
import { createExtensionPackage } from "../src/extension-package.mjs";
import { loadExtensionPackages } from "../src/extensions.mjs";
import frontend from "../extensions/frontend/extension.mjs";
import security from "../extensions/security/extension.mjs";

faker.seed(31);
const identifier = () => faker.string.alphanumeric({ length: 10, casing: "lower" });
const firstRole = identifier();
const secondRole = identifier();
const builtin = identifier();
const shared = identifier();
const readTool = identifier();
const custom = { name: identifier(), type: "remote", url: faker.internet.url() };
const extension = createExtensionPackage({
  name: identifier(),
  agentTools: { [firstRole]: ["read"], [secondRole]: ["read", "edit"] },
  agentMcpTools: { [firstRole]: { [builtin]: [readTool], [shared]: [readTool] } },
  builtinServers: { [builtin]: { type: "local", command: [identifier()] } },
  builtinRole: firstRole,
  singleRoles: [firstRole],
});

test("discovers extension descriptors with matching agent files and contract docs", async () => {
  const packages = await loadExtensionPackages();
  assert.ok(packages.length > 0);
  for (const { name, roles, directory } of packages) {
    assert.equal(path.basename(directory), name);
    const agents = await readdir(path.join(directory, "agents"));
    assert.deepEqual(
      agents.filter((file) => file.endsWith(".md")).sort(),
      roles.map((role) => `${role}.md`).sort(),
    );
    assert.match(
      await readFile(path.join(directory, "README.md"), "utf8"),
      /ARCHITECTURE\.md#04-extension-packages/,
    );
  }
});

test("applies extension settings independently and reserves MCP names across packages", async (t) => {
  const [first, second] = await loadExtensionPackages();
  const directory = await mkdtemp(path.join(tmpdir(), "cruzness-extensions-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const role = first.roles[0];
  const writeConfig = (extensions) =>
    writeFile(path.join(directory, "cruzness.yml"), JSON.stringify({ extensions }));
  await writeConfig({ [first.name]: { enabled: true, tools: { [role]: custom } } });
  const { extensions } = await readCruznessConfig(directory);
  const { name, ...config } = custom;
  assert.equal(extensions[first.name].enabled, true);
  assert.deepEqual(
    extensions[first.name].servers.filter((s) => !first.builtinNames.includes(s.name)),
    [{ role, name, config }],
  );
  assert.equal(extensions[second.name].enabled, false);

  await writeConfig({ [first.name]: { enabled: identifier() } });
  await assert.rejects(readCruznessConfig(directory), /\.enabled must be a boolean/);

  await writeConfig({
    [first.name]: { tools: { [role]: custom } },
    [second.name]: { tools: { [second.roles[0]]: { ...custom, name: `${name}_other` } } },
  });
  await assert.rejects(readCruznessConfig(directory), /reserved MCP name/);
});

test("SonarQube is opt-in, reserves its name and forwards remote settings by name", (t) => {
  for (const sonarqube of [undefined, { enabled: false }]) {
    assert.deepEqual(
      security.normalize({ sonarqube }).map(({ name }) => name),
      ["rea"],
    );
  }
  for (const sonarqube of [
    null,
    true,
    {},
    { enabled: "false" },
    { enabled: true, url: "invalid" },
    { enabled: true, local: "true" },
    { enabled: true, local: true, extra: false },
  ]) {
    assert.throws(() => security.normalize({ sonarqube }), /extensions\.security\.sonarqube/);
  }
  const tools = { appsec: { ...custom, name: "sonarqube" } };
  assert.throws(() => security.normalize({ tools }), /reserved MCP name/);

  const previous = process.env.SONARQUBE_URL;
  t.after(() => {
    if (previous === undefined) delete process.env.SONARQUBE_URL;
    else process.env.SONARQUBE_URL = previous;
  });
  process.env.SONARQUBE_URL = "https://sonarcloud.io";
  const servers = security.normalize({ sonarqube: { enabled: true } });
  const { command } = servers.find(({ name }) => name === "sonarqube").config;
  assert.deepEqual(command.slice(-7), [
    "-e",
    "SONARQUBE_TOKEN",
    "-e",
    "SONARQUBE_URL",
    "-e",
    "SONARQUBE_ORG",
    "sonarsource/sonarqube-mcp:1.34.0.5518",
  ]);
  const local = security
    .normalize({ sonarqube: { enabled: true, local: true } }, [], "C:/project")
    .find(({ name }) => name === "sonarqube").config.command;
  assert.equal(local[0], "node");
  assert.match(local[1], /scripts[\\/]sonar[\\/]run-sonarqube-mcp\.mjs$/);
  assert.equal(local[2], "C:/project");
});

test("frontend registers one project-aware imagetooling server on its single agent", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "cruzness project $&-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  async function configure(imagetooling) {
    await writeFile(
      path.join(directory, "cruzness.yml"),
      JSON.stringify({ extensions: { frontend: { enabled: true, imagetooling } } }),
    );
    return (await readCruznessConfig(directory)).extensions.frontend.servers;
  }
  function imageConfig(servers) {
    const images = servers.filter(({ name }) => name === "imagetooling");
    assert.equal(images.length, 1);
    return images[0].config;
  }
  const defaults = await configure();
  assert.deepEqual(imageConfig(defaults), {
    type: "local",
    protocol: "2026-07-28",
    disabled: false,
    command: [
      "docker",
      "run",
      "-i",
      "--rm",
      "--workdir",
      "/workspace",
      "--mount",
      `type=bind,src=${directory},dst=/workspace`,
      "ghcr.io/javizuurc/imagetooling:latest",
    ],
  });
  assert.equal(imageConfig(frontend.normalize()).disabled, true);

  const override = {
    type: "local",
    command: ["docker", "run", "-i", "-v", "__PROJECT_DIRECTORY__:/app", "custom-image"],
    protocol: "legacy",
    enabled: true,
    environment: { MODE: "test" },
  };
  const servers = await configure(override);
  assert.deepEqual(imageConfig(servers), {
    type: "local",
    command: ["docker", "run", "-i", "-v", `${directory}:/app`, "custom-image"],
    protocol: "legacy",
    disabled: false,
    environment: { MODE: "test" },
  });
  assert.equal(imageConfig(frontend.normalize({ imagetooling: override })).disabled, true);
  for (const rules of Object.values(frontend.agentPermissions(servers))) {
    assert.equal(rules.filter(({ action }) => action === "imagetooling_*").length, 1);
  }
  const disabled = await configure({ enabled: false });
  assert.equal(imageConfig(disabled).disabled, true);
  assert.ok(
    !frontend.agentPermissions(disabled).frontend.some(({ action }) => action === "imagetooling_*"),
  );
  await assert.rejects(configure(null), /extensions\.frontend\.imagetooling/);
  for (const invalid of [
    { type: "remote", url: "https://example.test" },
    { command: [] },
    { command: [" "] },
    { command: ["docker", 1] },
    { enabled: "false" },
    { disabled: true },
    { protocol: "unknown" },
    { cwd: " " },
    { environment: { MODE: false } },
  ]) {
    await assert.rejects(
      configure({ ...override, ...invalid }),
      /extensions\.frontend\.imagetooling/,
    );
  }
  for (const name of ["imagetooling", "imagetooling_extra"]) {
    const tools = { frontend: { ...override, name } };
    assert.throws(() => frontend.normalize({ tools, imagetooling: override }), /reserved MCP name/);
  }
});

test("validates untrusted definitions before building permissions or registering tools", () => {
  for (const [tools, message] of [
    [{ [identifier()]: custom }, /unknown .* role/],
    [{ [firstRole]: [custom] }, /single server definition/],
    [{ [secondRole]: [{ type: "local", command: [] }] }, /command array/],
    [{ [secondRole]: { type: "remote" } }, /url string/],
    [
      { [secondRole]: [custom, { ...custom, name: `${custom.name}_nested` }] },
      /overlapping MCP name/,
    ],
    [{ [secondRole]: { ...custom, name: builtin } }, /reserved MCP name/],
  ]) {
    assert.throws(() => extension.normalize({ tools }), message);
  }
});

test("legacy frontend tool groups remain aliases for the frontend agent", () => {
  const remote = { type: "remote", url: "https://example.test/mcp" };
  const servers = frontend.normalize({
    tools: {
      ui: remote,
      seo: { ...remote, name: "my-seo" },
      analytics: [remote, { ...remote, name: "my-traffic", disabled: true }],
    },
  });
  const permissions = frontend.agentPermissions(servers);
  assert.deepEqual(Object.keys(permissions), ["frontend"]);
  const grants = permissions.frontend
    .filter((rule) => rule.effect === "allow")
    .map((rule) => rule.action);
  for (const name of ["ui", "my-seo", "analytics"]) assert.ok(grants.includes(`${name}_*`));
  assert.ok(!grants.includes("my-traffic_*"));
  assert.throws(() => frontend.normalize({ tools: { seo: [remote] } }), /single server/);
  assert.throws(
    () => frontend.normalize({ tools: { ui: remote, frontend: { ...remote, name: "ui_more" } } }),
    /overlapping MCP name/,
  );
});

test("frontend defaults to managed blood-browser and Playwright, with Chromium opt-in", () => {
  const servers = frontend.normalize();
  const server = (name) => servers.find(({ name: serverName }) => serverName === name).config;
  const browser = server("blood-browser");
  assert.equal(browser.type, "local");
  assert.equal(browser.disabled, false);
  assert.equal(browser.command[0], "node");
  assert.match(browser.command[1], /blood-browser\.mjs$/);
  assert.deepEqual(JSON.parse(browser.command[2]), {
    backend: "npx",
    command: ["npx"],
    version: "0.1.14",
  });
  assert.equal(server("playwright").disabled, false);
  assert.deepEqual(server("playwright").command, [
    "node",
    browser.command[1],
    JSON.stringify({ backend: "npx", command: ["npx"], version: "0.1.14" }),
    "playwright",
  ]);
  assert.equal(server("chrome-devtools").disabled, true);
  const alternatives = frontend.normalize({
    "blood-browser": { disabled: true },
    playwright: { enabled: true },
    "chrome-devtools": { disabled: false },
  });
  const actions = frontend.agentPermissions(alternatives).frontend.map(({ action }) => action);
  assert.ok(actions.includes("chrome-devtools_*"));
  assert.ok(!actions.includes("blood-browser_*"));
  assert.ok(!actions.includes("playwright_*"));
  assert.ok(
    frontend
      .agentPermissions(frontend.normalize({ playwright: { enabled: true } }))
      .frontend.some(({ action }) => action === "playwright_*"),
  );
  assert.ok(
    frontend.agentPermissions(servers).frontend.some(({ action }) => action === "blood-browser_*"),
  );

  const override = frontend
    .normalize({
      "blood-browser": { enabled: false, backend: "local", command: ["bb"], port: 4321 },
    })
    .find(({ name }) => name === "blood-browser").config;
  assert.equal(override.disabled, true);
  assert.ok(
    !frontend
      .agentPermissions(frontend.normalize({ "blood-browser": { enabled: false } }))
      .frontend.some(({ action }) => action === "blood-browser_*"),
  );
  assert.deepEqual(JSON.parse(override.command[2]), {
    backend: "local",
    command: ["bb"],
    version: "0.1.14",
    port: 4321,
  });
  const docker = frontend
    .normalize({ "blood-browser": { backend: "docker" } })
    .find(({ name }) => name === "blood-browser").config;
  assert.deepEqual(JSON.parse(docker.command[2]), {
    backend: "docker",
    command: ["docker"],
    version: "0.1.14",
  });
  const inherited = frontend.normalize({
    "blood-browser": { backend: "local", version: "0.2.0", command: ["bb"], port: 4321 },
  });
  const playwright = inherited.find(({ name }) => name === "playwright").config;
  assert.equal(playwright.disabled, false);
  assert.deepEqual(playwright.command, [
    "node",
    inherited.find(({ name }) => name === "blood-browser").config.command[1],
    JSON.stringify({ backend: "local", command: ["bb"], version: "0.2.0" }),
    "playwright",
  ]);
  assert.equal(
    frontend
      .normalize({
        "blood-browser": { disabled: true },
        playwright: { enabled: true },
      })
      .find(({ name }) => name === "playwright").config.disabled,
    true,
  );
  assert.equal(
    frontend.normalize({ playwright: { disabled: true } }).find(({ name }) => name === "playwright")
      .config.disabled,
    true,
  );
  for (const invalid of [
    { enabled: "yes" },
    { enabled: true, disabled: true },
    { backend: "remote" },
    { version: "latest" },
    { port: 0 },
    { port: 65536 },
    { command: [] },
    { extra: true },
  ]) {
    assert.throws(
      () => frontend.normalize({ "blood-browser": invalid }),
      /extensions\.frontend\.blood-browser/,
    );
  }
});

test("grants exact MCP actions and keeps custom servers isolated by role", () => {
  const permissions = extension.agentPermissions(
    extension.normalize({ tools: { [secondRole]: custom } }),
  );
  const actions = (role) => permissions[role].filter(({ resource }) => resource === "*");
  assert.deepEqual(actions(firstRole), [
    { action: "*", resource: "*", effect: "deny" },
    { action: "read", resource: "*", effect: "allow" },
    { action: `${builtin}_${readTool}`, resource: "*", effect: "allow" },
    { action: `${shared}_${readTool}`, resource: "*", effect: "allow" },
  ]);
  assert.deepEqual(
    actions(secondRole).map(({ action }) => action),
    ["*", "read", "edit", `${custom.name}_*`],
  );
});

test("rejects normalized namespace collisions before publishing any MCP server", async () => {
  const existing = `${custom.name.toUpperCase()}_other`;
  const servers = extension.normalize({ tools: { [secondRole]: custom } });
  const registered = new Map([[existing, {}]]);
  const context = {
    mcp: {
      transform: async (apply) =>
        apply({ list: () => [...registered], set: (name, config) => registered.set(name, config) }),
    },
  };
  await assert.rejects(extension.registerMcpServers(context, servers), /namespace collision/);
  assert.deepEqual([...registered.keys()], [existing]);
  registered.clear();
  await extension.registerMcpServers(context, servers);
  assert.deepEqual([...registered.keys()], [custom.name, builtin]);
});
