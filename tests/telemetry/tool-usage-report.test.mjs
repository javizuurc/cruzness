import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const script = fileURLToPath(
  new URL("../../scripts/metrics/telemetry/tool-usage-report.mjs", import.meta.url),
);

describe("tool usage report", () => {
  it("summarizes telemetry, compares files, tolerates older lines, and rejects malformed input", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cruzness-tool-report-"));
    try {
      const beforePath = join(dir, "before.jsonl");
      const afterPath = join(dir, "after.jsonl");
      const rows = [
        { sessionID: "one", tool: "shell", category: "other", commandSegments: 2, durationMs: 10 },
        { sessionID: "one", tool: "read", category: "file-explore", targetHash: "same" },
        { sessionID: "one", tool: "read", category: "file-explore", targetHash: "same" },
        { sessionID: "one", tool: "read", category: "file-explore", targetHash: "same" },
        { sessionID: "two", tool: "fetch", category: "mcp", kind: "mcp" },
        { sessionID: "two", tool: "skill", category: "skill", kind: "skill" },
        { sessionID: "two", tool: "subagent", category: "delegation" },
        { sessionID: "two", tool: "old-tool" },
      ];
      await writeFile(beforePath, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
      await writeFile(
        afterPath,
        `${JSON.stringify({ sessionID: "one", tool: "shell", category: "other" })}\n`,
      );
      const result = spawnSync(process.execPath, [script, beforePath, afterPath], {
        encoding: "utf8",
      });
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.before.totalCalls, 8);
      assert.equal(report.before.sessions, 2);
      assert.equal(report.before.runsOfThreePlus, 1);
      assert.equal(report.before.maxRun, 3);
      assert.equal(report.before.repeatedReads, 2);
      assert.equal(report.before.chainedShellCalls, 1);
      assert.equal(report.before.mcpCalls, 1);
      assert.equal(report.before.skillCalls, 1);
      // old-tool has no category, so the share covers the 7 classified calls.
      assert.equal(report.before.aggregationShare, 1 / 7);
      assert.deepEqual(report.before.coverage, {
        category: 7,
        duration: 1,
        commandSegments: 1,
        targetHash: 3,
      });
      // The after file has a shell call without commandSegments: unknown, not zero.
      assert.equal(report.after.chainedShellCalls, null);
      assert.equal(report.after.averageCommandSegments, null);
      assert.equal(report.delta.totals.countDelta, -7);
      assert.equal(report.delta.byTool.read.percentDelta, -100);
      await writeFile(beforePath, "{bad json}\n");
      const malformed = spawnSync(process.execPath, [script, beforePath], { encoding: "utf8" });
      assert.equal(malformed.status, 1);
      assert.match(malformed.stderr, /before\.jsonl:1 is not valid JSON/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("accepts inventory snapshots without tool fields", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cruzness-tool-report-"));
    try {
      const usagePath = join(dir, "usage.jsonl");
      const inventoryPath = join(dir, "inventory.jsonl");
      await writeFile(usagePath, `${JSON.stringify({ sessionID: "one", tool: "shell" })}\n`);
      const inventory = [
        {
          capturedAt: "2026-12-12T18:48:28.305Z",
          source: "session.context",
          sessionID: "one",
          agent: "build",
          model: "opencode-go/subq-savant-1.4-free",
          tools: ["edit", "read", "shell"],
          toolCount: 3,
        },
        {
          capturedAt: "2026-12-12T18:49:28.305Z",
          source: "session.context",
          sessionID: "two",
          agent: "build",
          model: "opencode-go/subq-savant-1.4-free",
          tools: ["read", "shell"],
          toolCount: 2,
        },
      ];
      await writeFile(inventoryPath, `${inventory.map((row) => JSON.stringify(row)).join("\n")}\n`);
      const result = spawnSync(
        process.execPath,
        [script, usagePath, "--inventory", inventoryPath],
        { encoding: "utf8" },
      );
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.inventory.snapshots, 2);
      assert.equal(report.inventory.uniqueTools, 3);
      assert.equal(report.inventory.averageToolCount, 2.5);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("returns null, not zero, when records cannot answer a metric", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cruzness-tool-report-"));
    try {
      const usagePath = join(dir, "old.jsonl");
      const rows = [
        { sessionID: "one", tool: "read" },
        { sessionID: "one", tool: "shell" },
      ];
      await writeFile(usagePath, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
      const result = spawnSync(process.execPath, [script, usagePath], { encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.before.repeatedReads, null);
      assert.equal(report.before.chainedShellCalls, null);
      assert.equal(report.before.averageCommandSegments, null);
      assert.equal(report.before.aggregationShare, null);
      assert.equal(report.before.averageDurationMs, null);
      assert.deepEqual(report.before.coverage, {
        category: 0,
        duration: 0,
        commandSegments: 0,
        targetHash: 0,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("counts runs in start order when calls finish out of order", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cruzness-tool-report-"));
    try {
      const usagePath = join(dir, "usage.jsonl");
      // File order is completion order: read, grep, read, read.
      const rows = [
        { sessionID: "one", tool: "read", sequence: 1 },
        { sessionID: "one", tool: "grep", sequence: 4 },
        { sessionID: "one", tool: "read", sequence: 2 },
        { sessionID: "one", tool: "read", sequence: 3 },
      ];
      await writeFile(usagePath, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
      const result = spawnSync(process.execPath, [script, usagePath], { encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.before.runsOfThreePlus, 1);
      assert.equal(report.before.maxRun, 3);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
