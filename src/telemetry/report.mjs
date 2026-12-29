import { readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { observabilityDirectory } from "./storage.mjs";

const TELEMETRY_FILE = /^telemetry-(usage|events)-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const INACTIVITY_GAP_MS = 5 * 60 * 1000;

function dayKey(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date, days) {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

function startOfDay(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function parsePeriod(value = "30d", now = new Date()) {
  if (value === "week") value = "7d";
  const days = /^(\d+)d$/.exec(value);
  if (days) {
    const count = Number(days[1]);
    if (!Number.isInteger(count) || count < 1 || count > 3650) {
      throw new Error(`periodo no válido: ${value}`);
    }
    return {
      from: startOfDay(addDays(now, -(count - 1))),
      to: now,
      label: `últimos ${count} días`,
    };
  }
  if (value === "today") {
    return { from: startOfDay(now), to: now, label: "hoy" };
  }
  if (value === "month") {
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    return { from, to: now, label: "mes actual" };
  }
  const range = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(value);
  if (range) {
    const from = new Date(`${range[1]}T00:00:00.000Z`);
    const to = new Date(`${range[2]}T23:59:59.999Z`);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      throw new Error(`periodo no válido: ${value}`);
    }
    return { from, to, label: `${range[1]} a ${range[2]}` };
  }
  throw new Error(
    `periodo no válido: ${value} (usa 7d, 30d, today, month o YYYY-MM-DD..YYYY-MM-DD)`,
  );
}

export async function loadTelemetry(environment = process.env, { project, from, to } = {}) {
  const directory = observabilityDirectory(environment);
  let names;
  try {
    names = await readdir(directory);
  } catch (error) {
    if (error.code === "ENOENT") return { records: [], files: [], corrupt: 0 };
    throw error;
  }
  const records = [];
  const files = [];
  let corrupt = 0;
  const firstDay = from ? dayKey(from) : null;
  const lastDay = to ? dayKey(to) : null;

  for (const name of names.sort()) {
    const match = TELEMETRY_FILE.exec(name);
    if (!match) continue;
    const day = match[2];
    if (firstDay && day < firstDay) continue;
    if (lastDay && day > lastDay) continue;
    files.push(name);
    const text = await readFile(path.join(directory, name), "utf8");
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        corrupt++;
        continue;
      }
      if (
        !record ||
        record.v !== 1 ||
        typeof record.type !== "string" ||
        typeof record.project !== "string" ||
        typeof record.at !== "string"
      ) {
        corrupt++;
        continue;
      }
      if (project && record.project !== project) continue;
      if (from || to) {
        const at = Date.parse(record.at);
        if (!Number.isFinite(at)) {
          corrupt++;
          continue;
        }
        if ((from && at < from.getTime()) || (to && at > to.getTime())) continue;
      }
      records.push({ ...record, stream: match[1], file: name });
    }
  }
  return { records, files, corrupt };
}

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1);
  return sorted[index];
}

function sumDurations(records) {
  const durations = records
    .map((record) => record.durationMs)
    .filter((value) => Number.isFinite(value) && value >= 0);
  return {
    samples: durations.length,
    total: durations.reduce((total, value) => total + value, 0),
    average: durations.length
      ? durations.reduce((total, value) => total + value, 0) / durations.length
      : null,
    p50: percentile(durations, 0.5),
    p95: percentile(durations, 0.95),
    max: durations.length ? Math.max(...durations) : null,
  };
}

function mergeActiveTime(records) {
  const intervals = [];
  for (const record of records) {
    if (!Number.isFinite(record.durationMs) || record.durationMs < 0) continue;
    const end = Date.parse(record.at);
    if (!Number.isFinite(end)) continue;
    intervals.push([end - record.durationMs, end]);
  }
  if (!intervals.length) return null;
  intervals.sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [start, end] = intervals[0];
  for (const [nextStart, nextEnd] of intervals.slice(1)) {
    if (nextStart - end > INACTIVITY_GAP_MS) {
      total += end - start;
      start = nextStart;
      end = nextEnd;
    } else {
      end = Math.max(end, nextEnd);
    }
  }
  return total + (end - start);
}

function maxConcurrency(records) {
  const points = [];
  for (const record of records) {
    if (!Number.isFinite(record.durationMs) || record.durationMs < 0) continue;
    const end = Date.parse(record.at);
    if (!Number.isFinite(end)) continue;
    points.push([end - record.durationMs, 1], [end, -1]);
  }
  if (!points.length) return null;
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let current = 0;
  let maximum = 0;
  for (const [, delta] of points) {
    current += delta;
    if (current > maximum) maximum = current;
  }
  return maximum;
}

function dayStreak(days) {
  const sorted = [...days].sort();
  if (!sorted.length) return 0;
  let count = 1;
  for (let index = sorted.length - 1; index > 0; index--) {
    const current = Date.parse(`${sorted[index]}T00:00:00.000Z`);
    const previous = Date.parse(`${sorted[index - 1]}T00:00:00.000Z`);
    if (current - previous !== 24 * 60 * 60 * 1000) break;
    count++;
  }
  return count;
}

function emptyAgentModel(agent, model) {
  return {
    agent,
    model,
    calls: 0,
    responses: 0,
    input: 0,
    output: 0,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
    cost: {},
    costSamples: 0,
    cacheWriteSamples: 0,
    tokenSamples: 0,
  };
}

function add(map, key, factory) {
  if (!map.has(key)) map.set(key, factory());
  return map.get(key);
}

function addCount(map, key, amount = 1) {
  map.set(key, (map.get(key) ?? 0) + amount);
}

export function summarize(records, range = {}, options = {}) {
  const extensionServers = options.extensionServers ?? {};
  const usage = records.filter((record) => record.stream === "usage");
  const events = records.filter((record) => record.stream === "events");
  const tools = usage.filter((record) => record.type === "tool");
  const sessionsInfo = usage.filter((record) => record.type === "session");
  const modelRecords = usage.filter((record) => record.type === "model");
  const toolBatches = usage.filter((record) => record.type === "tool.batch");
  const modelBatches = usage.filter((record) => record.type === "model.batch");
  const outcomeBatches = usage.filter((record) => record.type === "outcome.batch");
  const inventories = events.filter((record) => record.type === "inventory");
  const detailedTools = events.filter((record) => record.type === "tool");

  const sessions = new Set();
  const activeDays = new Set();
  const byHour = Array.from({ length: 24 }, () => 0);
  const byWeekday = Array.from({ length: 7 }, () => 0);
  for (const record of usage) {
    if (record.session) sessions.add(record.session);
    for (const entry of record.entries ?? []) {
      if (entry.session) sessions.add(entry.session);
    }
    if (typeof record.at === "string") {
      activeDays.add(record.at.slice(0, 10));
      const date = new Date(record.at);
      if (!Number.isNaN(date.getTime())) {
        byHour[date.getUTCHours()]++;
        byWeekday[date.getUTCDay()]++;
      }
    }
  }

  const sessionModel = new Map();
  const sessionAgent = new Map();
  for (const record of [...sessionsInfo, ...inventories].sort((a, b) => a.at.localeCompare(b.at))) {
    if (!record.session) continue;
    if (record.model) sessionModel.set(record.session, record.model);
    if (record.agent) sessionAgent.set(record.session, record.agent);
  }

  const byTool = new Map();
  const byToolDay = new Map();
  function addToolDay(tool, at, calls, errors) {
    if (typeof at !== "string" || at.length < 10) return;
    const day = at.slice(0, 10);
    const cell = add(byToolDay, `${day}\0${tool}`, () => ({ day, tool, calls: 0, errors: 0 }));
    cell.calls += calls;
    cell.errors += errors;
  }
  const byCategory = new Map();
  const byAgent = new Map();
  const byModel = new Map();
  const bySkill = new Map();
  const byServer = new Map();
  const byExtension = new Map();
  const agentModel = new Map();
  let successes = 0;
  let failures = 0;
  let cancellations = 0;
  let unknownStatus = 0;
  let batchCalls = 0;

  for (const record of tools) {
    const tool = record.tool ?? "other";
    const entry = add(byTool, tool, () => ({ calls: 0, errors: 0, durations: [] }));
    entry.calls++;
    const isError = record.status === "error";
    addToolDay(tool, record.at, 1, isError ? 1 : 0);
    if (isError) {
      failures++;
      entry.errors++;
    } else if (record.status === "success") {
      successes++;
    } else if (record.status === "cancelled") {
      cancellations++;
    } else {
      unknownStatus++;
    }
    if (Number.isFinite(record.durationMs) && record.durationMs >= 0) {
      entry.durations.push(record.durationMs);
    }
    addCount(byCategory, record.category ?? "other");
    addCount(byAgent, record.agent ?? "unknown");
    if (record.server) addCount(byServer, record.server);
    if (record.server && extensionServers[record.server]) {
      addCount(byExtension, extensionServers[record.server]);
    }
    if (record.skill) addCount(bySkill, record.skill);

    const model = record.model ?? sessionModel.get(record.session) ?? null;
    if (model) addCount(byModel, model);
    const key = `${record.agent ?? "unknown"}\0${model ?? ""}`;
    const pair = add(agentModel, key, () => emptyAgentModel(record.agent ?? "unknown", model));
    pair.calls++;
  }

  for (const record of toolBatches) {
    for (const entry of record.entries ?? []) {
      const count = Number.isInteger(entry.calls) && entry.calls > 0 ? entry.calls : 0;
      if (!count) continue;
      batchCalls += count;
      const tool = entry.tool ?? "other";
      const stat = add(byTool, tool, () => ({ calls: 0, errors: 0, durations: [] }));
      stat.calls += count;
      const errors = Number.isFinite(entry.errors) ? entry.errors : 0;
      stat.errors += errors;
      addToolDay(tool, record.window?.to ?? record.window?.from, count, errors);
      failures += errors;
      successes += Number.isFinite(entry.successes) ? entry.successes : 0;
      cancellations += Number.isFinite(entry.cancelled) ? entry.cancelled : 0;
      unknownStatus += Number.isFinite(entry.unknown) ? entry.unknown : 0;
      if (Number.isFinite(entry.durationMs)) {
        stat.batchDurationMs = (stat.batchDurationMs ?? 0) + entry.durationMs;
      }
      if (Number.isFinite(entry.durationSamples)) {
        stat.batchDurationSamples = (stat.batchDurationSamples ?? 0) + entry.durationSamples;
      }
      addCount(byCategory, entry.category ?? "other", count);
      addCount(byAgent, entry.agent ?? "unknown", count);
      if (entry.server) addCount(byServer, entry.server, count);
      if (entry.server && extensionServers[entry.server]) {
        addCount(byExtension, extensionServers[entry.server], count);
      }
      if (entry.skill) addCount(bySkill, entry.skill, count);
      const model = sessionModel.get(entry.session) ?? null;
      if (model) addCount(byModel, model, count);
      const key = `${entry.agent ?? "unknown"}\0${model ?? ""}`;
      const pair = add(agentModel, key, () => emptyAgentModel(entry.agent ?? "unknown", model));
      pair.calls += count;
    }
  }

  const tokens = {
    input: 0,
    output: 0,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
    samples: 0,
    cacheWriteSamples: 0,
  };
  const cost = { byCurrency: {}, samples: 0, zeroSamples: 0, withoutCurrency: 0 };
  for (const record of modelRecords) {
    if (record.model) addCount(byModel, record.model);
    const key = `${record.agent ?? "unknown"}\0${record.model ?? ""}`;
    const pair = add(agentModel, key, () =>
      emptyAgentModel(record.agent ?? "unknown", record.model ?? null),
    );
    pair.responses++;
    let hasTokens = false;
    for (const field of ["input", "output", "reasoning", "cacheRead", "cacheWrite"]) {
      if (!Number.isFinite(record[field]) || record[field] < 0) continue;
      tokens[field] += record[field];
      pair[field] += record[field];
      hasTokens = true;
      if (field === "cacheWrite") {
        tokens.cacheWriteSamples++;
        pair.cacheWriteSamples++;
      }
    }
    if (hasTokens) tokens.samples++;
    if (hasTokens) pair.tokenSamples++;
    if (Number.isFinite(record.cost) && record.cost >= 0) {
      if (typeof record.currency === "string" && /^[A-Z]{3}$/.test(record.currency)) {
        cost.byCurrency[record.currency] = (cost.byCurrency[record.currency] ?? 0) + record.cost;
        pair.cost[record.currency] = (pair.cost[record.currency] ?? 0) + record.cost;
        pair.costSamples++;
        cost.samples++;
        if (record.cost === 0) cost.zeroSamples++;
      } else {
        cost.withoutCurrency++;
      }
    }
  }

  let batchResponses = 0;
  let unknownCacheCoverage = false;
  for (const record of modelBatches) {
    for (const entry of record.entries ?? []) {
      const responses =
        Number.isInteger(entry.responses) && entry.responses > 0 ? entry.responses : 0;
      if (!responses) continue;
      batchResponses += responses;
      const agent =
        entry.agent && entry.agent !== "unknown"
          ? entry.agent
          : (sessionAgent.get(entry.session) ?? "unknown");
      const model = entry.model ?? sessionModel.get(entry.session) ?? null;
      if (model) addCount(byModel, model, responses);
      const key = `${agent}\0${model ?? ""}`;
      const pair = add(agentModel, key, () => emptyAgentModel(agent, model));
      pair.responses += responses;
      let hasTokens = false;
      for (const field of ["input", "output", "reasoning", "cacheRead", "cacheWrite"]) {
        if (!Number.isFinite(entry[field]) || entry[field] < 0) continue;
        tokens[field] += entry[field];
        pair[field] += entry[field];
        hasTokens = true;
      }
      if (hasTokens) tokens.samples += responses;
      if (entry.cacheWriteSamples === undefined && Number.isFinite(entry.cacheWrite)) {
        unknownCacheCoverage = true;
      } else if (Number.isInteger(entry.cacheWriteSamples) && entry.cacheWriteSamples > 0) {
        tokens.cacheWriteSamples += entry.cacheWriteSamples;
        pair.cacheWriteSamples += entry.cacheWriteSamples;
      }
      if (hasTokens) {
        pair.tokenSamples +=
          Number.isInteger(entry.tokenSamples) && entry.tokenSamples > 0
            ? entry.tokenSamples
            : responses;
      }
      if (
        Number.isFinite(entry.cost) &&
        entry.cost >= 0 &&
        typeof entry.currency === "string" &&
        /^[A-Z]{3}$/.test(entry.currency)
      ) {
        cost.byCurrency[entry.currency] = (cost.byCurrency[entry.currency] ?? 0) + entry.cost;
        pair.cost[entry.currency] = (pair.cost[entry.currency] ?? 0) + entry.cost;
        const samples =
          Number.isInteger(entry.costSamples) && entry.costSamples > 0
            ? entry.costSamples
            : responses;
        pair.costSamples += samples;
        cost.samples += samples;
        if (Number.isInteger(entry.costZeroSamples) && entry.costZeroSamples > 0) {
          cost.zeroSamples += entry.costZeroSamples;
        }
      }
    }
  }

  const compactions =
    modelRecords.filter((record) => record.origin === "compaction").length +
    modelBatches.reduce(
      (total, record) =>
        total +
        (record.entries ?? [])
          .filter((entry) => entry.origin === "compaction")
          .reduce(
            (subtotal, entry) =>
              subtotal + (Number.isInteger(entry.responses) ? entry.responses : 0),
            0,
          ),
      0,
    );

  const sessionDetails = new Map();
  function detail(key) {
    if (!sessionDetails.has(key)) {
      sessionDetails.set(key, {
        session: key,
        agent: null,
        model: null,
        calls: 0,
        responses: 0,
        input: 0,
        output: 0,
        cacheRead: 0,
        cost: {},
        firstAt: null,
        lastAt: null,
      });
    }
    return sessionDetails.get(key);
  }
  function touch(entry, at) {
    if (typeof at !== "string") return;
    if (!entry.firstAt || at < entry.firstAt) entry.firstAt = at;
    if (!entry.lastAt || at > entry.lastAt) entry.lastAt = at;
  }
  for (const record of usage) {
    const entry = detail(record.session ?? "unknown");
    if (record.agent) entry.agent = record.agent;
    if (record.model) entry.model = record.model;
    touch(entry, record.at);
    if (record.type === "tool") entry.calls++;
    if (record.type === "model") {
      entry.responses++;
      for (const field of ["input", "output", "cacheRead"]) {
        if (Number.isFinite(record[field]) && record[field] >= 0) entry[field] += record[field];
      }
      if (
        Number.isFinite(record.cost) &&
        record.cost >= 0 &&
        typeof record.currency === "string" &&
        /^[A-Z]{3}$/.test(record.currency)
      ) {
        entry.cost[record.currency] = (entry.cost[record.currency] ?? 0) + record.cost;
      }
    }
  }
  for (const record of toolBatches) {
    for (const entry of record.entries ?? []) {
      const item = detail(entry.session ?? "unknown");
      if (entry.agent) item.agent = entry.agent;
      item.calls += Number.isInteger(entry.calls) ? entry.calls : 0;
      touch(item, record.window?.from);
      touch(item, record.window?.to);
    }
  }
  for (const record of modelBatches) {
    for (const entry of record.entries ?? []) {
      const item = detail(entry.session ?? "unknown");
      if (entry.agent) item.agent = entry.agent;
      if (entry.model) item.model = entry.model;
      item.responses += Number.isInteger(entry.responses) ? entry.responses : 0;
      for (const field of ["input", "output", "cacheRead"]) {
        if (Number.isFinite(entry[field]) && entry[field] >= 0) item[field] += entry[field];
      }
      if (
        Number.isFinite(entry.cost) &&
        entry.cost >= 0 &&
        typeof entry.currency === "string" &&
        /^[A-Z]{3}$/.test(entry.currency)
      ) {
        item.cost[entry.currency] = (item.cost[entry.currency] ?? 0) + entry.cost;
      }
      touch(item, record.at);
    }
  }
  const sessionDetailsList = [...sessionDetails.values()]
    .map((entry) => ({
      ...entry,
      agent: entry.agent ?? sessionAgent.get(entry.session) ?? "unknown",
      model: entry.model ?? sessionModel.get(entry.session) ?? null,
    }))
    .sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? ""));

  const durations = sumDurations(tools);
  const activeTimeMs = mergeActiveTime([
    ...tools,
    ...toolBatches
      .map((record) => {
        const from = Date.parse(record.window?.from);
        const to = Date.parse(record.window?.to);
        return Number.isFinite(from) && Number.isFinite(to) && to >= from
          ? { at: new Date(to).toISOString(), durationMs: to - from }
          : null;
      })
      .filter(Boolean),
  ]);
  const calls = tools.length + batchCalls;
  const categorized = [...byCategory.values()].reduce((total, value) => total + value, 0);

  const reads = detailedTools.filter((record) => record.tool === "read");
  const readsWithTarget = reads.filter((record) => typeof record.target === "string");
  const targetCounts = new Map();
  for (const record of readsWithTarget) {
    const key = `${record.session ?? ""}\0${record.target}`;
    targetCounts.set(key, (targetCounts.get(key) ?? 0) + 1);
  }
  const repeatedReads = [...targetCounts.values()].reduce((total, count) => total + count - 1, 0);

  const categoryCalls = (name) => byCategory.get(name) ?? 0;
  const share = (value) => (calls ? value / calls : null);
  const validation = categoryCalls("test") + categoryCalls("lint") + categoryCalls("build");

  const declaredTools = new Set();
  for (const record of inventories) {
    for (const tool of record.tools ?? []) declaredTools.add(tool);
  }
  const unusedTools = [...declaredTools].filter((tool) => !byTool.has(tool)).sort();

  const outcomeCounters = [
    "completed",
    "retries",
    "corrections",
    "errors",
    "executionFailures",
    "interrupted",
  ];
  const outcomeBySession = new Map();
  for (const record of outcomeBatches) {
    for (const entry of record.entries ?? []) {
      if (!entry?.session) continue;
      const stat = add(outcomeBySession, entry.session, () =>
        Object.fromEntries(outcomeCounters.map((field) => [field, 0])),
      );
      for (const field of outcomeCounters) {
        if (Number.isFinite(entry[field]) && entry[field] > 0) stat[field] += entry[field];
      }
    }
  }
  const outcomeList = [...outcomeBySession.values()];
  const outcomeTotal = (field) => outcomeList.reduce((total, entry) => total + entry[field], 0);
  const outcomes = {
    sessions: outcomeList.length,
    completedSessions: outcomeList.filter((entry) => entry.completed > 0).length,
    retries: outcomeTotal("retries"),
    corrections: outcomeTotal("corrections"),
    errors: outcomeTotal("errors"),
    executionFailures: outcomeTotal("executionFailures"),
    interrupted: outcomeTotal("interrupted"),
  };
  outcomes.completionRate = outcomes.sessions
    ? outcomes.completedSessions / outcomes.sessions
    : null;

  return {
    range,
    records: records.length,
    sessions: sessions.size,
    activeDays: activeDays.size,
    streak: dayStreak(activeDays),
    activity: { byHour, byWeekday },
    compactions,
    tools: {
      calls,
      successes,
      failures,
      cancellations,
      unknownStatus,
      unique: byTool.size,
      durationMs: durations.total,
      durationSamples: durations.samples,
      averageDurationMs: durations.average,
      p50DurationMs: durations.p50,
      p95DurationMs: durations.p95,
      maxDurationMs: durations.max,
    },
    byTool: [...byTool.entries()]
      .map(([tool, value]) => ({
        tool,
        calls: value.calls,
        errors: value.errors,
        errorRate: value.calls ? value.errors / value.calls : null,
        averageDurationMs: (() => {
          const total =
            value.durations.reduce((sum, duration) => sum + duration, 0) +
            (value.batchDurationMs ?? 0);
          const samples = value.durations.length + (value.batchDurationSamples ?? 0);
          return samples ? total / samples : null;
        })(),
        p95DurationMs: percentile(value.durations, 0.95),
      }))
      .sort((a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool)),
    byToolDaily: [...byToolDay.values()]
      .map((cell) => ({
        ...cell,
        errorRate: cell.calls ? cell.errors / cell.calls : null,
      }))
      .sort(
        (a, b) => a.day.localeCompare(b.day) || b.calls - a.calls || a.tool.localeCompare(b.tool),
      ),
    byCategory: Object.fromEntries([...byCategory.entries()].sort((a, b) => b[1] - a[1])),
    byAgent: Object.fromEntries([...byAgent.entries()].sort()),
    byModel: Object.fromEntries([...byModel.entries()].sort()),
    bySkill: Object.fromEntries([...bySkill.entries()].sort()),
    byServer: Object.fromEntries([...byServer.entries()].sort()),
    extensions: Object.fromEntries([...byExtension.entries()].sort()),
    inventory: {
      snapshots: inventories.length,
      declared: declaredTools.size,
      unusedTools,
    },
    sessionDetails: sessionDetailsList,
    agentModels: [...agentModel.values()].sort(
      (a, b) => b.calls + b.responses - (a.calls + a.responses) || a.agent.localeCompare(b.agent),
    ),
    tokens: {
      ...tokens,
      cacheWriteCoverageUnknown: unknownCacheCoverage,
      records: modelRecords.length + batchResponses,
      cacheReadRatio: tokens.input > 0 ? tokens.cacheRead / tokens.input : null,
    },
    cost: { ...cost, records: modelRecords.length + batchResponses },
    outcomes,
    efficiency: {
      callsPerSession: sessions.size ? calls / sessions.size : null,
      callsPerDay: activeDays.size ? calls / activeDays.size : null,
      errorRate: calls ? failures / calls : null,
      explorationShare: share(categoryCalls("file-explore")),
      editShare: share(categoryCalls("file-edit")),
      validationShare: share(validation),
      delegationShare: share(categoryCalls("delegation")),
      aggregationShare: share(categoryCalls("aggregate") + categoryCalls("delegation")),
      categorizedShare: calls ? categorized / calls : null,
      repeatedReads,
      readsWithTarget: readsWithTarget.length,
      repeatedReadShare: readsWithTarget.length ? repeatedReads / readsWithTarget.length : null,
      activeTimeMs,
      overlapMs: activeTimeMs === null ? null : Math.max(0, durations.total - activeTimeMs),
      maxConcurrency: maxConcurrency(tools),
    },
  };
}

function singleCurrency(summary) {
  const entries = Object.entries(summary.cost.byCurrency);
  return entries.length === 1 ? entries[0] : null;
}

export function diffSummaries(current, previous) {
  const ratio = (value, base) =>
    Number.isFinite(value) && Number.isFinite(base) && base !== 0 ? (value - base) / base : null;
  const currentCost = singleCurrency(current);
  const previousCost = singleCurrency(previous);
  const comparableCost =
    currentCost && previousCost && currentCost[0] === previousCost[0]
      ? { currency: currentCost[0], current: currentCost[1], previous: previousCost[1] }
      : null;
  const rows = [
    { label: "Sesiones", current: current.sessions, previous: previous.sessions, format: "count" },
    {
      label: "Llamadas",
      current: current.tools.calls,
      previous: previous.tools.calls,
      format: "count",
    },
    {
      label: "Llamadas por sesión",
      current: current.efficiency.callsPerSession,
      previous: previous.efficiency.callsPerSession,
      format: "decimal",
    },
    {
      label: "Tasa de error",
      current: current.efficiency.errorRate,
      previous: previous.efficiency.errorRate,
      format: "percent",
    },
    {
      label: "Duración p95",
      current: current.tools.p95DurationMs,
      previous: previous.tools.p95DurationMs,
      format: "ms",
    },
    {
      label: "Tokens de entrada",
      current: current.tokens.samples ? current.tokens.input : null,
      previous: previous.tokens.samples ? previous.tokens.input : null,
      format: "tokens",
    },
    {
      label: "Lecturas repetidas",
      current: current.efficiency.repeatedReadShare,
      previous: previous.efficiency.repeatedReadShare,
      format: "percent",
    },
  ];
  if (comparableCost) {
    rows.push({
      label: `Coste (${comparableCost.currency})`,
      current: comparableCost.current,
      previous: comparableCost.previous,
      format: "money",
    });
  }
  return rows.map((row) => ({ ...row, change: ratio(row.current, row.previous) }));
}

function csvCell(value) {
  if (value === null || value === undefined) return "";
  let text = String(value);
  // Prevent spreadsheet formula interpretation of exported strings.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

const CSV_COLUMNS = [
  "type",
  "at",
  "project",
  "session",
  "agent",
  "model",
  "tool",
  "category",
  "status",
  "durationMs",
  "segments",
  "sequence",
  "target",
  "skill",
  "server",
  "input",
  "output",
  "reasoning",
  "cacheRead",
  "cacheWrite",
  "cost",
  "currency",
  "toolCount",
];

export function exportRecords(records, format = "json") {
  const clean = records.map((record) => {
    const copy = { ...record };
    delete copy.stream;
    delete copy.file;
    return copy;
  });
  if (format === "json") return `${JSON.stringify(clean, null, 2)}\n`;
  if (format !== "csv") throw new Error(`formato no válido: ${format} (usa json o csv)`);
  const lines = [CSV_COLUMNS.join(",")];
  for (const record of clean) {
    lines.push(CSV_COLUMNS.map((column) => csvCell(record[column])).join(","));
  }
  return `${lines.join("\n")}\n`;
}

export async function clearTelemetry(
  environment = process.env,
  { project, before, allProjects = false, dryRun = false } = {},
) {
  if (!allProjects && !project) throw new Error("clear requiere un proyecto o --all-projects");
  const directory = observabilityDirectory(environment);
  let names;
  try {
    names = await readdir(directory);
  } catch (error) {
    if (error.code === "ENOENT") return { filesChanged: 0, filesDeleted: 0, recordsRemoved: 0 };
    throw error;
  }
  const beforeTime = before ? before.getTime() : null;
  const result = { filesChanged: 0, filesDeleted: 0, recordsRemoved: 0 };

  for (const name of names.sort()) {
    if (!TELEMETRY_FILE.test(name)) continue;
    const file = path.join(directory, name);
    if (allProjects && !beforeTime) {
      const text = await readFile(file, "utf8");
      result.recordsRemoved += text.split("\n").filter((line) => line.trim()).length;
      result.filesDeleted++;
      if (!dryRun) await unlink(file);
      continue;
    }

    const text = await readFile(file, "utf8");
    const kept = [];
    let removed = 0;
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        // Unattributable: keep it rather than destroy data we cannot classify.
        kept.push(line);
        continue;
      }
      const matchesProject = allProjects || record.project === project;
      const matchesDate = !beforeTime || Date.parse(record.at) < beforeTime;
      if (matchesProject && matchesDate) removed++;
      else kept.push(line);
    }
    if (!removed) continue;
    result.recordsRemoved += removed;
    result.filesChanged++;
    if (dryRun) continue;
    if (!kept.length) {
      await unlink(file);
      result.filesDeleted++;
    } else {
      const temporary = `${file}.tmp-${process.pid}`;
      await writeFile(temporary, `${kept.join("\n")}\n`, { mode: 0o600 });
      await rename(temporary, file);
    }
  }
  return result;
}

export async function storageStatus(environment = process.env) {
  const directory = observabilityDirectory(environment);
  let names;
  try {
    names = await readdir(directory);
  } catch (error) {
    if (error.code === "ENOENT") return { directory, files: [], legacy: [], salt: false };
    throw error;
  }
  const files = [];
  const legacy = [];
  for (const name of names.sort()) {
    const info = await stat(path.join(directory, name));
    if (TELEMETRY_FILE.test(name)) files.push({ name, bytes: info.size });
    else if (name === "tool-usage.jsonl" || name === "tool-inventory.jsonl") {
      legacy.push({ name, bytes: info.size });
    }
  }
  return {
    directory,
    files,
    legacy,
    salt: names.includes("telemetry-salt"),
  };
}
