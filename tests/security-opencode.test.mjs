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

const agentIds = ["security/appsec", "security/pentest"];
const skillIds = ["threat-model"];

it(
  "loads security agents, skills and MCP registrations in isolated OpenCode V2",
  {
    skip: !available && "OpenCode V2 CLI is not installed",
  },
  async (t) => {
    const parent = path.join(tmpdir(), "opencode");
    await mkdir(parent, { recursive: true });
    const root = await mkdtemp(path.join(parent, "cruzness-security-isolated-"));
    const plugins = path.join(root, ".opencode", "plugins");
    const configHome = path.join(root, "config-home");
    const globalConfig = path.join(configHome, "opencode");

    const writeConfig = (enabled, sonarqube = false) =>
      writeFile(
        path.join(root, "cruzness.yml"),
        JSON.stringify({
          extensions: {
            security: {
              enabled,
              ...(sonarqube ? { sonarqube: { enabled: true } } : {}),
              tools: {
                appsec: [{ type: "remote", url: "https://example.test/mcp", name: "socket" }],
                pentest: { type: "remote", url: "https://example.test/mcp", name: "burp" },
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
      for (const dir of ["extensions/security", "src"]) {
        await cp(new URL(`../${dir}/`, import.meta.url), path.join(root, dir), { recursive: true });
      }
      await writeFile(path.join(root, "extensions/security/skills-lock.json"), '{"skills":{}}');
      await cp(
        path.dirname(require.resolve("yaml/package.json")),
        path.join(root, "node_modules", "yaml"),
        { recursive: true },
      );
      await cp(
        new URL("./fixtures/isolated-extension-plugin.mjs", import.meta.url),
        path.join(plugins, "cruzness-security.js"),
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

      await t.test("registers the security package through the plugin SDK", async () => {
        await writeConfig(true);
        const defaultAgents = JSON.parse(run("debug", "agents"));
        run("mcp", "list");
        const defaultMcps = await probe("fixture-mcp.json", {});
        const defaultAppsec = defaultAgents.find(({ id }) => id === "security/appsec").permissions;
        assert.ok(defaultMcps.rea);
        assert.equal(Object.hasOwn(defaultMcps, "sonarqube"), false);
        assert.equal(
          defaultAppsec.some(({ action }) => action === "sonarqube_*"),
          false,
        );

        await writeConfig(true, true);

        const agents = JSON.parse(run("debug", "agents"));
        run("mcp", "list");
        const mcps = await probe("fixture-mcp.json", {});
        const rolePermissions = (role) =>
          agents.find(({ id }) => id === `security/${role}`).permissions;
        const allows = (rules, action) =>
          rules.some((rule) => rule.action === action && rule.effect === "allow");

        assert.deepEqual(
          (await probe("fixture-agents.json", [])).map(({ id }) => id).sort(),
          agentIds,
        );
        assert.deepEqual((await probe("fixture-skills.json", [])).sort(), skillIds);
        for (const name of ["rea", "sonarqube", "socket", "burp"]) {
          assert.equal(Object.hasOwn(mcps, name), true, name);
        }
        assert.ok(
          mcps.sonarqube.command.includes("SONARQUBE_URL=http://host.docker.internal:9000"),
        );
        for (const role of ["appsec", "pentest"]) {
          assert.ok(
            rolePermissions(role).some(
              ({ action, resource, effect }) =>
                action === "*" && resource === "*" && effect === "deny",
            ),
          );
        }
        assert.ok(allows(rolePermissions("appsec"), "sonarqube_*"));
        assert.ok(allows(rolePermissions("appsec"), "rea_*"));
        assert.ok(!allows(rolePermissions("appsec"), "burp_*"));
        assert.ok(!allows(rolePermissions("pentest"), "burp_*"));
        assert.ok(!allows(rolePermissions("pentest"), "sonarqube_*"));
        assert.ok(!allows(rolePermissions("pentest"), "rea_*"));
        assert.ok(!allows(rolePermissions("pentest"), "shell"));
        assert.doesNotMatch(await log(), /failed to load plugin/);
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
