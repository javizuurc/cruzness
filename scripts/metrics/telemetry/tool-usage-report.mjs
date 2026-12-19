#!/usr/bin/env node
import { readFile } from "node:fs/promises";

function sortedCounts(records, field) {
  const counts = {};
  for (const record of records) {
    const key = record[field] ?? "unknown";
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(counts).sort(([a, x], [b, y]) => y - x || a.localeCompare(b)),
  );
}

async function loadLines(path, type = "usage") {
  const text = await readFile(path, "utf8");
  return text.split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim()) return [];
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      throw new Error(`${path}:${index + 1} is not valid JSON`);
    }
    if (
      !record ||
      typeof record !== "object" ||
      Array.isArray(record) ||
      typeof record.sessionID !== "string"
    ) {
      throw new Error(`${path}:${index + 1} must contain string sessionID`);
    }
    if (type === "usage" && typeof record.tool !== "string") {
      throw new Error(`${path}:${index + 1} must contain string tool and sessionID`);
    }
    return [record];
  });
}

function summarize(records) {
  const sessions = new Map();
  for (const record of records) {
    if (!sessions.has(record.sessionID)) sessions.set(record.sessionID, []);
    sessions.get(record.sessionID).push(record);
  }
  let runsOfThreePlus = 0;
  let maxRun = 0;
  let repeatedReads = 0;
  let readsWithTarget = 0;
  for (const session of sessions.values()) {
    // Runs are start order, not completion order; old records without a
    // sequence keep file order instead of being sorted to the end.
    const ordered = session.every((record) => Number.isFinite(record.sequence))
      ? [...session].sort((a, b) => a.sequence - b.sequence)
      : session;
    let previous;
    let run = 0;
    const readTargets = new Set();
    for (const record of ordered) {
      run = record.tool === previous ? run + 1 : 1;
      previous = record.tool;
      maxRun = Math.max(maxRun, run);
      if (run === 3) runsOfThreePlus++;
      if (record.tool === "read" && record.targetHash) {
        readsWithTarget++;
        if (readTargets.has(record.targetHash)) repeatedReads++;
        readTargets.add(record.targetHash);
      }
    }
  }
  const shell = records.filter((record) => record.tool === "shell");
  const shellSegments = shell.filter((record) => Number.isFinite(record.commandSegments));
  const durations = records.filter(
    (record) => typeof record.durationMs === "number" && Number.isFinite(record.durationMs),
  );
  const categorized = records.filter((record) => typeof record.category === "string").length;
  const categories = sortedCounts(records, "category");
  const aggregates = (categories.delegation ?? 0) + (categories.aggregate ?? 0);
  return {
    totalCalls: records.length,
    sessions: sessions.size,
    byTool: sortedCounts(records, "tool"),
    byCategory: categories,
    mcpCalls: records.filter((record) => record.kind === "mcp" || record.category === "mcp").length,
    skillCalls: records.filter((record) => record.kind === "skill" || record.category === "skill")
      .length,
    // null means the records cannot answer the question; 0 would claim "none".
    aggregationShare: categorized ? aggregates / categorized : null,
    runsOfThreePlus,
    maxRun,
    repeatedReads: readsWithTarget ? repeatedReads : null,
    shellCalls: shell.length,
    chainedShellCalls: shellSegments.length
      ? shellSegments.filter((record) => record.commandSegments > 1).length
      : null,
    averageCommandSegments: shellSegments.length
      ? shellSegments.reduce((sum, record) => sum + record.commandSegments, 0) /
        shellSegments.length
      : null,
    averageDurationMs: durations.length
      ? durations.reduce((sum, record) => sum + record.durationMs, 0) / durations.length
      : null,
    coverage: {
      category: categorized,
      duration: durations.length,
      commandSegments: shellSegments.length,
      targetHash: readsWithTarget,
    },
  };
}

function delta(before, after) {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return Object.fromEntries(
    keys.map((key) => {
      const prior = before[key] ?? 0;
      const current = after[key] ?? 0;
      return [
        key,
        {
          before: prior,
          after: current,
          countDelta: current - prior,
          percentDelta: prior === 0 ? null : ((current - prior) / prior) * 100,
        },
      ];
    }),
  );
}

try {
  const args = process.argv.slice(2);
  let inventoryPath;
  const inventoryIndex = args.indexOf("--inventory");
  if (inventoryIndex !== -1) {
    if (!args[inventoryIndex + 1]) throw new Error("--inventory requires a file path");
    inventoryPath = args[inventoryIndex + 1];
    args.splice(inventoryIndex, 2);
  }
  if (args.length < 1 || args.length > 2) {
    throw new Error(
      "Usage: node scripts/metrics/telemetry/tool-usage-report.mjs <tool-usage.jsonl> [<after.jsonl>] [--inventory <tool-inventory.jsonl>]",
    );
  }
  const before = summarize(await loadLines(args[0]));
  const result = { before };
  if (args[1]) {
    const after = summarize(await loadLines(args[1]));
    result.after = after;
    result.delta = {
      byTool: delta(before.byTool, after.byTool),
      byCategory: delta(before.byCategory, after.byCategory),
      totals: {
        before: before.totalCalls,
        after: after.totalCalls,
        countDelta: after.totalCalls - before.totalCalls,
        percentDelta:
          before.totalCalls === 0
            ? null
            : ((after.totalCalls - before.totalCalls) / before.totalCalls) * 100,
      },
    };
  }
  if (inventoryPath) {
    const snapshots = await loadLines(inventoryPath, "inventory");
    const counts = snapshots.map((record) => {
      const count = record.toolCount ?? record.tools?.length ?? record.tools;
      if (typeof count !== "number" || !Number.isFinite(count))
        throw new Error("Inventory lines must include numeric toolCount or tools");
      return count;
    });
    result.inventory = {
      snapshots: counts.length,
      uniqueTools: new Set(
        snapshots.flatMap((record) => (Array.isArray(record.tools) ? record.tools : [])),
      ).size,
      averageToolCount: counts.length
        ? counts.reduce((sum, count) => sum + count, 0) / counts.length
        : 0,
    };
  }
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(`Tool usage report failed: ${error.message}`);
  process.exit(1);
}
