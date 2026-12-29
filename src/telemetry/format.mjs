function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "N/D";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function formatNumber(value, digits = 0) {
  if (!Number.isFinite(value)) return "N/D";
  return new Intl.NumberFormat("es-ES", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

function formatPercent(value) {
  return Number.isFinite(value) ? `${formatNumber(value * 100, 1)} %` : "N/D";
}

function formatMs(value) {
  if (!Number.isFinite(value)) return "N/D";
  return value < 1000 ? `${formatNumber(value)} ms` : `${formatNumber(value / 1000, 2)} s`;
}

function formatDuration(ms) {
  if (!Number.isFinite(ms)) return "N/D";
  if (ms < 60000) return `${formatNumber(ms / 1000, 1)} s`;
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

function formatTokens(value) {
  if (!Number.isFinite(value)) return "N/D";
  if (value >= 1_000_000) return `${formatNumber(value / 1_000_000, 2)} M`;
  if (value >= 1_000) return `${formatNumber(value / 1_000, 1)} K`;
  return formatNumber(value);
}

function formatMoney(value, currency) {
  return Number.isFinite(value) ? `${formatNumber(value, 2)} ${currency}` : "N/D";
}

function formatDelta(value) {
  if (!Number.isFinite(value)) return "N/D";
  return `${value >= 0 ? "+" : ""}${formatNumber(value * 100, 1)} %`;
}

function formatCompareValue(row) {
  if (row.format === "percent") return formatPercent(row.current);
  if (row.format === "ms") return formatMs(row.current);
  if (row.format === "tokens") return formatTokens(row.current);
  if (row.format === "money") return formatNumber(row.current, 2);
  return formatNumber(row.current, row.format === "decimal" ? 1 : 0);
}

export function formatComparison(rows) {
  const lines = [
    "COMPARATIVA CON EL PERIODO ANTERIOR",
    "────────────────────────────────────────────────────────────",
  ];
  for (const row of rows) {
    const change =
      row.format === "percent" && Number.isFinite(row.current) && Number.isFinite(row.previous)
        ? `${row.current - row.previous >= 0 ? "+" : ""}${formatNumber((row.current - row.previous) * 100, 1)} pp`
        : formatDelta(row.change);
    lines.push(`  ${row.label.padEnd(24)} ${formatCompareValue(row).padStart(12)}   ${change}`);
  }
  return lines.join("\n");
}

function line(label, value) {
  return `  ${label.padEnd(26)} ${value}`;
}

function costs(cost) {
  const entries = Object.entries(cost.byCurrency);
  return entries.length
    ? entries.map(([currency, amount]) => formatMoney(amount, currency)).join(" · ")
    : "N/D (sin fuente de coste)";
}

export function formatSummary(summary, { project } = {}) {
  const { tools, tokens, cost, efficiency } = summary;
  const lines = [
    "CRUZNESS · TELEMETRY",
    "────────────────────────────────────────────",
    line("Proyecto", project ?? "todos"),
    line("Periodo", summary.range.label ?? "todo"),
    "",
    "ACTIVIDAD",
    line("Sesiones", formatNumber(summary.sessions)),
    line("Días activos", formatNumber(summary.activeDays)),
    line("Racha actual", `${formatNumber(summary.streak)} días`),
    line(
      "Hora punta (UTC)",
      summary.activity.byHour.some((value) => value)
        ? `${String(summary.activity.byHour.indexOf(Math.max(...summary.activity.byHour))).padStart(2, "0")}:00`
        : "N/D",
    ),
    line("Tiempo activo estimado", formatDuration(efficiency.activeTimeMs)),
    "",
    "HERRAMIENTAS",
    line("Llamadas", formatNumber(tools.calls)),
    line("Distintas", formatNumber(tools.unique)),
    line("Correctas", formatNumber(tools.successes)),
    line("Errores", formatNumber(tools.failures)),
    line("Canceladas", formatNumber(tools.cancellations)),
    line("Duración media", formatMs(tools.averageDurationMs)),
    line("Duración p95", formatMs(tools.p95DurationMs)),
    "",
    "CONSUMO",
    line("T. entrada", formatTokens(tokens.samples ? tokens.input : null)),
    line("T. salida", formatTokens(tokens.samples ? tokens.output : null)),
    line("T. caché lectura", formatTokens(tokens.samples ? tokens.cacheRead : null)),
    line(
      "T. caché escritura",
      formatTokens(tokens.cacheWriteSamples || tokens.cacheWrite ? tokens.cacheWrite : null),
    ),
    line("Ratio caché/entrada", formatPercent(tokens.cacheReadRatio)),
    line("Coste", costs(cost)),
    line("Cobertura consumo", `${tokens.samples}/${tokens.records} respuestas`),
    line(
      "Cobertura caché escr.",
      tokens.cacheWriteCoverageUnknown
        ? "N/D"
        : `${tokens.cacheWriteSamples}/${tokens.records} respuestas`,
    ),
    "",
    "RESULTADO",
    line(
      "Finalización",
      `${formatNumber(summary.outcomes.completedSessions)}/${formatNumber(summary.outcomes.sessions)} sesiones (n=${formatNumber(summary.outcomes.sessions)})`,
    ),
    line("Reintentos", formatNumber(summary.outcomes.retries)),
    line("Correcciones posteriores", formatNumber(summary.outcomes.corrections)),
    "",
    "EFICIENCIA",
    line("Llamadas por sesión", formatNumber(efficiency.callsPerSession, 1)),
    line("Llamadas por día", formatNumber(efficiency.callsPerDay, 1)),
    line("Tasa de error", formatPercent(efficiency.errorRate)),
    line("Exploración", formatPercent(efficiency.explorationShare)),
    line("Edición", formatPercent(efficiency.editShare)),
    line("Validación", formatPercent(efficiency.validationShare)),
    line("Lecturas repetidas", formatPercent(efficiency.repeatedReadShare)),
  ];
  const extensions = Object.entries(summary.extensions);
  if (extensions.length) {
    lines.push("", "EXTENSIONES");
    for (const [name, calls] of extensions) {
      lines.push(line(name, `${formatNumber(calls)} llamadas MCP`));
    }
  }
  return lines.join("\n");
}

export function formatAgentModels(summary) {
  const lines = ["AGENTE × MODELO", "────────────────────────────────────────────────────────────"];
  if (!summary.agentModels.length) {
    lines.push("  Sin datos.");
    return lines.join("\n");
  }
  for (const entry of summary.agentModels) {
    const entryCosts = Object.entries(entry.cost)
      .map(([currency, amount]) => formatMoney(amount, currency))
      .join(" ");
    lines.push(
      `  ${(entry.agent ?? "unknown").padEnd(10)} ${(entry.model ?? "N/D").padEnd(28)} ` +
        `llamadas ${formatNumber(entry.calls).padStart(5)}  respuestas ${formatNumber(entry.responses).padStart(4)}  ` +
        `in ${(entry.tokenSamples ? formatTokens(entry.input) : "N/D").padStart(8)}  ` +
        `out ${(entry.tokenSamples ? formatTokens(entry.output) : "N/D").padStart(8)}  ` +
        `caché ${(entry.tokenSamples ? formatTokens(entry.cacheRead) : "N/D").padStart(8)}  coste ${entryCosts || "N/D"}`,
    );
  }
  return lines.join("\n");
}

export function formatSkills(summary) {
  const lines = ["SKILLS", "────────────────────────────────────────────────────────────"];
  const entries = Object.entries(summary.bySkill);
  if (!entries.length) {
    lines.push("  Sin datos.");
    return lines.join("\n");
  }
  for (const [skill, calls] of entries) {
    lines.push(`  ${skill.padEnd(28)} ${formatNumber(calls)} cargas`);
  }
  return lines.join("\n");
}

export function formatServers(summary) {
  const lines = ["MCP", "────────────────────────────────────────────────────────────"];
  const entries = Object.entries(summary.byServer);
  if (!entries.length) {
    lines.push("  Sin datos.");
    return lines.join("\n");
  }
  for (const [server, calls] of entries) {
    lines.push(`  ${server.padEnd(28)} ${formatNumber(calls)} llamadas`);
  }
  return lines.join("\n");
}

export function formatExtensions(summary) {
  const lines = ["EXTENSIONES", "────────────────────────────────────────────────────────────"];
  const entries = Object.entries(summary.extensions);
  if (!entries.length) {
    lines.push("  Sin actividad MCP atribuible.");
    return lines.join("\n");
  }
  for (const [name, calls] of entries) {
    lines.push(`  ${name.padEnd(28)} ${formatNumber(calls)} llamadas MCP`);
  }
  return lines.join("\n");
}

export function formatSessions(summary) {
  const lines = ["SESIONES", "────────────────────────────────────────────────────────────"];
  if (!summary.sessionDetails.length) {
    lines.push("  Sin datos.");
    return lines.join("\n");
  }
  for (const entry of summary.sessionDetails.slice(0, 20)) {
    const entryCosts = Object.entries(entry.cost)
      .map(([currency, amount]) => formatMoney(amount, currency))
      .join(" ");
    lines.push(
      `  ${entry.session.padEnd(14)} ${(entry.agent ?? "unknown").padEnd(8)} ${(entry.model ?? "N/D").padEnd(24)} ` +
        `llamadas ${formatNumber(entry.calls).padStart(5)}  respuestas ${formatNumber(entry.responses).padStart(4)}  ` +
        `in ${formatTokens(entry.input).padStart(8)}  out ${formatTokens(entry.output).padStart(8)}  ` +
        `coste ${(entryCosts || "N/D").padEnd(10)} último ${entry.lastAt?.slice(0, 16).replace("T", " ") ?? "N/D"}`,
    );
  }
  if (summary.sessionDetails.length > 20) {
    lines.push(`  … ${summary.sessionDetails.length - 20} sesiones más`);
  }
  return lines.join("\n");
}

export function formatTools(summary) {
  const lines = ["HERRAMIENTAS", "────────────────────────────────────────────────────────────"];
  if (!summary.byTool.length) {
    lines.push("  Sin datos.");
    return lines.join("\n");
  }
  for (const entry of summary.byTool) {
    lines.push(
      `  ${entry.tool.padEnd(24)} llamadas ${formatNumber(entry.calls).padStart(6)}  ` +
        `errores ${formatNumber(entry.errors).padStart(4)}  ` +
        `tasa ${formatPercent(entry.errorRate).padStart(7)}  ` +
        `media ${formatMs(entry.averageDurationMs).padStart(8)}  p95 ${formatMs(entry.p95DurationMs).padStart(8)}`,
    );
  }
  const daily = new Map();
  for (const cell of summary.byToolDaily ?? []) {
    if (!cell.errors) continue;
    if (!daily.has(cell.day)) daily.set(cell.day, []);
    daily.get(cell.day).push(cell);
  }
  if (daily.size) {
    lines.push("", "EVOLUCIÓN DIARIA DE ERRORES POR HERRAMIENTA (errores/n)");
    for (const day of [...daily.keys()].sort()) {
      lines.push(`  ${day}`);
      for (const cell of daily.get(day)) {
        lines.push(
          `    ${cell.tool.padEnd(24)} ${formatNumber(cell.errors)}/${formatNumber(cell.calls)}` +
            `  ${formatPercent(cell.errorRate)}`,
        );
      }
    }
  }
  return lines.join("\n");
}

export function formatEfficiency(summary) {
  const { efficiency, tools } = summary;
  return [
    "EFICIENCIA",
    "────────────────────────────────────────────────────────────",
    line("Llamadas por sesión", formatNumber(efficiency.callsPerSession, 1)),
    line("Llamadas por día", formatNumber(efficiency.callsPerDay, 1)),
    line("Tasa de error", formatPercent(efficiency.errorRate)),
    line("Duración media", formatMs(tools.averageDurationMs)),
    line("Duración p50", formatMs(tools.p50DurationMs)),
    line("Duración p95", formatMs(tools.p95DurationMs)),
    line("Exploración", formatPercent(efficiency.explorationShare)),
    line("Edición", formatPercent(efficiency.editShare)),
    line("Validación", formatPercent(efficiency.validationShare)),
    line("Delegación", formatPercent(efficiency.delegationShare)),
    line("Agregación + delegación", formatPercent(efficiency.aggregationShare)),
    line("Lecturas con objetivo", formatNumber(efficiency.readsWithTarget)),
    line("Lecturas repetidas", formatNumber(efficiency.repeatedReads)),
    line("Proporción repetida", formatPercent(efficiency.repeatedReadShare)),
    line("Tiempo activo estimado", formatDuration(efficiency.activeTimeMs)),
    line("Solapamiento", formatDuration(efficiency.overlapMs)),
    line("Concurrencia máxima", formatNumber(efficiency.maxConcurrency)),
  ].join("\n");
}

export function formatCost(summary) {
  const { cost } = summary;
  const entries = Object.entries(cost.byCurrency);
  const lines = entries.length
    ? entries.map(([currency, amount]) => `Coste (${currency}): ${formatMoney(amount, currency)}`)
    : ["Coste: N/D (no hay registros con coste y moneda)."];
  const missing = Math.max(0, cost.records - cost.samples - cost.withoutCurrency);
  lines.push(
    cost.records
      ? `Cobertura: ${cost.samples}/${cost.records} respuestas con coste disponible` +
          (cost.zeroSamples ? ` · ${cost.zeroSamples} con coste 0 explícito` : "") +
          (missing ? ` · ${missing} N/D` : "") +
          (cost.withoutCurrency
            ? ` · ${cost.withoutCurrency} con coste sin moneda (no sumadas)`
            : "")
      : "Cobertura: N/D (sin respuestas de modelo)",
  );
  return lines.join("\n");
}

export function formatOutcomes(summary) {
  const { outcomes } = summary;
  return [
    "RESULTADO (AGREGADO Y REDACTADO)",
    "────────────────────────────────────────────────────────────",
    line("Muestra", `n=${formatNumber(outcomes.sessions)} sesiones`),
    line(
      "Finalización",
      `${formatNumber(outcomes.completedSessions)}/${formatNumber(outcomes.sessions)} sesiones (${formatPercent(outcomes.completionRate)})`,
    ),
    line("Reintentos", formatNumber(outcomes.retries)),
    line("Correcciones posteriores", formatNumber(outcomes.corrections)),
    line("Errores de paso", formatNumber(outcomes.errors)),
    line("Ejecuciones fallidas", formatNumber(outcomes.executionFailures)),
    line("Interrupciones", formatNumber(outcomes.interrupted)),
  ].join("\n");
}

export function formatStatus({ config, storage, loaded, summary, project }) {
  const active = config.chats.telemetry !== "off";
  const usage = loaded.records.filter((record) => record.stream === "usage").length;
  const events = loaded.records.filter((record) => record.stream === "events").length;
  const lines = [
    "CRUZNESS · TELEMETRY STATUS",
    "────────────────────────────────────────────",
    line("Estado", active ? "Activada" : "Desactivada"),
    line("Nivel", config.chats.telemetry),
    line("Configurado en", "chats.telemetry"),
    line("Retención", `${config.chats.telemetry_days} días (chats.telemetry_days)`),
    line("Directorio", storage.directory),
    line("Proyecto", project),
    line("Salt local", storage.salt ? "presente" : "ausente"),
    line(
      "Datos",
      `${storage.files.length} ${storage.files.length === 1 ? "archivo" : "archivos"} · ${formatBytes(
        storage.files.reduce((total, file) => total + file.bytes, 0),
      )}`,
    ),
    line("Registros", `usage ${usage} · events ${events}`),
    line("Corruptos", formatNumber(loaded.corrupt)),
    line("Consumo", `${summary.tokens.samples}/${summary.tokens.records} respuestas`),
    line("Coste", costs(summary.cost)),
  ];
  for (const file of storage.legacy)
    lines.push(line(`Legacy ${file.name}`, formatBytes(file.bytes)));
  return lines.join("\n");
}
