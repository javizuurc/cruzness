import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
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
  transform?.({ set: (name, config) => servers.set(name, config) });
  return servers;
}

describe("CruzNess frontend package", () => {
  it("registers the built-in servers and mounts imagetooling on the project", async () => {
    const servers = await registeredServers({ enabled: true, directory: "C:/proj" });

    assert.deepEqual([...servers.keys()], ["browse", "imagetooling", "storybook", "open-pencil"]);
    assert.deepEqual(servers.get("browse"), {
      type: "local",
      command: ["npx", "-y", "@opencode/browse", "mcp"],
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
      ["my-seo", "my-metrics", "my-traffic", "browse", "imagetooling", "storybook", "open-pencil"],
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

  it("gives each agent its own skills, sharing only web guidance", async () => {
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

    assert.ok(
      ui.includes("verification") || ui.includes("browser"),
      "ui agent must verify in the browser",
    );
    assert.ok(!ui.includes("playwright"), "playwright is replaced by Browse");
    assert.ok(!seo.includes("playwright"), "playwright is replaced by Browse");
    assert.ok(
      analytics.includes("behavior") || analytics.includes("traffic"),
      "analytics agent must own behavior/traffic data",
    );
    assert.ok(!seo.includes("clarity_*: true"), "clarity belongs to analytics");
    assert.ok(!seo.includes("`clarity` —"), "seo agent must not list the clarity MCP");
    assert.ok(
      !analytics.includes("`clarity` —"),
      "analytics agent must not hardcode the clarity MCP",
    );
    assert.ok(
      !analytics.includes("`google-analytics` —"),
      "analytics agent must not hardcode the google-analytics MCP",
    );
    assert.ok(seo.includes("analytics agent"), "seo agent must hand traffic work to analytics");

    for (const skill of [
      "frontend-design",
      "design-taste-frontend",
      "impeccable",
      "gsap-core",
      "transitions-dev",
    ]) {
      assert.ok(ui.includes(skill), `ui agent must reference ${skill}`);
      assert.ok(!seo.includes(skill), `seo agent must not claim ${skill}`);
    }
    assert.ok(ui.includes("modern-web-guidance"));
    assert.ok(seo.includes("modern-web-guidance"));
    assert.ok(analytics.includes("modern-web-guidance"));
  });

  it("vendors the small skill wrappers and indexes the rest", async () => {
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
    for (const skill of Object.keys(lock.skills)) {
      assert.ok(registry.includes(`\`${skill}\``), `registry must list locked skill ${skill}`);
    }
    for (const entry of await readdir(new URL("../extensions/frontend/skills/", import.meta.url), {
      withFileTypes: true,
    })) {
      if (!entry.isDirectory()) continue;
      assert.ok(
        registry.includes(`\`${entry.name}\``),
        `registry must list vendored skill ${entry.name}`,
      );
    }
    assert.ok(registry.includes("`impeccable`"), "registry must list the manually installed skill");

    const { frontendAgentRoles } = await import("../src/frontend-config.mjs");
    const agentFiles = (await readdir(new URL("../extensions/frontend/agents/", import.meta.url)))
      .filter((name) => name.endsWith(".md"))
      .map((name) => name.slice(0, -3))
      .sort();
    assert.deepEqual([...frontendAgentRoles].sort(), agentFiles);
  });

  it("shows real frontendTools usage with no commented examples", async () => {
    const example = await readFile(new URL("../cruzness.yml.example", import.meta.url), "utf8");
    assert.match(example, /^frontend:\r?\n  enabled: false\r?$/m);
    assert.match(example, /^notifications:\r?\n  task_complete: true\r?$/m);
    assert.ok(!example.includes("frontend_mcp"), "no legacy frontend_mcp key");
    assert.ok(!example.includes("#"), "no commented examples");
    assert.match(example, /^  tools:\r?$/m);
    assert.ok(example.includes("my-seo"), "example uses a custom seo definition");
    assert.ok(example.includes("my-analytics"), "example uses custom analytics definitions");
    assert.ok(example.includes("my-traffic"), "analytics shows more than one MCP");
    assert.ok(example.includes("https://example.test/mcp"), "example uses custom urls");
    for (const name of [
      "openseo",
      "clarity",
      "google-analytics",
      "browse",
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

  it("plans one install per source repo and moves skills into .agents/skills", async () => {
    const { buildInstallCommands, readSkillsLock } =
      await import("../extensions/frontend/scripts/sync-skills.mjs");
    const skills = await readSkillsLock();
    const groups = buildInstallCommands(skills);
    const sources = [...new Set(Object.values(skills).map((entry) => entry.source))];

    assert.equal(groups.length, sources.length);
    for (const { names, command } of groups) {
      const source = skills[names[0]].source;
      assert.ok(names.every((name) => skills[name].source === source));
      assert.deepEqual(command.slice(0, 5), [
        "npx",
        "-y",
        "skills",
        "add",
        `https://github.com/${source}`,
      ]);
      assert.deepEqual(command.slice(-4), ["--agent", "opencode", "--copy", "--yes"]);
      assert.deepEqual(
        command.slice(5, -4),
        names.flatMap((name) => ["--skill", name]),
      );
    }
    const names = groups.flatMap(({ names }) => names);
    const dryRun = execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL("../extensions/frontend/scripts/sync-skills.mjs", import.meta.url)),
        "--dry-run",
      ],
      { encoding: "utf8" },
    );
    assert.match(dryRun, new RegExp(`done: ${groups.length} sources`));
    assert.match(dryRun, /--agent opencode --copy --yes/);
    assert.match(dryRun, /copy \d+ skills to \.agents\/skills/);
    for (const expected of [
      "gsap-core",
      "impeccable",
      "modern-web-guidance",
      "transitions-dev",
      "make-interfaces-feel-better",
    ]) {
      assert.ok(names.includes(expected), `lock must pin ${expected}`);
    }
  });

  it("copies a staged skill into .agents/skills and removes the old .opencode copy", async () => {
    const { copySkill, dedupeSkills } = await import(
      "../extensions/frontend/scripts/sync-skills.mjs"
    );
    const parent = path.join(os.tmpdir(), "opencode");
    await mkdir(parent, { recursive: true });
    const directory = await mkdtemp(path.join(parent, "cruzness-skills-"));
    const staged = path.join(directory, "staged");
    const project = path.join(directory, "project");
    const opencodeSkill = (name) => path.join(project, ".opencode/skills", name, "SKILL.md");
    try {
      await mkdir(path.join(staged, ".agents/skills/gsap-core"), { recursive: true });
      await writeFile(path.join(staged, ".agents/skills/gsap-core/SKILL.md"), "pinned\n");
      await mkdir(path.join(project, ".agents/skills/gsap-core"), { recursive: true });
      await writeFile(path.join(project, ".agents/skills/gsap-core/stale.md"), "stale\n");
      await mkdir(path.join(project, ".opencode/skills/gsap-core"), { recursive: true });
      await writeFile(opencodeSkill("gsap-core"), "old copy");

      await copySkill("gsap-core", staged, project);

      assert.equal(
        await readFile(path.join(project, ".agents/skills/gsap-core/SKILL.md"), "utf8"),
        "pinned\n",
      );
      await assert.rejects(readFile(path.join(project, ".agents/skills/gsap-core/stale.md")), {
        code: "ENOENT",
      });
      await assert.rejects(copySkill("missing", staged, project), { code: "ENOENT" });
      assert.equal(
        await readFile(path.join(project, ".agents/skills/gsap-core/SKILL.md"), "utf8"),
        "pinned\n",
        "a failed copy must not destroy the previous install",
      );

      // Managed IDs and IDs already installed in .agents/skills leave one copy; the rest stays.
      for (const name of ["old-managed", "kept"]) {
        await mkdir(path.join(project, ".opencode/skills", name), { recursive: true });
        await writeFile(opencodeSkill(name), "copy");
      }

      await dedupeSkills(["old-managed"], project);

      await assert.rejects(readFile(opencodeSkill("old-managed")), { code: "ENOENT" });
      await assert.rejects(readFile(opencodeSkill("gsap-core")), { code: "ENOENT" });
      assert.equal(await readFile(opencodeSkill("kept"), "utf8"), "copy");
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

  it("denies each role the MCPs owned by another role", () => {
    const permissions = frontendAgentPermissions({
      seo: { ...remote, name: "my-seo" },
      analytics: [
        { ...remote, name: "my-metrics" },
        { ...remote, name: "my-traffic" },
      ],
    });
    const denies = (role, action, resource = "*") =>
      permissions[role].some(
        (rule) => rule.action === action && rule.resource === resource && rule.effect === "deny",
      );
    assert.deepEqual(Object.keys(permissions).sort(), ["analytics", "seo", "ui"]);
    assert.ok(denies("ui", "my-seo_*"));
    assert.ok(denies("seo", "my-metrics_*") && denies("seo", "my-traffic_*"));
    assert.ok(denies("analytics", "storybook_*"));
    assert.ok(denies("ui", "opencode_list_mcp_resources", "my-seo"));
    assert.ok(denies("ui", "opencode_read_mcp_resource", "my-seo:*"));
    assert.ok(!denies("seo", "my-seo_*"));
    assert.ok(!denies("analytics", "my-traffic_*"));
  });

  it("reserves every built-in MCP name and tool prefix", async () => {
    const names = [...(await registeredServers({ enabled: true })).keys()];

    const permissions = frontendAgentPermissions();
    assert.deepEqual(permissions.ui, []);
    for (const role of ["seo", "analytics"]) {
      assert.deepEqual(
        permissions[role],
        names.flatMap((name) => [
          { action: `${name}_*`, resource: "*", effect: "deny" },
          { action: "opencode_list_mcp_resources", resource: name, effect: "deny" },
          { action: "opencode_read_mcp_resource", resource: `${name}:*`, effect: "deny" },
        ]),
      );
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
