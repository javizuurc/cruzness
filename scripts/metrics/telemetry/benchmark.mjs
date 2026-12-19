#!/usr/bin/env node
import { mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { observabilityDirectory } from "../../../src/telemetry/storage.mjs";
import { createTelemetryCapture } from "../../../src/telemetry/capture.mjs";
import { loadTelemetry, summarize } from "../../../src/telemetry/report.mjs";

const callsArgument = process.argv.find((argument) => argument.startsWith("--calls="));
const CALLS = Number(
  callsArgument?.slice("--calls=".length) ?? process.env.TELEMETRY_BENCH_CALLS ?? 2000,
);
const LEVELS = ["off", "basic", "advanced"];

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
}

function event(index) {
  const shell = index % 3 === 0;
  return {
    id: `call_${index}`,
    sessionID: "ses_benchmark",
    agent: index % 2 ? "fast" : "medium",
    tool: shell ? "shell" : "read",
    input: shell ? { command: "git status" } : { filePath: `C:\\project\\file-${index}.txt` },
    status: "completed",
  };
}

async function runLevel(level) {
  const root = await mkdtemp(path.join(tmpdir(), "cruzness-bench-"));
  try {
    const environment = { OPENCODE_CONFIG_DIR: path.join(root, "config") };
    const directory = path.join(root, "project");
    await mkdir(directory, { recursive: true });
    const capture = createTelemetryCapture({
      directory,
      level,
      retentionDays: 30,
      environment,
    });

    if (global.gc) global.gc();
    const heapBefore = process.memoryUsage().heapUsed;
    const durations = [];
    const started = performance.now();
    for (let index = 0; index < CALLS; index++) {
      const call = event(index);
      capture?.beginToolCall(call);
      const before = performance.now();
      await capture?.recordToolUsage(call);
      durations.push(performance.now() - before);
    }
    await capture?.flush();
    const elapsed = performance.now() - started;
    if (global.gc) global.gc();
    const heapAfter = process.memoryUsage().heapUsed;

    let files = 0;
    let bytes = 0;
    try {
      for (const name of await readdir(observabilityDirectory(environment))) {
        if (!name.startsWith("telemetry-")) continue;
        files++;
        bytes += (await stat(path.join(observabilityDirectory(environment), name))).size;
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }

    let reportMs = null;
    if (level !== "off") {
      const reportStarted = performance.now();
      const loaded = await loadTelemetry(environment);
      summarize(loaded.records, {});
      reportMs = performance.now() - reportStarted;
    }

    return {
      level,
      elapsed,
      perCall: elapsed / CALLS,
      p50: percentile(durations, 0.5),
      p95: percentile(durations, 0.95),
      files,
      bytes,
      heapDelta: global.gc ? heapAfter - heapBefore : null,
      reportMs,
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const results = [];
for (const level of LEVELS) results.push(await runLevel(level));
const baseline = results[0].p95;

console.log(`Telemetry benchmark · ${CALLS} tool calls per level`);
console.log("──────────────────────────────────────────────────────────────────────────────");
console.log("Nivel      p50      p95    sobrecoste p95   total    archivos   tamaño   informe");
for (const result of results) {
  const overhead = result.level === "off" ? "—" : `${(result.p95 - baseline).toFixed(3)} ms`;
  console.log(
    `${result.level.padEnd(9)} ${result.p50.toFixed(3).padStart(7)} ms ${result.p95.toFixed(3).padStart(7)} ms ` +
      `${overhead.padStart(14)} ${result.elapsed.toFixed(0).padStart(7)} ms ${String(result.files).padStart(9)} ` +
      `${`${(result.bytes / 1024).toFixed(1)} KiB`.padStart(9)} ${result.reportMs === null ? "        —" : `${result.reportMs.toFixed(1).padStart(7)} ms`}`,
  );
}
console.log("──────────────────────────────────────────────────────────────────────────────");
console.log(
  `Memoria (heap): ${results
    .map((result) =>
      result.heapDelta === null
        ? `${result.level} N/D`
        : `${result.level} ${(result.heapDelta / 1024).toFixed(0)} KiB`,
    )
    .join(" · ")}${global.gc ? "" : " (ejecuta con --expose-gc para medirla)"}`,
);
