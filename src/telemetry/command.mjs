import { readCruznessConfig } from "../cruzness-config.mjs";
import { existingProjectIdFor } from "./capture.mjs";
import { diffSummaries, loadTelemetry, parsePeriod, storageStatus, summarize } from "./report.mjs";
import {
  formatAgentModels,
  formatComparison,
  formatCost,
  formatEfficiency,
  formatExtensions,
  formatOutcomes,
  formatServers,
  formatSessions,
  formatSkills,
  formatStatus,
  formatSummary,
  formatTools,
} from "./format.mjs";

const COMMANDS = new Set([
  "status",
  "summary",
  "usage",
  "agents",
  "tools",
  "skills",
  "mcp",
  "extensions",
  "sessions",
  "cost",
  "efficiency",
  "outcomes",
  "compare",
]);

// Resolves a `/telemetry [comando] [periodo]` invocation entirely on the local
// machine: config, hashed identifiers, JSONL reads and text formatting.
export async function runTelemetryCommand({ directory, input = "", environment = process.env }) {
  const config = await readCruznessConfig(directory);
  const project = await existingProjectIdFor(directory, environment);
  const scope = project ?? "p_none";
  const extensionServers = {};
  for (const [name, extension] of Object.entries(config.extensions)) {
    if (!extension.enabled) continue;
    for (const server of extension.servers) extensionServers[server.name] = name;
  }

  const parts = input.trim().split(/\s+/).filter(Boolean);
  const command = COMMANDS.has(parts[0]) ? parts.shift() : "summary";

  if (command === "status") {
    const storage = await storageStatus(environment);
    const loaded = await loadTelemetry(environment);
    const summary = summarize(loaded.records, {}, { extensionServers });
    return formatStatus({ config, storage, loaded, summary, project: project ?? "N/D" });
  }

  const period = parsePeriod(parts[0] ?? "7d");
  const loaded = await loadTelemetry(environment, {
    project: scope,
    from: period.from,
    to: period.to,
  });
  const summary = summarize(loaded.records, period, { extensionServers });
  if (command === "compare") {
    const length = period.to.getTime() - period.from.getTime();
    const previousTo = new Date(period.from.getTime() - 1);
    const previousFrom = new Date(previousTo.getTime() - length);
    const previous = summarize(
      (await loadTelemetry(environment, { project: scope, from: previousFrom, to: previousTo }))
        .records,
      { from: previousFrom, to: previousTo, label: "periodo anterior" },
      { extensionServers },
    );
    return formatComparison(diffSummaries(summary, previous));
  }
  if (command === "tools") return formatTools(summary);
  if (command === "skills") return formatSkills(summary);
  if (command === "mcp") return formatServers(summary);
  if (command === "extensions") return formatExtensions(summary);
  if (command === "sessions") return formatSessions(summary);
  if (command === "usage" || command === "agents") return formatAgentModels(summary);
  if (command === "efficiency") return formatEfficiency(summary);
  if (command === "outcomes") return formatOutcomes(summary);
  if (command === "cost") return formatCost(summary);
  return formatSummary(summary, { project: project ?? "N/D" });
}
