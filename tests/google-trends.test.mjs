import test from "node:test";
import assert from "node:assert/strict";
import { createTrendsServer } from "../extensions/frontend/google-trends/server.mjs";
import {
  fetchGoogleTrends,
  TrendsSourceError,
  TrendsValidationError,
} from "../extensions/frontend/google-trends/source.mjs";

const response = (data, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (typeof data === "string" ? data : JSON.stringify(data)),
});
const explore = {
  widgets: [{ id: "TIMESERIES", token: "secret", request: { request: { comparisonItem: [] } } }],
};
const timeline = {
  default: {
    timelineData: [
      { time: "1704067200", value: [20] },
      { time: "1706745600", value: [40] },
    ],
  },
};

test("parses XSSI and normalizes Google Trends points", async () => {
  const calls = [];
  const result = await fetchGoogleTrends({
    terms: " cats ",
    fetchImpl: async (url) => {
      calls.push(String(url));
      return response(`)]}',${JSON.stringify(calls.length === 1 ? explore : timeline)}`);
    },
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(result.points, [
    { date: "2024-01-01", values: [20] },
    { date: "2024-02-01", values: [40] },
  ]);
  assert.deepEqual(result.terms, ["cats"]);
});

test("validates terms, geo and timeframe", async () => {
  for (const input of [
    { terms: "" },
    { terms: ["a", "b", "c", "d", "e", "f"] },
    { terms: "a", geo: "es" },
    { terms: "a", timeframe: "bad" },
  ]) {
    await assert.rejects(fetchGoogleTrends(input), TrendsValidationError);
  }
});

test("maps upstream failures and empty timeline", async () => {
  for (const status of [403, 429])
    await assert.rejects(
      fetchGoogleTrends({ terms: "a", fetchImpl: async () => response("", status) }),
      (error) => error instanceof TrendsSourceError && error.status === 429,
    );
  for (const bad of [response("", 500), response("{oops"), response({ widgets: [] })]) {
    await assert.rejects(
      fetchGoogleTrends({ terms: "a", fetchImpl: async () => bad }),
      (error) => error instanceof TrendsSourceError && error.status === 502,
    );
  }
  let calls = 0;
  const empty = await fetchGoogleTrends({
    terms: "a",
    fetchImpl: async () => response(++calls === 1 ? explore : { default: { timelineData: [] } }),
  });
  assert.deepEqual(empty.points, []);
  const partial = await fetchGoogleTrends({
    terms: "a,b",
    fetchImpl: async (url) =>
      response(
        String(url).includes("/explore")
          ? explore
          : { default: { timelineData: [{ time: "1704067200", value: [20] }] } },
      ),
  });
  assert.deepEqual(partial.points, [{ date: "2024-01-01", values: [20, null] }]);
});

test("HTTP server serves assets and API statuses", async (t) => {
  const server = createTrendsServer({ fetchImpl: async () => response(explore) });
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const path of ["/", "/styles.css", "/app.js"]) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200);
    assert.match(
      res.headers.get("content-type"),
      path.endsWith(".css") ? /text\/css/ : path.endsWith(".js") ? /javascript/ : /text\/html/,
    );
  }
  assert.equal((await fetch(`${base}/api/trends?q=a`)).status, 200);
  assert.equal((await fetch(`${base}/api/trends`)).status, 400);
  const limited = createTrendsServer({ fetchImpl: async () => response("", 429) });
  limited.listen(0, "127.0.0.1");
  await new Promise((resolve) => limited.once("listening", resolve));
  t.after(() => limited.close());
  assert.equal(
    (await fetch(`http://127.0.0.1:${limited.address().port}/api/trends?q=a`)).status,
    429,
  );
  const failed = createTrendsServer({ fetchImpl: async () => response("", 500) });
  failed.listen(0, "127.0.0.1");
  await new Promise((resolve) => failed.once("listening", resolve));
  t.after(() => failed.close());
  assert.equal(
    (await fetch(`http://127.0.0.1:${failed.address().port}/api/trends?q=a`)).status,
    502,
  );
  assert.equal((await fetch(`${base}/missing`)).status, 404);
  assert.equal((await fetch(base, { method: "POST" })).status, 405);
});
