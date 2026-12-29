#!/usr/bin/env node
import { stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { readCruznessConfig } from "../../../src/cruzness-config.mjs";
import { existingProjectIdFor } from "../../../src/telemetry/capture.mjs";
import {
  clearTelemetry,
  diffSummaries,
  exportRecords,
  loadTelemetry,
  parsePeriod,
  storageStatus,
  summarize,
} from "../../../src/telemetry/report.mjs";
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
} from "../../../src/telemetry/format.mjs";

function parseOptions(args) {
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (!argument.startsWith("--")) continue;
    const key = argument.slice(2);
    const next = args[index + 1];
    if (next !== undefined && !next.startsWith("--")) {
      options[key] = next;
      index++;
    } else {
      options[key] = true;
    }
  }
  return options;
}

async function main() {
  const [command = "summary", ...args] = process.argv.slice(2);
  const options = parseOptions(args);
  if (command === "help" || options.help) {
    console.log(`Uso: npm run telemetry -- <comando> [opciones]

Comandos: status, summary, usage, cost, tools, agents, skills, mcp, extensions, sessions, efficiency, outcomes, compare, export, clear
Opciones: --period 7d|week|30d|today|month|YYYY-MM-DD..YYYY-MM-DD
          --all-projects  --json  --format json|csv  --output <archivo>
          --force  --before <fecha>  --yes  --directory <ruta>`);
    return;
  }

  const directory = path.resolve(options.directory ?? process.cwd());
  const environment = process.env;
  const config = await readCruznessConfig(directory);
  const project = await existingProjectIdFor(directory, environment);
  const extensionServers = {};
  for (const [name, extension] of Object.entries(config.extensions)) {
    if (!extension.enabled) continue;
    for (const server of extension.servers) extensionServers[server.name] = name;
  }
  const summaryOptions = { extensionServers };

  if (command === "status") {
    const storage = await storageStatus(environment);
    const loaded = await loadTelemetry(environment);
    const summary = summarize(loaded.records, {}, summaryOptions);
    console.log(formatStatus({ config, storage, loaded, summary, project: project ?? "N/D" }));
    if (options.json)
      console.log(JSON.stringify({ config: config.chats, storage, summary }, null, 2));
    return;
  }

  const period = parsePeriod(options.period ?? "30d");
  const scope = options["all-projects"] ? undefined : (project ?? "p_none");
  const loaded = await loadTelemetry(environment, {
    project: scope,
    from: period.from,
    to: period.to,
  });
  const summary = summarize(loaded.records, period, summaryOptions);

  if (command === "summary") {
    if (options.json) console.log(JSON.stringify(summary, null, 2));
    else console.log(formatSummary(summary, { project: scope }));
  } else if (command === "usage" || command === "agents") {
    if (options.json) {
      const value =
        command === "usage"
          ? summary.agentModels
          : { byAgent: summary.byAgent, agentModels: summary.agentModels };
      console.log(JSON.stringify(value, null, 2));
    } else {
      console.log(formatAgentModels(summary));
    }
  } else if (command === "tools") {
    if (options.json) console.log(JSON.stringify(summary.byTool, null, 2));
    else console.log(formatTools(summary));
  } else if (command === "skills") {
    if (options.json) console.log(JSON.stringify(summary.bySkill, null, 2));
    else console.log(formatSkills(summary));
  } else if (command === "mcp") {
    if (options.json) console.log(JSON.stringify(summary.byServer, null, 2));
    else console.log(formatServers(summary));
  } else if (command === "extensions") {
    if (options.json) console.log(JSON.stringify(summary.extensions, null, 2));
    else console.log(formatExtensions(summary));
  } else if (command === "sessions") {
    if (options.json) console.log(JSON.stringify(summary.sessionDetails, null, 2));
    else console.log(formatSessions(summary));
  } else if (command === "efficiency") {
    if (options.json) console.log(JSON.stringify(summary.efficiency, null, 2));
    else console.log(formatEfficiency(summary));
  } else if (command === "outcomes") {
    if (options.json) console.log(JSON.stringify(summary.outcomes, null, 2));
    else console.log(formatOutcomes(summary));
  } else if (command === "cost") {
    if (options.json) console.log(JSON.stringify(summary.cost, null, 2));
    else console.log(formatCost(summary));
  } else if (command === "compare") {
    const length = period.to.getTime() - period.from.getTime();
    const previousTo = new Date(period.from.getTime() - 1);
    const previousFrom = new Date(previousTo.getTime() - length);
    const previous = summarize(
      (
        await loadTelemetry(environment, {
          project: scope,
          from: previousFrom,
          to: previousTo,
        })
      ).records,
      { from: previousFrom, to: previousTo, label: "periodo anterior" },
      summaryOptions,
    );
    const rows = diffSummaries(summary, previous);
    if (options.json) console.log(JSON.stringify(rows, null, 2));
    else console.log(formatComparison(rows));
  } else if (command === "export") {
    const format = options.format ?? "json";
    const output = exportRecords(loaded.records, format);
    if (options.output) {
      const target = path.resolve(options.output);
      let exists = true;
      try {
        await stat(target);
      } catch (error) {
        if (error.code === "ENOENT") exists = false;
        else throw error;
      }
      if (exists && !options.force) {
        throw new Error(`el archivo ya existe: ${target} (usa --force)`);
      }
      await writeFile(target, output, { mode: 0o600 });
      console.log(`Exportados ${loaded.records.length} registros a ${target}`);
    } else {
      process.stdout.write(output);
    }
  } else if (command === "clear") {
    const before = options.before ? new Date(`${options.before}T00:00:00.000Z`) : undefined;
    if (before && Number.isNaN(before.getTime()))
      throw new Error(`fecha no válida: ${options.before}`);
    const result = await clearTelemetry(environment, {
      project: project ?? "p_none",
      before,
      allProjects: Boolean(options["all-projects"]),
      dryRun: !options.yes,
    });
    console.log(
      `${options.yes ? "Eliminados" : "Se eliminarían"} ${result.recordsRemoved} registros ` +
        `(${result.filesChanged} archivos modificados, ${result.filesDeleted} eliminados).` +
        (options.yes ? "" : " Añade --yes para confirmar."),
    );
  } else {
    throw new Error(`comando desconocido: ${command}`);
  }
}

main().catch((error) => {
  console.error(`Telemetry failed: ${error.message}`);
  process.exitCode = 1;
});
