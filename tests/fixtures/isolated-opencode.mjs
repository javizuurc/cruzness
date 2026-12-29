import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

// OpenCode's `debug agents` CLI gives plugins only 5 seconds to activate.
// A long-lived server lets the test wait for activation without that cutoff.
export async function inspectIsolatedOpenCode({
  cwd,
  env,
  executable,
  pluginId,
  timeoutMs = 30_000,
}) {
  const port = await freePort();
  const password = randomUUID();
  const child = spawn(executable, ["serve", "--port", String(port)], {
    cwd,
    env: { ...env, OPENCODE_PASSWORD: password },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const base = `http://127.0.0.1:${port}`;
  const headers = {
    authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
    "x-opencode-directory": cwd,
  };
  const get = async (endpoint) => {
    const response = await fetch(base + endpoint, { headers });
    if (!response.ok) throw new Error(`${endpoint} returned ${response.status}`);
    return (await response.json()).data;
  };
  const pluginPath = `/api/plugin?location[directory]=${encodeURIComponent(cwd)}`;
  const deadline = Date.now() + timeoutMs;
  let ready = false;
  try {
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`OpenCode server exited: ${stderr}`);
      try {
        const plugins = await get(pluginPath);
        if (plugins.some(({ id, state }) => id === pluginId && state?.status === "active")) {
          ready = true;
          break;
        }
      } catch {
        // The server is not listening yet.
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!ready) throw new Error(`${pluginId} did not activate within ${timeoutMs}ms: ${stderr}`);
    return { agents: await get("/api/agent"), mcps: await get("/api/mcp") };
  } finally {
    child.kill("SIGTERM");
  }
}
