import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { registerExtensionContent } from "../src/extension-plugin.mjs";
import {
  deployAgentPermissions,
  deployAgentRoles,
  normalizeDeployTools,
  registerDeployMcpServers,
} from "../src/deploy-config.mjs";

const remote = { type: "remote", url: "https://example.test/mcp" };

async function registeredServers(options) {
  let transform;
  await registerDeployMcpServers(
    { mcp: { transform: async (callback) => (transform = callback) } },
    options,
  );
  const servers = new Map();
  transform?.({ list: () => [], set: (name, config) => servers.set(name, config) });
  return servers;
}

describe("CruzNess deploy package", () => {
  it("registers Dokploy as the built-in release server alongside configured role servers", async () => {
    const servers = await registeredServers({
      enabled: true,
      tools: {
        ci: { ...remote, name: "build-logs" },
        release: { ...remote, name: "extra-metrics" },
      },
    });

    assert.deepEqual([...servers.keys()], ["build-logs", "extra-metrics", "dokploy"]);
    const dokploy = servers.get("dokploy");
    assert.deepEqual(dokploy.command, ["npx", "-y", "@dokploy/mcp@0.30.7"]);
    assert.equal(dokploy.type, "local");
    assert.equal(dokploy.environment.DOKPLOY_URL, "{env:DOKPLOY_URL}");
    assert.equal(dokploy.environment.DOKPLOY_API_KEY, "{env:DOKPLOY_API_KEY}");
    assert.equal(dokploy.environment.DOKPLOY_ENABLED_TAGS, "project,application,deployment");
    assert.equal(dokploy.environment.DOKPLOY_REDACT_ENV, "true");
  });

  it("accepts the YAML example from the deploy guide", async () => {
    const { readCruznessConfig } = await import("../src/cruzness-config.mjs");
    const guide = await readFile(
      new URL("../extensions/deploy/README.md", import.meta.url),
      "utf8",
    );
    const examples = [...guide.matchAll(/```yaml\r?\n([\s\S]*?)\r?\n```/g)];
    assert.equal(examples.length, 1, "the guide keeps one YAML example in sync with the code");
    const directory = await mkdtemp(path.join(os.tmpdir(), "cruzness-deploy-guide-"));
    try {
      await writeFile(path.join(directory, "cruzness.yml"), examples[0][1]);
      const config = await readCruznessConfig(directory);
      assert.equal(config.deploy, true);
      assert.deepEqual(config.deployTools, {});
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("registers nothing while disabled and Dokploy when enabled", async () => {
    assert.equal((await registeredServers({ enabled: false })).size, 0);
    assert.deepEqual(
      [...(await registeredServers({ enabled: true, tools: {} })).keys()],
      ["dokploy"],
    );
  });

  it("rejects unknown roles and invalid definitions", () => {
    assert.throws(
      () => normalizeDeployTools({ containers: remote }),
      /unknown extensions\.deploy\.tools role/,
    );
    assert.throws(() => normalizeDeployTools({ ci: { type: "remote" } }), /must have a url string/);
    assert.throws(
      () => normalizeDeployTools({ ci: { type: "local", command: [] } }),
      /non-empty command array/,
    );
    assert.throws(() => normalizeDeployTools({ ci: [] }), /must not be empty/);
    assert.throws(() => normalizeDeployTools([]), /must be a YAML mapping/);
  });

  it("rejects duplicate, overlapping, and reserved MCP names", () => {
    assert.throws(
      () =>
        normalizeDeployTools({
          ci: [
            { ...remote, name: "logs" },
            { ...remote, name: "logs_extra" },
          ],
        }),
      /duplicate or overlapping/,
    );
    for (const name of ["dokploy", "dokploy_custom"]) {
      assert.throws(() => normalizeDeployTools({ ci: { ...remote, name } }), /reserved MCP name/);
    }
    assert.throws(
      () => normalizeDeployTools({ ci: { ...remote, name: "github" } }, ["github"]),
      /reserved MCP name/,
    );
  });

  it("ships one agent per role with agnostic user-provided tools", async () => {
    const directory = new URL("../extensions/deploy/agents/", import.meta.url);
    const files = (await readdir(directory))
      .filter((name) => name.endsWith(".md"))
      .map((name) => name.slice(0, -3))
      .sort();
    assert.deepEqual([...deployAgentRoles].sort(), files);

    for (const role of deployAgentRoles) {
      const agent = await readFile(new URL(`${role}.md`, directory), "utf8");
      assert.match(agent, /^description: .+$/m);
      assert.match(agent, /^mode: all$/m);
      assert.doesNotMatch(agent, /^tools:/m);
      assert.doesNotMatch(
        agent,
        /\b(?:dokploy|github|sonarqube|semgrep)\b|localhost|127\.0\.0\.1/i,
      );
    }
  });

  it("vendors release-checklist and pins docker-build-strategies", async () => {
    const checklist = await readFile(
      new URL("../extensions/deploy/skills/release-checklist/SKILL.md", import.meta.url),
      "utf8",
    );
    assert.match(checklist, /^name: /m);
    assert.match(checklist, /^description: /m);
    assert.match(checklist, /rollback/i);

    const lock = JSON.parse(
      await readFile(new URL("../extensions/deploy/skills-lock.json", import.meta.url), "utf8"),
    );
    assert.deepEqual(Object.keys(lock.skills), ["docker-build-strategies"]);
    const entry = lock.skills["docker-build-strategies"];
    assert.equal(entry.source, "docker/skills");
    assert.equal(entry.sourceType, "github");
    assert.match(entry.commit, /^[0-9a-f]{40}$/);
    assert.ok(entry.sourceSkillPath.endsWith("/SKILL.md"));
  });

  it("lists every deploy skill in the registry and ships it in the package", async () => {
    const registry = await readFile(
      new URL("../extensions/deploy/skills/REGISTRY.md", import.meta.url),
      "utf8",
    );
    const packageManifest = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8"),
    );
    assert.ok(packageManifest.files.includes("extensions/deploy/skills-lock.json"));
    assert.ok(packageManifest.files.includes("extensions/deploy/skills/REGISTRY.md"));
    assert.ok(
      packageManifest.files.includes("extensions/deploy/skills/release-checklist/SKILL.md"),
    );
    assert.ok(packageManifest.files.includes("extensions/deploy/scripts/"));
    assert.ok(!packageManifest.files.includes("extensions/deploy/"));
    assert.ok(registry.includes("`docker-build-strategies`"));
  });

  it("registers both agents and the vendored skill through the shared helper", async () => {
    const agents = new Map();
    const skills = new Map();
    const context = {
      agent: {
        transform: async (callback) =>
          callback({
            get: (id) => agents.get(id),
            update: (id, update) => {
              const agent = {};
              update(agent);
              agents.set(id, agent);
            },
          }),
      },
      skill: {
        transform: async (callback) =>
          callback({
            get: (id) => skills.get(id),
            add: (skill) => skills.set(skill.id, skill),
          }),
      },
    };
    await registerExtensionContent(context, {
      directory: fileURLToPath(new URL("../extensions/deploy/", import.meta.url)),
      name: "deploy",
      roles: deployAgentRoles,
      permissions: deployAgentPermissions({}),
      Skill: {
        ID: { make: (id) => id },
        Name: { make: (name) => name },
        Info: { fields: { path: { make: (file) => file } } },
      },
    });

    assert.deepEqual([...agents.keys()].sort(), ["deploy/ci", "deploy/release"]);
    assert.deepEqual([...skills.keys()].sort(), ["release-checklist"]);
    assert.match(agents.get("deploy/ci").system, /CI pipeline agent/);
    assert.deepEqual(agents.get("deploy/ci").permissions, deployAgentPermissions().ci);
  });

  it("grants exact read-only MCP tools instead of whole namespaces", () => {
    const permissions = deployAgentPermissions({
      release: { ...remote, name: "extra" },
    });
    const allows = (role, action) =>
      permissions[role].some(
        (rule) => rule.action === action && rule.resource === "*" && rule.effect === "allow",
      );

    for (const role of deployAgentRoles) {
      assert.deepEqual(permissions[role][0], { action: "*", resource: "*", effect: "deny" });
    }

    assert.ok(allows("ci", "github_actions_list"));
    assert.ok(allows("ci", "github_actions_get"));
    assert.ok(allows("ci", "github_get_job_logs"));
    assert.ok(!allows("ci", "github_*"));
    assert.ok(!allows("ci", "github_actions_run_trigger"));
    assert.ok(allows("ci", "edit"));

    assert.ok(allows("release", "dokploy_project-all"));
    assert.ok(allows("release", "dokploy_application-readLogs"));
    assert.ok(allows("release", "dokploy_deployment-all"));
    assert.ok(allows("release", "dokploy_deployment-readLogs"));
    assert.ok(!allows("release", "dokploy_*"));
    assert.ok(!allows("release", "dokploy_application-deploy"));
    assert.ok(!allows("release", "github_actions_list"));
    assert.ok(!allows("release", "edit"));
    assert.ok(!allows("release", "shell"));

    assert.ok(allows("release", "extra_*"), "user-declared servers keep their namespace");
  });
});
