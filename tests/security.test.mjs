import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { registerExtensionContent } from "../src/extension-plugin.mjs";
import {
  normalizeSecurityTools,
  registerSecurityMcpServers,
  securityAgentPermissions,
  securityAgentRoles,
} from "../src/security-config.mjs";

const remote = { type: "remote", url: "https://example.test/mcp" };

async function registeredServers(options) {
  let transform;
  await registerSecurityMcpServers(
    { mcp: { transform: async (callback) => (transform = callback) } },
    options,
  );
  const servers = new Map();
  transform?.({ list: () => [], set: (name, config) => servers.set(name, config) });
  return servers;
}

describe("CruzNess security package", () => {
  it("registers built-in REA and SonarQube alongside configured role servers", async () => {
    const servers = await registeredServers({
      enabled: true,
      tools: {
        appsec: { ...remote, name: "socket" },
        pentest: { ...remote, name: "burp" },
      },
    });

    assert.deepEqual([...servers.keys()], ["socket", "burp", "rea", "sonarqube"]);
    assert.deepEqual(servers.get("rea").command, ["npx", "-y", "rea-agents@6.9.0", "mcp"]);
    assert.equal(servers.get("sonarqube").type, "local");
    assert.ok(servers.get("sonarqube").command.includes("sonarsource/sonarqube-mcp"));
    assert.equal(servers.get("sonarqube").environment, undefined);
  });

  it("accepts the YAML example from the security guide", async () => {
    const { readCruznessConfig } = await import("../src/cruzness-config.mjs");
    const guide = await readFile(
      new URL("../extensions/security/README.md", import.meta.url),
      "utf8",
    );
    const examples = [...guide.matchAll(/```yaml\r?\n([\s\S]*?)\r?\n```/g)];
    assert.equal(examples.length, 1, "the guide keeps one YAML example in sync with the code");
    const directory = await mkdtemp(path.join(os.tmpdir(), "cruzness-security-guide-"));
    try {
      await writeFile(path.join(directory, "cruzness.yml"), examples[0][1]);
      const config = await readCruznessConfig(directory);
      assert.equal(config.security, true);
      assert.deepEqual(
        config.securityTools.appsec.map(({ name }) => name),
        ["semgrep", "trivy", "socket"],
      );
      assert.equal(config.securityTools.pentest.name, "burp");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("registers nothing while disabled and built-ins when enabled", async () => {
    assert.equal((await registeredServers({ enabled: false })).size, 0);
    assert.deepEqual(
      [...(await registeredServers({ enabled: true, tools: {} })).keys()],
      ["rea", "sonarqube"],
    );
  });

  it("rejects unknown roles, a pentest list, and invalid definitions", () => {
    assert.throws(
      () => normalizeSecurityTools({ cloud: remote }),
      /unknown extensions\.security\.tools role/,
    );
    assert.throws(
      () => normalizeSecurityTools({ pentest: [remote] }),
      /pentest must be a single server definition/,
    );
    assert.throws(
      () => normalizeSecurityTools({ appsec: { type: "remote" } }),
      /must have a url string/,
    );
    assert.throws(
      () => normalizeSecurityTools({ appsec: { type: "local", command: [] } }),
      /non-empty command array/,
    );
    assert.throws(() => normalizeSecurityTools([]), /must be a YAML mapping/);
  });

  it("rejects duplicate, overlapping, and reserved MCP names", () => {
    assert.throws(
      () =>
        normalizeSecurityTools({
          appsec: [
            { ...remote, name: "sonar" },
            { ...remote, name: "sonar_db" },
          ],
        }),
      /duplicate or overlapping/,
    );
    for (const name of ["sonarqube", "sonarqube_custom"]) {
      assert.throws(
        () => normalizeSecurityTools({ appsec: { ...remote, name } }),
        /reserved MCP name/,
      );
    }
    assert.throws(
      () => normalizeSecurityTools({ appsec: { ...remote, name: "github" } }, ["github"]),
      /reserved MCP name/,
    );
  });

  it("passes environment references through untouched", () => {
    const tools = normalizeSecurityTools({
      appsec: {
        name: "sonar-scanner",
        type: "local",
        command: ["docker", "run", "-e", "SONARQUBE_TOKEN", "sonarsource/sonarqube-mcp"],
        environment: {
          SONARQUBE_TOKEN: "{env:SONARQUBE_TOKEN}",
          SONARQUBE_URL: "https://sonarqube.example.test",
        },
      },
    });
    assert.equal(tools.appsec.environment.SONARQUBE_TOKEN, "{env:SONARQUBE_TOKEN}");
  });

  it("documents the SonarQube variables in .env.example", async () => {
    const env = await readFile(new URL("../.env.example", import.meta.url), "utf8");
    assert.match(env, /^SONARQUBE_TOKEN=/m);
    assert.match(env, /^SONARQUBE_URL=/m);
  });

  it("ships one agent per role with agnostic user-provided tools", async () => {
    const directory = new URL("../extensions/security/agents/", import.meta.url);
    const files = (await readdir(directory))
      .filter((name) => name.endsWith(".md"))
      .map((name) => name.slice(0, -3))
      .sort();
    assert.deepEqual([...securityAgentRoles].sort(), files);

    for (const role of securityAgentRoles) {
      const agent = await readFile(new URL(`${role}.md`, directory), "utf8");
      assert.match(agent, /^description: .+$/m);
      assert.match(agent, /^mode: all$/m);
      assert.ok(agent.includes("user-provided") || agent.includes("user configured"));
      assert.doesNotMatch(agent, /^tools:/m);
      assert.doesNotMatch(
        agent,
        /\b(?:sonarqube|snyk|socket|gitguardian|semgrep|trivy|burp|zap)\b|localhost|127\.0\.0\.1/i,
      );
    }
  });

  it("vendors threat-model and leaves security-review in the core baseline", async () => {
    const threatModel = await readFile(
      new URL("../extensions/security/skills/threat-model/SKILL.md", import.meta.url),
      "utf8",
    );
    assert.match(threatModel, /^name: /m);
    assert.match(threatModel, /^description: /m);
    await assert.rejects(
      readFile(
        new URL("../extensions/security/skills/security-review/SKILL.md", import.meta.url),
        "utf8",
      ),
    );
    const review = await readFile(
      new URL("../skills/security-review/SKILL.md", import.meta.url),
      "utf8",
    );
    assert.match(review, /semgrep/);
    assert.match(review, /verify/i);
    const threat = await readFile(
      new URL("../extensions/security/skills/threat-model/SKILL.md", import.meta.url),
      "utf8",
    );
    assert.match(threat, /STRIDE/);
  });

  it("pins every security skill for on-demand loading", async () => {
    const registry = await readFile(
      new URL("../extensions/security/skills/REGISTRY.md", import.meta.url),
      "utf8",
    );
    const lock = JSON.parse(
      await readFile(new URL("../extensions/security/skills-lock.json", import.meta.url), "utf8"),
    );
    const packageManifest = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8"),
    );
    assert.ok(packageManifest.files.includes("extensions/security/skills-lock.json"));
    assert.ok(packageManifest.files.includes("extensions/security/skills/REGISTRY.md"));
    assert.ok(packageManifest.files.includes("extensions/security/skills/threat-model/SKILL.md"));
    assert.ok(packageManifest.files.includes("extensions/security/scripts/"));
    assert.ok(!packageManifest.files.includes("extensions/security/"));
    assert.deepEqual(
      Object.keys(lock.skills).sort(),
      [
        "codeql",
        "cvss-scoring",
        "differential-review",
        "fp-check",
        "owasp-security",
        "sarif-parsing",
        "semgrep",
        "supply-chain-risk-auditor",
      ].sort(),
    );
    for (const skill of Object.keys(lock.skills)) {
      assert.ok(registry.includes(`\`${skill}\``), `registry must list locked skill ${skill}`);
      assert.match(lock.skills[skill].commit, /^[0-9a-f]{40}$/);
      assert.ok(lock.skills[skill].sourceSkillPath.endsWith("/SKILL.md"));
    }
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
      directory: fileURLToPath(new URL("../extensions/security/", import.meta.url)),
      name: "security",
      roles: securityAgentRoles,
      permissions: securityAgentPermissions({}),
      Skill: {
        ID: { make: (id) => id },
        Name: { make: (name) => name },
        Info: { fields: { path: { make: (file) => file } } },
      },
    });

    assert.deepEqual([...agents.keys()].sort(), ["security/appsec", "security/pentest"]);
    assert.deepEqual([...skills.keys()].sort(), ["threat-model"]);
    assert.match(agents.get("security/appsec").system, /Application security/);
    assert.match(agents.get("security/appsec").description, /Application security/);
    assert.deepEqual(agents.get("security/appsec").permissions, securityAgentPermissions().appsec);
  });

  it("allows AppSec connectors but keeps Pentest limited to local reads", () => {
    const permissions = securityAgentPermissions({
      appsec: { ...remote, name: "socket" },
      pentest: { ...remote, name: "burp" },
    });
    const allows = (role, action, resource = "*") =>
      permissions[role].some(
        (rule) => rule.action === action && rule.resource === resource && rule.effect === "allow",
      );

    assert.deepEqual(Object.keys(permissions).sort(), ["appsec", "pentest"]);
    assert.deepEqual(permissions.appsec[0], { action: "*", resource: "*", effect: "deny" });
    assert.deepEqual(permissions.pentest[0], permissions.appsec[0]);
    assert.ok(
      allows("appsec", "rea_*") && allows("appsec", "sonarqube_*") && allows("appsec", "socket_*"),
    );
    assert.ok(allows("appsec", "opencode_read_mcp_resource", "socket:*"));
    assert.ok(!allows("appsec", "burp_*") && !allows("appsec", "edit"));
    assert.deepEqual(
      permissions.pentest
        .filter(({ effect, resource }) => effect === "allow" && resource === "*")
        .map(({ action }) => action),
      ["read"],
    );
  });
});
