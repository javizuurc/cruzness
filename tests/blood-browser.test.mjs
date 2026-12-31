import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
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
