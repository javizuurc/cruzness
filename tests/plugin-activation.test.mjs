import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { it } from "node:test";

const executable = process.platform === "win32" ? "opencode.exe" : "opencode";
const version = spawnSync(executable, ["--version"], { encoding: "utf8" });
const available = version.status === 0 && /\bv?2\./.test(version.stdout);
const repo = fileURLToPath(new URL("../", import.meta.url));

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function prepareProject(root) {
  await mkdir(root, { recursive: true });
  await writeFile(
    path.join(root, "opencode.json"),
    JSON.stringify({ $schema: "https://opencode.ai/config.json", plugins: [root] }),
  );
  const modules = path.join(repo, "node_modules");
  await mkdir(path.join(root, "node_modules"), { recursive: true });
  for (const entry of await readdir(modules)) {
    const source = path.join(modules, entry);
    const target = path.join(root, "node_modules", entry);
    if (entry.startsWith("@")) {
      await mkdir(target, { recursive: true });
      for (const scoped of await readdir(source)) {
        await symlink(path.join(source, scoped), path.join(target, scoped), "dir");
      }
    } else {
      await symlink(source, target, "dir");
    }
  }
}

async function installPlugin(root, minimal) {
  await rm(path.join(root, "plugin"), { recursive: true, force: true });
  if (minimal) {
    await mkdir(path.join(root, "plugin"), { recursive: true });
    await writeFile(
      path.join(root, "plugin", "index.js"),
      'export default { id: "cruzness", async setup() {} };\n',
    );
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({
        name: "@javizuurc/cruzness",
        type: "module",
        exports: { ".": "./plugin/index.js" },
      }),
    );
    return;
  }
  for (const dir of ["plugin", "src", "skills", "extensions"]) {
    await cp(path.join(repo, dir), path.join(root, dir), { recursive: true });
  }
  await cp(path.join(repo, "package.json"), path.join(root, "package.json"));
}

function isolatedEnv(root) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(path|systemroot|windir|comspec|pathext|temp|tmp)$/i.test(key),
    ),
  );
  return Object.assign(env, {
    HOME: root,
    USERPROFILE: root,
    XDG_CONFIG_HOME: path.join(root, "config"),
    XDG_DATA_HOME: path.join(root, "data"),
    XDG_CACHE_HOME: path.join(root, "cache"),
    XDG_STATE_HOME: path.join(root, "state"),
    OPENCODE_CONFIG_DIR: path.join(root, "config"),
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_DEFAULT_PLUGINS: "1",
    OPENCODE_DISABLE_MODELS_FETCH: "1",
  });
}

async function measureActivation(root) {
  const port = await freePort();
  const child = spawn(executable, ["serve", "--port", String(port), "--print-logs"], {
    cwd: root,
    env: isolatedEnv(root),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  let password = "";
  child.stdout.on("data", (chunk) => {
    logs += chunk;
    const match = logs.match(/server password (\S+)/);
    if (match) password = match[1];
  });
  child.stderr.on("data", (chunk) => {
    logs += chunk;
  });
  let activeMs;
  try {
    const deadline = Date.now() + 20_000;
    while (!activeMs && Date.now() < deadline) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/plugin`, {
          headers: {
            Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
          },
        });
        const body = response.ok ? await response.json() : null;
        const plugin = body?.data?.find((entry) => entry.id === "cruzness");
        if (plugin?.state?.status === "active") activeMs = Date.now();
      } catch {
        // server is still starting
      }
      if (!activeMs) await new Promise((resolve) => setTimeout(resolve, 40));
    }
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  }
  assert.doesNotMatch(logs, /failed to load plugin/);
  const loads = [...logs.matchAll(/(\d{4}-\d\d-\d\dT[\d:.]+Z).*msg="loading plugin"/g)];
  assert.ok(loads.length, `plugin load was not logged:\n${logs.slice(-2000)}`);
  assert.ok(activeMs, `cruzness did not reach state: active:\n${logs.slice(-2000)}`);
  return activeMs - Date.parse(loads.at(-1)[1]);
}

it(
  "activates within the OpenCode 2.7 CLI 5s plugin budget",
  {
    skip: !available && "OpenCode V2 CLI is not installed",
  },
  async (t) => {
    const root = await mkdtemp(path.join(tmpdir(), "cruzness-activation-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    await prepareProject(root);
    // Host 2.7 spends part of the 5s budget on DB, watchers and location
    // services before calling setup(); calibrate it with a no-op plugin.
    // Parallel test files can spike host latency, so retry a noisy pair once.
    let result;
    for (let attempt = 0; attempt < 2; attempt++) {
      await installPlugin(root, true);
      const hostMs = await measureActivation(root);
      await installPlugin(root, false);
      const cruznessMs = await measureActivation(root);
      result = { hostMs, cruznessMs };
      const clean = cruznessMs - hostMs < 1500 && (hostMs >= 3600 || cruznessMs < 5000);
      if (clean) break;
    }
    const { hostMs, cruznessMs } = result;
    console.log(
      `cruzness activation: ${cruznessMs}ms (host baseline ${hostMs}ms, overhead ${cruznessMs - hostMs}ms)`,
    );
    assert.ok(
      cruznessMs - hostMs < 1500,
      `Cruzness added ${cruznessMs - hostMs}ms over the host baseline`,
    );
    if (hostMs < 3600) {
      assert.ok(cruznessMs < 5000, `Cruzness activation ${cruznessMs}ms exceeded 5s`);
    }
  },
);
