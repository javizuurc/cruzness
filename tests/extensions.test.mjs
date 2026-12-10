import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { faker } from "@faker-js/faker";
import { readCruznessConfig } from "../src/cruzness-config.mjs";
import { createExtensionPackage } from "../src/extension-package.mjs";
import { loadExtensionPackages } from "../src/extensions.mjs";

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
  assert.deepEqual(extensions[first.name], { enabled: true, servers: [{ role, name, config }] });
  assert.equal(extensions[second.name].enabled, false);

  await writeConfig({ [first.name]: { enabled: identifier() } });
  await assert.rejects(readCruznessConfig(directory), /\.enabled must be a boolean/);

  await writeConfig({
    [first.name]: { tools: { [role]: custom } },
    [second.name]: { tools: { [second.roles[0]]: { ...custom, name: `${name}_other` } } },
  });
  await assert.rejects(readCruznessConfig(directory), /reserved MCP name/);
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
    assert.throws(() => extension.normalize(tools), message);
  }
});

test("grants exact MCP actions and keeps custom servers isolated by role", () => {
  const permissions = extension.agentPermissions(extension.normalize({ [secondRole]: custom }));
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
  const servers = extension.normalize({ [secondRole]: custom });
  const registered = new Map([[existing, {}]]);
  const context = {
    mcp: {
      transform: async (apply) =>
        apply({ list: () => [...registered], set: (name, config) => registered.set(name, config) }),
    },
  };
  await assert.rejects(extension.registerMcpServers(context, { servers }), /namespace collision/);
  assert.deepEqual([...registered.keys()], [existing]);
  registered.clear();
  await extension.registerMcpServers(context, { servers });
  assert.deepEqual([...registered.keys()], [custom.name, builtin]);
});
