import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

const { backend, command, version, port } = JSON.parse(process.argv[2]);
const playwright = process.argv[3] === "playwright";
const host = "127.0.0.1";
const input = createInterface({ input: process.stdin });
let browser;
let initialize;
let closing = false;

async function availablePort() {
  const server = createServer();
  server.listen(port ?? 0, host);
  await once(server, "listening");
  const selected = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return selected;
}

function stop() {
  if (!browser) return;
  const { child, controller, client, containerName } = browser;
  browser = undefined;
  controller.abort();
  if (client) terminate(client);
  if (containerName) {
    const [executable, ...args] = command;
    const cleanup = spawn(executable, [...args, "rm", "--force", containerName], {
      stdio: "ignore",
    });
    cleanup.once("error", () => {});
  }
  terminate(child);
}

function terminate(child) {
  if (!child.pid) return;
  // npx and the npm launcher can both have descendants.
  if (process.platform === "win32") child.kill();
  else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
}

function close() {
  closing = true;
  stop();
  input.close();
  process.stdin.pause();
}

input.on("close", close);
process.on("SIGTERM", close);
process.on("SIGINT", close);
process.on("exit", stop);

async function post(service, message, authenticated = true) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (authenticated) headers.Authorization = `Bearer ${service.token}`;
  if (service.session) headers["Mcp-Session-Id"] = service.session;
  return fetch(service.url, {
    method: "POST",
    redirect: "error",
    headers,
    body: JSON.stringify(message),
    signal: AbortSignal.any([service.controller.signal, AbortSignal.timeout(60000)]),
  });
}

async function send(service, message) {
  if (playwright) {
    service.client.stdin.write(`${JSON.stringify(message)}\n`);
    if (message.id === undefined) return;
    for (;;) {
      const { value, done } = await service.lines.next();
      if (done) throw new Error("Playwright disconnected");
      const reply = JSON.parse(value.replaceAll(service.token, "[redacted]"));
      if (reply.id === message.id) return reply;
      if (reply.method && reply.id === undefined) console.log(JSON.stringify(reply));
    }
  }
  const response = await post(service, message);
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 1000).replaceAll(service.token, "[redacted]");
    throw new Error(
      `Blood Browser request failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
    );
  }
  if (response.status === 202) return;
  const reply = await response.json();
  if (message.method === "initialize") {
    if (reply.result?.serverInfo?.version !== version)
      throw new Error("Unexpected Blood Browser version");
    service.session = response.headers.get("mcp-session-id");
  }
  return reply;
}

async function start() {
  const selected = await availablePort();
  if (closing) return;
  const [executable, ...args] = command;
  if (backend === "npx") args.push("-y", `@context-dot-dev/blood-browser@${version}`);
  const token = randomBytes(32).toString("hex");
  const containerName =
    backend === "docker" ? `cruzness-blood-browser-${randomBytes(8).toString("hex")}` : undefined;
  const launchArgs =
    backend === "docker"
      ? [
          ...args,
          "run",
          "--rm",
          "--init",
          "--name",
          containerName,
          "--publish",
          `127.0.0.1:${selected}:9222`,
          "--env",
          "BLOOD_BROWSER_TOKEN",
          `ghcr.io/context-dot-dev/blood-browser:${version}`,
          "serve",
          playwright ? "--cdp" : "--mcp",
          "--host",
          "0.0.0.0",
          "--port",
          "9222",
          ...(playwright ? [] : ["--tools", "goto,tabs,tree,screenshot"]),
        ]
      : [
          ...args,
          "serve",
          playwright ? "--cdp" : "--mcp",
          "--host",
          host,
          "--port",
          String(selected),
          ...(playwright ? [] : ["--tools", "goto,tabs,tree,screenshot"]),
        ];
  const child = spawn(executable, launchArgs, {
    env: { ...process.env, BLOOD_BROWSER_TOKEN: token },
    detached: process.platform !== "win32",
    stdio: ["ignore", "ignore", "pipe"],
  });
  const service = {
    child,
    token,
    stderr: "",
    containerName,
    url: `http://${host}:${selected}${playwright ? "/json/version" : "/mcp"}`,
    controller: new AbortController(),
  };
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    service.stderr = `${service.stderr}${chunk}`.slice(-2000);
  });
  browser = service;
  const exited = (error, signal) => {
    if (browser !== service) return;
    service.failure =
      error instanceof Error
        ? error
        : new Error(
            `process exited ${error === null ? `from signal ${signal}` : `with code ${error}`}${
              service.stderr.trim()
                ? `: ${service.stderr.trim().replaceAll(token, "[redacted]")}`
                : ""
            }`,
          );
    stop();
  };
  child.once("error", exited);
  child.once("exit", exited);
  const { signal } = service.controller;
  try {
    for (let attempt = 0; attempt < 300; attempt++) {
      await delay(100, undefined, { signal });
      let response;
      try {
        response = playwright
          ? await fetch(service.url, { signal, redirect: "error" })
          : await post(service, initialize, false);
      } catch (error) {
        if (["ECONNREFUSED", "ECONNRESET"].includes(error.cause?.code)) continue;
        throw error;
      }
      await response.body?.cancel();
      if (response.status !== 401) throw new Error("Blood Browser requires authentication");
      if (playwright) {
        const authorization = `Bearer ${token}`;
        const discovery = await fetch(service.url, {
          signal,
          redirect: "error",
          headers: { Authorization: authorization },
        });
        const endpoint = new URL((await discovery.json()).webSocketDebuggerUrl);
        if (endpoint.protocol !== "ws:" || endpoint.host !== `${host}:${selected}`)
          throw new Error("Unexpected CDP endpoint");
        const client = spawn(
          "npx",
          ["-y", "@playwright/mcp@0.0.88", "--cdp-endpoint", endpoint.href],
          {
            env: { ...process.env, PLAYWRIGHT_MCP_CDP_HEADERS: `Authorization: ${authorization}` },
            detached: process.platform !== "win32",
            stdio: ["pipe", "pipe", "ignore"],
          },
        );
        service.client = client;
        service.lines = createInterface({ input: client.stdout })[Symbol.asyncIterator]();
        client.once("error", exited);
        client.stdin.once("error", exited);
        client.once("exit", exited);
      }
      return send(service, initialize);
    }
    throw new Error("Blood Browser startup timed out");
  } catch (error) {
    throw service.failure ?? error;
  }
}

// Restore the MCP handshake after a crash, never replay a tool call.
async function handle(message) {
  if (message.method === "initialize") {
    stop();
    initialize = message;
    return start();
  }
  if (message.method === "ping") return { jsonrpc: "2.0", id: message.id, result: {} };
  if (!initialize) throw new Error("Initialize first");
  if (browser) {
    try {
      return await send(browser, message);
    } catch (error) {
      // The socket can close before Node receives the child's exit event.
      if (message.method !== "tools/list") throw error;
      stop();
    }
  }
  if (!closing) {
    await start();
    if (message.method !== "notifications/initialized") {
      await send(browser, { jsonrpc: "2.0", method: "notifications/initialized" });
    }
  }
  return send(browser, message);
}

for await (const line of input) {
  if (closing) break;
  let message;
  try {
    message = JSON.parse(line);
    const reply = await handle(message);
    if (reply && message.id !== undefined) console.log(JSON.stringify(reply));
  } catch (error) {
    if (closing) break;
    if (message) stop();
    if (message?.id !== undefined || !message) {
      console.log(
        JSON.stringify({
          jsonrpc: "2.0",
          id: message?.id ?? null,
          error: message
            ? {
                code: -32000,
                message: `Blood Browser ${version} unavailable; check the Unix backend and port${error?.message ? ` (${error.message})` : ""}`,
              }
            : { code: -32700, message: "Invalid JSON" },
        }),
      );
    }
  }
}
