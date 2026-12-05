import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  frontendAgentPermissions,
  normalizeFrontendTools,
  registerFrontendMcpServers,
} from "../src/frontend-config.mjs";

const remote = { type: "remote", url: "https://example.test/mcp" };

async function registeredServers(options) {
  let transform;
  await registerFrontendMcpServers(
    { mcp: { transform: async (callback) => (transform = callback) } },
    options,
  );
  const servers = new Map();
  transform?.({ list: () => [], set: (name, config) => servers.set(name, config) });
  return servers;
}

describe("CruzNess frontend package", () => {
  it("registers the built-in servers and mounts imagetooling on the project", async () => {
    const servers = await registeredServers({ enabled: true, directory: "C:/proj" });

    assert.deepEqual(
      [...servers.keys()],
      ["playwright", "imagetooling", "storybook", "open-pencil", "osp-marketing-tools"],
    );
    assert.deepEqual(servers.get("playwright"), {
      type: "local",
      command: ["npx", "-y", "@playwright/mcp@latest"],
      disabled: false,
    });
    assert.deepEqual(servers.get("open-pencil"), {
      type: "local",
      command: ["npx", "-y", "-p", "@open-pencil/mcp", "openpencil-mcp"],
      disabled: false,
    });
    assert.match(servers.get("storybook").command.join(" "), /storybook-mcp/);
    assert.equal(servers.get("imagetooling").disabled, false);
    assert.equal(servers.get("imagetooling").protocol, "2026-07-28");
    assert.ok(servers.get("imagetooling").command.includes("type=bind,src=C:/proj,dst=/workspace"));

    const withoutProject = await registeredServers({ enabled: true });
    assert.equal(withoutProject.get("imagetooling").disabled, true);
  });

  it("registers only the configured role servers under their own names", async () => {
    const servers = await registeredServers({
      enabled: true,
      tools: {
        seo: { ...remote, name: "my-seo" },
        analytics: [
          { ...remote, name: "my-metrics" },
          { ...remote, name: "my-traffic" },
        ],
      },
    });

    assert.deepEqual(
      [...servers.keys()],
      [
        "my-seo",
        "my-metrics",
        "my-traffic",
        "playwright",
        "imagetooling",
        "storybook",
        "open-pencil",
        "osp-marketing-tools",
      ],
    );
    assert.equal(servers.get("my-metrics").url, "https://example.test/mcp");
  });

  it("registers nothing while the package is disabled", async () => {
    assert.equal((await registeredServers({ enabled: false })).size, 0);
  });

  it("rejects the legacy frontend_mcp option and non-object definitions", async () => {
    await assert.rejects(
      registeredServers({ enabled: true, servers: { openseo: false } }),
      /replaced by frontendTools/,
    );
    await assert.rejects(
      registeredServers({ enabled: true, tools: { seo: "openseo" } }),
      /must be a server definition/,
    );
  });

  it("ships UI, SEO and analytics agents with agnostic user-provided tools", async () => {
    const ui = await readFile(
      new URL("../extensions/frontend/agents/ui.md", import.meta.url),
      "utf8",
    );
    const seo = await readFile(
      new URL("../extensions/frontend/agents/seo.md", import.meta.url),
      "utf8",
    );
    const analytics = await readFile(
      new URL("../extensions/frontend/agents/analytics.md", import.meta.url),
      "utf8",
    );

    for (const agent of [ui, seo, analytics]) {
      assert.match(agent, /^description: .+$/m);
      assert.ok(
        agent.includes("user-provided") || agent.includes("user-configured"),
        "agent must be agnostic (user-provided tools)",
      );
    }

    for (const agent of [ui, seo, analytics]) {
      assert.doesNotMatch(agent, /^tools:/m);
    }
  });

  it("keeps frontend prompts independent of tool providers and skill inventories", async () => {
    const ui = await readFile(
      new URL("../extensions/frontend/agents/ui.md", import.meta.url),
      "utf8",
    );
    const seo = await readFile(
      new URL("../extensions/frontend/agents/seo.md", import.meta.url),
      "utf8",
    );
    const analytics = await readFile(
      new URL("../extensions/frontend/agents/analytics.md", import.meta.url),
      "utf8",
    );

    for (const agent of [ui, seo, analytics]) {
      assert.doesNotMatch(
        agent,
        /\b(?:storybook|open-pencil|osp-marketing-tools|playwright|clarity|google-analytics|gsap-core|frontend-design)\b|localhost/i,
      );
    }
    assert.match(ui, /browser/);
    assert.match(seo, /crawl/);
    assert.match(analytics, /behavior|traffic/);
  });

  it("pins every frontend skill for on-demand loading", async () => {
    for (const skill of ["frontend-design", "design-taste-frontend"]) {
      const wrapper = await readFile(
        new URL(`../extensions/frontend/skills/${skill}/SKILL.md`, import.meta.url),
        "utf8",
      );
      assert.match(wrapper, /^name: /m);
      assert.match(wrapper, /^description: /m);
    }

    const registry = await readFile(
      new URL("../extensions/frontend/skills/REGISTRY.md", import.meta.url),
      "utf8",
    );
    const lock = JSON.parse(
      await readFile(new URL("../extensions/frontend/skills-lock.json", import.meta.url), "utf8"),
    );
    const packageManifest = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8"),
    );
    assert.ok(packageManifest.files.includes("extensions/frontend/skills-lock.json"));
    assert.ok(packageManifest.files.includes("extensions/frontend/skills/REGISTRY.md"));
    assert.ok(!packageManifest.files.includes("extensions/frontend/"));
    assert.deepEqual(
      Object.keys(lock.skills).sort(),
      [
        "design-taste-frontend",
        "frontend-design",
        "gsap-core",
        "gsap-frameworks",
        "gsap-performance",
        "gsap-plugins",
        "gsap-react",
        "gsap-scrolltrigger",
        "gsap-timeline",
        "gsap-utils",
        "impeccable",
        "make-interfaces-feel-better",
        "modern-web-guidance",
        "transitions-dev",
        "transitions-polish",
      ].sort(),
    );
    for (const skill of Object.keys(lock.skills)) {
      assert.ok(registry.includes(`\`${skill}\``), `registry must list locked skill ${skill}`);
      assert.match(lock.skills[skill].commit, /^[0-9a-f]{40}$/);
      assert.ok(lock.skills[skill].sourceSkillPath.endsWith("/SKILL.md"));
    }
    const { frontendAgentRoles } = await import("../src/frontend-config.mjs");
    const agentFiles = (await readdir(new URL("../extensions/frontend/agents/", import.meta.url)))
      .filter((name) => name.endsWith(".md"))
      .map((name) => name.slice(0, -3))
      .sort();
    assert.deepEqual([...frontendAgentRoles].sort(), agentFiles);
  });

  it("shows real frontendTools usage with no commented examples", async () => {
    const example = await readFile(new URL("../cruzness.yml.example", import.meta.url), "utf8");
    assert.match(example, /^extensions:\r?\n  frontend:\r?\n    enabled: false\r?$/m);
    assert.match(example, /^chats:\r?\n  notifications: true\r?$/m);
    assert.ok(!example.includes("frontend_mcp"), "no legacy frontend_mcp key");
    assert.ok(!example.includes("#"), "no commented examples");
    assert.match(example, /^    tools:\r?$/m);
    assert.ok(example.includes("my-seo"), "example uses a custom seo definition");
    assert.ok(example.includes("my-analytics"), "example uses custom analytics definitions");
    assert.ok(example.includes("my-traffic"), "analytics shows more than one MCP");
    assert.ok(example.includes("https://example.test/mcp"), "example uses custom urls");
    for (const name of [
      "openseo",
      "clarity",
      "google-analytics",
      "playwright",
      "astro-docs",
      "storybook",
    ]) {
      assert.ok(!example.includes(name), "example must not hardcode " + name);
    }
  });

  it("accepts both YAML examples from the frontend guide", async () => {
    const { readCruznessConfig } = await import("../src/cruzness-config.mjs");
    const guide = await readFile(
      new URL("../extensions/frontend/README.md", import.meta.url),
      "utf8",
    );
    const examples = [...guide.matchAll(/```yaml\r?\n([\s\S]*?)\r?\n```/g)];
    assert.equal(examples.length, 2);
    const directory = await mkdtemp(path.join(os.tmpdir(), "cruzness-frontend-guide-"));
    try {
      for (const [, source] of examples) {
        await writeFile(path.join(directory, "cruzness.yml"), source);
        const config = await readCruznessConfig(directory);
        assert.equal(config.frontend, true);
      }
      const { frontendTools } = await readCruznessConfig(directory);
      assert.deepEqual(
        frontendTools.analytics.map(({ name }) => name),
        ["my-analytics", "my-traffic"],
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("keeps per-user values out of the baseline", async () => {
    const example = await readFile(new URL("../.env.example", import.meta.url), "utf8");
    assert.match(example, /^GITHUB_PERSONAL_ACCESS_TOKEN=your-/m);
    for (const name of [
      "OPENSEO_API_KEY",
      "CLARITY_API_TOKEN",
      "GOOGLE_APPLICATION_CREDENTIALS",
      "GOOGLE_CLOUD_PROJECT",
    ]) {
      assert.ok(!example.includes(name), "baseline must not reference " + name);
    }
    const frontendConfig = await readFile(
      new URL("../src/frontend-config.mjs", import.meta.url),
      "utf8",
    );
    for (const name of ["clarity", "google-analytics", "openseo", "astro-docs"]) {
      assert.ok(
        !frontendConfig.includes('"' + name + '"') && !frontendConfig.includes("'" + name + "'"),
        "frontend config must not hardcode " + name,
      );
    }
    const gitignore = await readFile(new URL("../.gitignore", import.meta.url), "utf8");
    assert.match(gitignore, /^\/\.env\.local$/m);
  });

  it("allows only assigned MCPs and role-specific native tools", () => {
    const permissions = frontendAgentPermissions({
      seo: { ...remote, name: "my-seo" },
      analytics: [
        { ...remote, name: "my-metrics" },
        { ...remote, name: "my-traffic" },
      ],
    });
    const allows = (role, action, resource = "*") =>
      permissions[role].some(
        (rule) => rule.action === action && rule.resource === resource && rule.effect === "allow",
      );
    assert.deepEqual(Object.keys(permissions).sort(), ["analytics", "seo", "ui"]);
    for (const role of Object.keys(permissions)) {
      assert.deepEqual(permissions[role][0], { action: "*", resource: "*", effect: "deny" });
      assert.ok(!allows(role, "execute"));
    }
    assert.ok(!allows("ui", "my-seo_*"));
    assert.ok(!allows("ui", "opencode_read_mcp_resource", "my-seo:*"));
    assert.ok(allows("seo", "my-seo_*"));
    assert.ok(allows("seo", "opencode_list_mcp_resources", "my-seo"));
    assert.ok(allows("seo", "opencode_read_mcp_resource", "my-seo:*"));
    assert.ok(allows("analytics", "my-metrics_*") && allows("analytics", "my-traffic_*"));
    assert.ok(allows("ui", "edit") && allows("seo", "edit"));
    assert.ok(allows("analytics", "read") && !allows("analytics", "edit"));
  });

  it("keeps the built-in OSP marketing tools with SEO", () => {
    const permissions = frontendAgentPermissions();
    const allows = (role, action) =>
      permissions[role].some((rule) => rule.action === `${action}_*` && rule.effect === "allow");
    assert.ok(allows("seo", "osp-marketing-tools"));
    assert.ok(!allows("ui", "osp-marketing-tools"));
    assert.ok(!allows("analytics", "osp-marketing-tools"));
  });

  it("rejects normalized MCP namespace collisions before publishing any server", async () => {
    for (const name of ["playwright_preview", "playwright.preview", "PLAYWRIGHT"]) {
      const connector = { type: "local", command: ["fixture-not-executed"] };
      const servers = new Map([[name, connector]]);
      const context = {
        mcp: {
          transform: async (apply) =>
            apply({
              list: () => [...servers],
              set: (name, config) => servers.set(name, config),
            }),
        },
      };
      await assert.rejects(registerFrontendMcpServers(context, { enabled: true }), /namespace/i);
      assert.deepEqual([...servers], [[name, connector]]);
    }
  });

  it("reserves every built-in MCP name and tool prefix", async () => {
    const names = [...(await registeredServers({ enabled: true })).keys()];
    const permissions = frontendAgentPermissions();
    const allows = (role, name) =>
      permissions[role].some((rule) => rule.action === `${name}_*` && rule.effect === "allow");

    assert.ok(!allows("seo", "playwright"));
    for (const name of names) assert.ok(!allows("analytics", name), name);
    for (const name of ["playwright", "imagetooling", "storybook", "open-pencil"]) {
      assert.ok(allows("ui", name), name);
    }

    for (const name of names) {
      for (const candidate of [name, `${name}_custom`]) {
        assert.throws(
          () =>
            normalizeFrontendTools({ seo: { name: candidate, type: "local", command: ["stub"] } }),
          /reserved MCP name or tool prefix/,
        );
      }
    }
  });
});
