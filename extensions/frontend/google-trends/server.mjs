import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchGoogleTrends, TrendsSourceError, TrendsValidationError } from "./source.mjs";

const types = {
  "/": "text/html; charset=utf-8",
  "/index.html": "text/html; charset=utf-8",
  "/styles.css": "text/css; charset=utf-8",
  "/app.js": "text/javascript; charset=utf-8",
};

export function createTrendsServer({
  fetchImpl = fetch,
  root = dirname(fileURLToPath(import.meta.url)),
} = {}) {
  return createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method !== "GET") {
      res.writeHead(405, { Allow: "GET" }).end();
      return;
    }
    if (url.pathname === "/api/trends") {
      try {
        const result = await fetchGoogleTrends({
          terms: url.searchParams.get("q") ?? "",
          geo: url.searchParams.get("geo") ?? "ES",
          timeframe: url.searchParams.get("time") ?? "today 12-m",
          fetchImpl,
        });
        res
          .writeHead(200, { "Content-Type": "application/json; charset=utf-8" })
          .end(JSON.stringify(result));
      } catch (error) {
        const status =
          error instanceof TrendsValidationError || error instanceof TrendsSourceError
            ? error.status
            : 502;
        res
          .writeHead(status, { "Content-Type": "application/json; charset=utf-8" })
          .end(JSON.stringify({ error: error.message, code: error.code ?? "UPSTREAM_ERROR" }));
      }
      return;
    }
    const type = types[url.pathname];
    if (!type) {
      res.writeHead(404).end();
      return;
    }
    const path = resolve(
      root,
      "public",
      url.pathname === "/" ? "index.html" : url.pathname.slice(1),
    );
    if (!path.startsWith(resolve(root, "public") + sep)) {
      res.writeHead(404).end();
      return;
    }
    try {
      res.writeHead(200, { "Content-Type": type }).end(await readFile(path));
    } catch {
      res.writeHead(404).end();
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const index = process.argv.indexOf("--port");
  const port = Number(index >= 0 ? process.argv[index + 1] : process.env.PORT || 4310);
  createTrendsServer().listen(port, "127.0.0.1", () =>
    console.log(`Google Trends: http://127.0.0.1:${port}`),
  );
}
