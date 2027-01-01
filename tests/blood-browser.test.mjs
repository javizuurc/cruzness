import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { createServer } from "node:net";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const manager = fileURLToPath(new URL("../extensions/frontend/blood-browser.mjs", import.meta.url));

// Run a real HTTP child so EOF, process death and port ownership cross the stdio boundary.
const fixture = `
  const { createServer } = require("node:http");
  const args = process.argv.slice(1);
  const token = process.env.BLOOD_BROWSER_TOKEN;
  const host = args[args.indexOf("--host") + 1];
  if (!token || host !== "127.0.0.1") process.exit(1);
  let probed = false;
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer " + token) {
      probed = true;
      return res.writeHead(401).end();
    }
    let data = "";
    for await (const chunk of req) data += chunk;
    const { method, id } = JSON.parse(data);
    if (method === "initialize" && probed) {
      res.setHeader("Mcp-Session-Id", "test-session");
      return res.end(JSON.stringify({ jsonrpc:"2.0", id, result:{serverInfo:{version:"0.1.14"}} }));
    }
    if (req.headers["mcp-session-id"] !== "test-session") return res.writeHead(403).end();
    if (!id) return res.writeHead(202).end();
    res.end(JSON.stringify({ jsonrpc:"2.0", id, result:{pid:process.pid, port:server.address().port} }));
  });
  server.listen(Number(args[args.indexOf("--port") + 1]), host);
`;

test(
  "Blood Browser authenticates, recovers a dead service and releases its port on EOF",
  { timeout: 15000 },
  async (t) => {
    const config = {
      backend: "local",
      command: [process.execPath, "-e", fixture],
      version: "0.1.14",
    };
    const child = spawn(process.execPath, [manager, JSON.stringify(config)]);
    t.after(() => child.stdin.end());
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    async function request(method, id) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, id })}\n`);
      if (!id) return;
      const reply = JSON.parse((await lines.next()).value);
      assert.equal(reply.id, id);
      assert.equal(reply.error, undefined);
      return reply.result;
    }
    await request("initialize", 1);
    await request("notifications/initialized");
    const first = await request("tools/list", 2);
    const url = (port) => `http://127.0.0.1:${port}/mcp`;
    assert.equal((await fetch(url(first.port))).status, 401);
    process.kill(first.pid);
    await assert.rejects(fetch(url(first.port), { signal: AbortSignal.timeout(1000) }));
    const second = await request("tools/list", 3);
    assert.notEqual(second.pid, first.pid);
    const exited = once(child, "exit");
    child.stdin.end();
    assert.equal((await exited)[0], 0);
    await assert.rejects(fetch(url(second.port)));
  },
);

test(
  "Blood Browser reports an early backend exit and its stderr instead of timing out",
  { timeout: 5000 },
  async (t) => {
    const child = spawn(process.execPath, [
      manager,
      JSON.stringify({
        backend: "local",
        command: [
          process.execPath,
          "-e",
          "console.error('backend startup failed'); process.exit(23)",
        ],
        version: "0.1.14",
      }),
    ]);
    t.after(() => child.stdin.end());
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "initialize", id: 1 })}\n`);
    const reply = JSON.parse((await lines.next()).value);
    assert.match(reply.error.message, /process exited with code 23/);
    assert.match(reply.error.message, /backend startup failed/);
  },
);

test(
  "Blood Browser reports when its configured port is already in use",
  { timeout: 5000 },
  async (t) => {
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    const port = server.address().port;
    const child = spawn(process.execPath, [
      manager,
      JSON.stringify({
        backend: "local",
        command: [process.execPath, "-e", fixture],
        version: "0.1.14",
        port,
      }),
    ]);
    t.after(() => child.stdin.end());
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "initialize", id: 1 })}\n`);
    const reply = JSON.parse((await lines.next()).value);
    assert.match(reply.error.message, /EADDRINUSE/);
    assert.ok(reply.error.message.includes(String(port)));
  },
);

test(
  "Blood Browser Docker backend serves MCP on the configured host port and removes its container",
  { skip: process.env.BLOOD_BROWSER_DOCKER_TEST !== "1", timeout: 90000 },
  async (t) => {
    const portServer = createServer().listen(0, "127.0.0.1");
    await once(portServer, "listening");
    const port = portServer.address().port;
    await new Promise((resolve) => portServer.close(resolve));

    const child = spawn(process.execPath, [
      manager,
      JSON.stringify({ backend: "docker", command: ["docker"], version: "0.1.14", port }),
    ]);
    t.after(() => child.stdin.end());
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    async function request(method, id, params) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, id, params })}\n`);
      if (id === undefined) return;
      const reply = JSON.parse((await lines.next()).value);
      assert.equal(reply.id, id);
      assert.equal(reply.error, undefined, reply.error?.message);
      return reply.result;
    }

    const initialized = await request("initialize", 1, {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    assert.equal(initialized.serverInfo.version, "0.1.14");
    await request("notifications/initialized");
    const tools = await request("tools/list", 2);
    assert.ok(tools.tools.some(({ name }) => name === "goto"));
    const url = `http://127.0.0.1:${port}/mcp`;
    assert.equal((await fetch(url)).status, 401);

    const exited = once(child, "exit");
    child.stdin.end();
    assert.equal((await exited)[0], 0);
    await assert.rejects(fetch(url, { signal: AbortSignal.timeout(5000) }));
  },
);
