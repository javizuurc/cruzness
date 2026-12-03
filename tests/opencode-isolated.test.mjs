import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";

const require = createRequire(import.meta.url);
const executable = process.platform === "win32" ? "opencode.exe" : "opencode";
const version = spawnSync(executable, ["--version"], { encoding: "utf8" });
const available = version.status === 0 && /\bv?2\./.test(version.stdout);

const agentIds = ["frontend/analytics", "frontend/seo", "frontend/ui"];
const skillIds = ["design-taste-frontend", "frontend-design"];

it(
  "loads frontend agents, skills and MCP registrations in isolated OpenCode V2",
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
                seo: { type: "remote", url: "https://example.test/mcp", name: "my-seo" },
                analytics: [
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
      await mkdir(path.join(root, ".opencode", "fixtures"));
      execFileSync("git", ["init", "--quiet"], { cwd: root });
      for (const dir of ["extensions/frontend", "src"]) {
        await cp(new URL(`../${dir}/`, import.meta.url), path.join(root, dir), { recursive: true });
      }
      await cp(
        path.dirname(require.resolve("yaml/package.json")),
        path.join(root, "node_modules", "yaml"),
        {
          recursive: true,
        },
      );
      await cp(
        new URL("../.opencode/plugins/cruzness-frontend.js", import.meta.url),
        path.join(root, ".opencode", "fixtures", "frontend-under-test.mjs"),
      );
      await cp(
        new URL("../.opencode/plugins/cruzness-notifications/", import.meta.url),
        path.join(plugins, "cruzness-notifications"),
        { recursive: true },
      );
      await cp(
        new URL("./fixtures/isolated-frontend-plugin.mjs", import.meta.url),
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
      const run = (...args) =>
        execFileSync(executable, [...args, "--standalone"], {
          cwd: root,
          env,
          encoding: "utf8",
          timeout: 20_000,
        });
      const log = () =>
        readFile(path.join(root, "data", "opencode", "log", "opencode.log"), "utf8").catch(
          () => "",
        );

      await t.test("registers the optional package through the plugin SDK", async () => {
        await writeConfig(true);

        const agents = JSON.parse(run("debug", "agents"));
        run("mcp", "list");
        const mcps = await probe("fixture-mcp.json", {});
        const rolePermissions = (role) =>
          agents.find(({ id }) => id === `frontend/${role}`).permissions;
        const allows = (rules, action) =>
          rules.some((rule) => rule.action === action && rule.effect === "allow");

        assert.deepEqual(
          (await probe("fixture-agents.json", [])).map(({ id }) => id).sort(),
          agentIds,
        );
        assert.deepEqual((await probe("fixture-skills.json", [])).sort(), skillIds);
        for (const name of [
          "browse",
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
        for (const role of ["ui", "seo", "analytics"]) {
          assert.ok(
            rolePermissions(role).some(
              ({ action, resource, effect }) =>
                action === "*" && resource === "*" && effect === "deny",
            ),
          );
        }
        assert.ok(allows(rolePermissions("ui"), "storybook_*"));
        assert.ok(!allows(rolePermissions("ui"), "my-seo_*"));
        assert.ok(allows(rolePermissions("seo"), "my-seo_*"));
        assert.ok(!allows(rolePermissions("seo"), "storybook_*"));
        assert.ok(allows(rolePermissions("analytics"), "my-metrics_*"));
        assert.ok(!allows(rolePermissions("analytics"), "edit"));
        assert.doesNotMatch(await log(), /failed to load plugin/);
      });

      await t.test("refuses a colliding MCP namespace in OpenCode", async () => {
        await rm(path.join(root, "fixture-mcp.json"));
        await writeFile(
          path.join(root, "opencode.json"),
          JSON.stringify({
            mcp: {
              servers: {
                BROWSE: { type: "local", command: ["fixture-not-executed"], disabled: true },
              },
            },
          }),
        );
        run("mcp", "list");
        const agents = JSON.parse(run("debug", "agents"));
        assert.ok(!agents.some(({ id }) => id.startsWith("frontend/")));
        assert.equal(await probe("fixture-mcp.json", null), null);
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
