import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { inspectIsolatedOpenCode } from "./fixtures/isolated-opencode.mjs";

const require = createRequire(import.meta.url);
const executable = process.platform === "win32" ? "opencode.exe" : "opencode";
const version = spawnSync(executable, ["--version"], { encoding: "utf8" });
const available = version.status === 0 && /\bv?2\./.test(version.stdout);

const agentIds = ["frontend/frontend"];
const skillIds = ["fixture-skill"];

it(
  "loads optional packages in isolated OpenCode V2",
  {
    skip: !available && "OpenCode V2 CLI is not installed",
  },
  async (t) => {
    const parent = path.join(tmpdir(), "opencode");
    await mkdir(parent, { recursive: true });
    const root = await mkdtemp(path.join(parent, "cruzness-isolated-"));
    const plugins = path.join(root, ".opencode", "plugins");
    const configHome = path.join(root, "config-home");
    const globalConfig = path.join(configHome, "opencode");

    const writeConfig = (enabled) =>
      writeFile(
        path.join(root, "cruzness.yml"),
        JSON.stringify({
          extensions: {
            frontend: {
              enabled,
              tools: {
                frontend: [
                  { type: "remote", url: "https://example.test/mcp", name: "my-seo" },
                  { type: "remote", url: "https://example.test/mcp", name: "my-metrics" },
                  { type: "remote", url: "https://example.test/mcp", name: "my-traffic" },
                ],
              },
            },
          },
        }),
      );

    const probe = async (name, fallback) =>
      readFile(path.join(root, name), "utf8").then(
        (content) => JSON.parse(content),
        () => fallback,
      );

    try {
      await mkdir(plugins, { recursive: true });
      await mkdir(globalConfig, { recursive: true });
      execFileSync("git", ["init", "--quiet"], { cwd: root });
      for (const dir of ["extensions/frontend", "src"]) {
        await cp(new URL(`../${dir}/`, import.meta.url), path.join(root, dir), { recursive: true });
      }
      const source = path.join(root, "fixture-skill-source");
      const sourceSkill = path.join(source, "skills", "fixture-skill");
      await mkdir(sourceSkill, { recursive: true });
      await writeFile(
        path.join(sourceSkill, "SKILL.md"),
        "---\nname: fixture-skill\ndescription: Fixture skill\n---\nfixture\n",
      );
      execFileSync("git", ["init"], { cwd: source, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@example.test"], { cwd: source });
      execFileSync("git", ["config", "user.name", "CruzNess test"], { cwd: source });
      execFileSync("git", ["add", "."], { cwd: source });
      execFileSync("git", ["commit", "--quiet", "-m", "fixture"], { cwd: source });
      const commit = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: source,
        encoding: "utf8",
      }).trim();
      await writeFile(
        path.join(root, "extensions/frontend/skills-lock.json"),
        JSON.stringify({
          version: 3,
          skills: {
            "fixture-skill": {
              source,
              commit,
              sourceSkillPath: "skills/fixture-skill/SKILL.md",
            },
          },
        }),
      );
      await cp(
        path.dirname(require.resolve("yaml/package.json")),
        path.join(root, "node_modules", "yaml"),
        {
          recursive: true,
        },
      );
      await cp(
        new URL("./fixtures/isolated-extension-plugin.mjs", import.meta.url),
        path.join(plugins, "cruzness-frontend.js"),
      );

      const env = Object.fromEntries(
        Object.entries(process.env).filter(([key]) =>
          /^(path|systemroot|windir|comspec|pathext|temp|tmp)$/i.test(key),
        ),
      );
      Object.assign(env, {
        HOME: root,
        USERPROFILE: root,
        APPDATA: path.join(root, "appdata"),
        LOCALAPPDATA: path.join(root, "localappdata"),
        XDG_CONFIG_HOME: configHome,
        XDG_DATA_HOME: path.join(root, "data"),
        XDG_CACHE_HOME: path.join(root, "cache"),
        XDG_STATE_HOME: path.join(root, "state"),
        OPENCODE_CONFIG_DIR: globalConfig,
        OPENCODE_DISABLE_AUTOUPDATE: "1",
        OPENCODE_DISABLE_DEFAULT_PLUGINS: "1",
        OPENCODE_DISABLE_MODELS_FETCH: "1",
      });
      const inspect = (pluginId) =>
        inspectIsolatedOpenCode({ cwd: root, env, executable, pluginId });
      const log = () =>
        readFile(path.join(root, "data", "opencode", "log", "opencode.log"), "utf8").catch(
          () => "",
        );

      await t.test("registers the optional package through the plugin SDK", async () => {
        await writeConfig(true);

        const { agents } = await inspect("cruzness.extension-fixture");
        const mcps = await probe("fixture-mcp.json", {});
        const permissions = agents.find(({ id }) => id === "frontend/frontend").permissions;
        const allows = (rules, action) =>
          rules.some((rule) => rule.action === action && rule.effect === "allow");

        assert.deepEqual(
          (await probe("fixture-agents.json", [])).map(({ id }) => id).sort(),
          agentIds,
        );
        assert.deepEqual((await probe("fixture-skills.json", [])).sort(), skillIds);
        assert.ok(
          (await readdir(path.join(root, ".cruzness/cache/extensions/frontend"))).length > 0,
        );
        for (const name of [
          "playwright",
          "chrome-devtools",
          "imagetooling",
          "storybook",
          "open-pencil",
          "osp-marketing-tools",
          "my-seo",
          "my-metrics",
          "my-traffic",
        ]) {
          assert.equal(Object.hasOwn(mcps, name), true, name);
        }
        assert.ok(
          permissions.some(
            ({ action, resource, effect }) =>
              action === "*" && resource === "*" && effect === "deny",
          ),
        );
        for (const action of [
          "chrome-devtools_*",
          "storybook_*",
          "my-seo_*",
          "my-metrics_*",
          "my-traffic_*",
          "osp-marketing-tools_*",
          "edit",
        ]) {
          assert.ok(allows(permissions, action), action);
        }
        assert.doesNotMatch(await log(), /failed to load plugin/);
      });

      await t.test("does not register frontend skills when disabled", async () => {
        await rm(path.join(root, "fixture-skills.json"), { force: true });
        await rm(path.join(root, "fixture-agents.json"), { force: true });
        await writeConfig(false);

        const { agents } = await inspect("cruzness.extension-fixture");
        assert.deepEqual(await probe("fixture-skills.json", []), []);
        assert.ok(!agents.some(({ id }) => id.startsWith("frontend/")));
        await assert.rejects(readdir(path.join(root, ".cruzness/cache/extensions/frontend")), {
          code: "ENOENT",
        });
      });

      await t.test(
        "selects models per extension task and ignores legacy specialist tier overrides",
        async () => {
          const fixture = path.join(plugins, "router.js");
          const server = new URL("./fixtures/isolated-router-plugin.mjs", import.meta.url).href;
          await writeFile(fixture, `export { default } from ${JSON.stringify(server)};`);
          const tiers = ["fast", "medium", "heavy"];
          const { router } = parse(
            await readFile(new URL("../cruzness.yml.example", import.meta.url), "utf8"),
          );
          router.enabled = true;
          router.tui = { runningRow: true };
          for (const tier of tiers) router.models[tier] = "fixture/" + tier;
          router.overrides.subagentTiers = {
            "security/appsec": "fast",
            "security/pentest": "heavy",
          };
          // Keep this test offline: populate the pinned skills cache with fixture bodies.
          const { skills } = JSON.parse(
            await readFile(
              new URL("../extensions/security/skills-lock.json", import.meta.url),
              "utf8",
            ),
          );
          const ids = Object.keys(skills).sort((a, b) => a.localeCompare(b));
          const cacheKey = createHash("sha256")
            .update(JSON.stringify(Object.fromEntries(ids.map((id) => [id, skills[id]]))))
            .digest("hex");
          const cache = path.join(root, ".cruzness", "cache", "extensions", "security", cacheKey);
          for (const id of ids) {
            const skill = path.join(cache, "skills", id);
            await mkdir(skill, { recursive: true });
            await writeFile(
              path.join(skill, "SKILL.md"),
              `---\nname: ${id}\ndescription: Fixture\n---\n`,
            );
          }
          await writeFile(path.join(cache, ".cruzness-lock-hash"), cacheKey);
          await writeFile(
            path.join(root, "cruzness.yml"),
            JSON.stringify({ router, extensions: { security: { enabled: true } } }),
          );
          try {
            execFileSync(
              process.execPath,
              [
                fileURLToPath(new URL("../scripts/setup-router.mjs", import.meta.url)),
                "--trust-project",
              ],
              { cwd: root, env },
            );
            const { agents } = await inspect("router-fixture");
            for (const tier of tiers) {
              const agent = agents.find(({ id }) => id === tier);
              assert.equal(agent?.model?.providerID, "fixture");
              assert.equal(agent.model.id, tier);
            }
            const appsec = agents.find(({ id }) => id === "security/appsec");
            const fast = agents.find(({ id }) => id === "fast");
            const effect = (action) =>
              fast.permissions.findLast((rule) => rule.action === action || rule.action === "*")
                ?.effect;
            for (const action of [
              "read",
              "grep",
              "glob",
              "context7_query-docs",
              "context7_resolve-library-id",
              "codebase-memory_search_graph",
              "codebase-memory_get_code_snippet",
              "codebase-memory_get_file_outline",
              "codebase-memory_trace_path",
              "ctx_search",
            ]) {
              assert.equal(effect(action), "allow", action);
            }
            for (const action of [
              "shell",
              "execute",
              "edit",
              "subagent",
              "codebase-memory_index_repository",
              "codebase-memory_delete_project",
              "ctx_execute",
              "context7_other",
            ]) {
              assert.equal(effect(action), "deny", action);
            }
            assert.ok(appsec && !appsec.model);
            const pentest = agents.find(({ id }) => id === "security/pentest");
            assert.ok(pentest && !pentest.model);
            assert.deepEqual(await probe("router-results.json", null), {
              tui: { enabled: true, footer: true, childView: true, runningRow: true, maxRows: 4 },
              notices: [],
              engine: "enforce",
              model: "opencode-go/jev-1.14",
              single: "review",
              batch: ["review", "implement"],
              invalid: "invalid",
              selected: [
                "fixture/fast",
                "fixture/medium",
                "fixture/medium",
                "fixture/heavy",
                "fixture/heavy",
              ],
            });
          } finally {
            await rm(fixture);
          }
        },
      );

      await t.test("refuses a colliding MCP namespace in OpenCode", async () => {
        await writeConfig(true);
        await rm(path.join(root, "fixture-mcp.json"));
        await writeFile(
          path.join(root, "opencode.json"),
          JSON.stringify({
            mcp: {
              servers: {
                PLAYWRIGHT: { type: "local", command: ["fixture-not-executed"], disabled: true },
              },
            },
          }),
        );
        const { agents } = await inspect("cruzness.extension-fixture");
        assert.ok(!agents.some(({ id }) => id.startsWith("frontend/")));
        assert.equal(await probe("fixture-mcp.json", null), null);
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
