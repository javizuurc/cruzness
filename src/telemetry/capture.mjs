import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { observabilityDirectory, appendObservability } from "../observability.mjs";
import { getCategory, getCommandSegments } from "../tool-usage.mjs";

const SALT_FILE = "telemetry-salt";
const PRUNE_MARKER = "telemetry-last-prune";
const MAX_PENDING_CALLS = 1000;
const MAX_SEEN_MODEL_EVENTS = 2000;
export const DEFAULT_STORAGE_BUDGET_BYTES = 1024 * 1024 * 1024;
const MODEL_EVENT_TYPES = new Set([
  "session.step.ended",
  "session.step.failed",
  "session.usage.recorded",
]);
const TELEMETRY_FILE = /^telemetry-(usage|events)-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const SAFE_NAME = /^[A-Za-z0-9_.:-]{1,64}$/;
const MODEL_NAME = /^[^\s/]+\/[^\s]{1,128}$/;
const saltCache = new Map();

function canonicalProject(directory) {
  const resolved = path.resolve(directory).replace(/\\/g, "/");
  // Windows paths are case-insensitive; the same project must keep one identity.
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

async function loadSalt(environment) {
  const directory = observabilityDirectory(environment);
  if (saltCache.has(directory)) return saltCache.get(directory);
  const file = path.join(directory, SALT_FILE);
  let salt;
  try {
    salt = (await readFile(file, "utf8")).trim();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    await mkdir(directory, { recursive: true });
    salt = randomBytes(16).toString("hex");
    try {
      await writeFile(file, `${salt}\n`, { flag: "wx", mode: 0o600 });
    } catch (writeError) {
      // Another process created the salt first: use theirs.
      if (writeError.code !== "EEXIST") throw writeError;
      salt = (await readFile(file, "utf8")).trim();
    }
  }
  if (!/^[0-9a-f]{32}$/.test(salt)) throw new Error("telemetry salt is invalid");
  saltCache.set(directory, salt);
  return salt;
}

function digest(salt, scope, value) {
  return createHash("sha256").update(`${salt}\0${scope}\0${value}`).digest("hex").slice(0, 12);
}

export async function projectIdFor(directory, environment = process.env) {
  const salt = await loadSalt(environment);
  return `p_${digest(salt, "project", canonicalProject(directory))}`;
}

async function sessionIdFor(sessionID, environment) {
  if (typeof sessionID !== "string" || !sessionID) return null;
  const salt = await loadSalt(environment);
  return `s_${digest(salt, "session", sessionID)}`;
}

function safeName(value) {
  return typeof value === "string" && SAFE_NAME.test(value) ? value : undefined;
}

function safeModel(model) {
  if (!model || typeof model.providerID !== "string" || typeof model.id !== "string") return null;
  const name = `${model.providerID}/${model.id}`;
  return MODEL_NAME.test(name) ? name : null;
}

function normalizeStatus(status) {
  if (status === "completed" || status === "success") return "success";
  if (status === "error" || status === "failed") return "error";
  if (status === "cancelled" || status === "canceled" || status === "aborted") return "cancelled";
  return "unknown";
}

function targetId(input, session, salt) {
  const target = [input?.filePath, input?.path].find((value) => typeof value === "string");
  if (typeof target !== "string" || !session) return null;
  // Session-scoped: the same path cannot be correlated across sessions.
  return `t_${digest(salt, `target:${session}`, target.replace(/\\/g, "/"))}`;
}

export function createTelemetryCapture({
  directory,
  level,
  retentionDays = 30,
  environment = process.env,
}) {
  if (!directory || level === "off" || !["basic", "advanced"].includes(level)) return null;

  const pending = new Map();
  const seenInventory = new Map();
  const sessions = new Map();
  const seenModelEvents = new Set();
  const modelEventOrder = [];
  let sequence = 0;
  const project = projectIdFor(directory, environment);

  async function append(stream, record) {
    await appendObservability(
      `telemetry-${stream}-${record.at.slice(0, 10)}.jsonl`,
      record,
      environment,
    );
  }

  return {
    beginToolCall(event) {
      if (!event?.id) return;
      // shortcut: an entry that never settles leaks until the plugin reloads;
      // the cap keeps a broken hook from growing memory without bound.
      if (pending.size >= MAX_PENDING_CALLS) pending.delete(pending.keys().next().value);
      pending.set(event.id, { startedAt: Date.now(), sequence: ++sequence });
    },

    async recordToolUsage(event) {
      if (!event || typeof event.tool !== "string") return;
      const started = pending.get(event.id);
      pending.delete(event.id);
      const session = await sessionIdFor(event.sessionID, environment);
      const namespace = safeName(event.info?.options?.namespace);
      const command =
        event.tool === "shell" && typeof event.input?.command === "string"
          ? event.input.command
          : undefined;
      const base = {
        v: 1,
        type: "tool",
        at: new Date().toISOString(),
        project: await project,
        session,
        agent: safeName(event.agent) ?? "unknown",
        tool: safeName(event.tool) ?? "other",
        category: getCategory(event.tool, namespace, command),
        status: normalizeStatus(event.status),
        durationMs: started ? Date.now() - started.startedAt : null,
      };
      if (command !== undefined) base.segments = getCommandSegments(command);
      if (namespace) base.server = namespace;
      if (event.tool === "skill") {
        const skill = safeName(event.input?.id);
        if (skill) base.skill = skill;
      }
      await append("usage", base);

      if (level === "advanced") {
        const detail = { ...base, sequence: started?.sequence ?? null };
        const target = targetId(event.input, session, await loadSalt(environment));
        if (target) detail.target = target;
        await append("events", detail);
      }
    },

    async recordToolInventory(event) {
      const agent = safeName(event?.agent) ?? "unknown";
      const model = safeModel(event?.model);
      const tools = Object.keys(event?.tools ?? {})
        .map(safeName)
        .filter(Boolean)
        .sort();
      if (typeof event?.sessionID === "string") sessions.set(event.sessionID, { agent, model });
      const signature = `${agent}|${model}|${tools.join(",")}`;
      const session = await sessionIdFor(event?.sessionID, environment);
      if (!session || seenInventory.get(session) === signature) return;
      seenInventory.set(session, signature);

      const record = {
        v: 1,
        type: "session",
        at: new Date().toISOString(),
        project: await project,
        session,
        agent,
        model,
        toolCount: tools.length,
      };
      await append("usage", record);
      if (level === "advanced") await append("events", { ...record, type: "inventory", tools });
    },

    async recordModelUsage(event) {
      if (!event || !MODEL_EVENT_TYPES.has(event.type)) return;
      const data = event.data;
      if (!data || typeof data.sessionID !== "string") return;
      // The event stream is server-wide: keep only this project's work.
      const location = event.location?.directory;
      if (
        typeof location === "string" &&
        canonicalProject(location) !== canonicalProject(directory)
      ) {
        return;
      }
      const known = sessions.get(data.sessionID);
      if (!location && !known) return;

      const tokenFields = {};
      for (const field of ["input", "output", "reasoning"]) {
        const value = data.tokens?.[field];
        if (Number.isFinite(value) && value >= 0) tokenFields[field] = value;
      }
      for (const [field, value] of [
        ["cacheRead", data.tokens?.cache?.read],
        ["cacheWrite", data.tokens?.cache?.write],
      ]) {
        if (Number.isFinite(value) && value >= 0) tokenFields[field] = value;
      }
      const cost = Number.isFinite(data.cost) && data.cost >= 0 ? data.cost : null;
      if (cost === null && !Object.keys(tokenFields).length) return;

      // Bounded memory of delivered events: consecutive and non-consecutive
      // redeliveries are skipped without dropping legitimate later steps.
      const fingerprint = `${event.type}|${data.sessionID}|${data.assistantMessageID ?? ""}|${cost ?? ""}|${tokenFields.input ?? ""}|${tokenFields.output ?? ""}`;
      if (seenModelEvents.has(fingerprint)) return;
      seenModelEvents.add(fingerprint);
      modelEventOrder.push(fingerprint);
      if (modelEventOrder.length > MAX_SEEN_MODEL_EVENTS) {
        seenModelEvents.delete(modelEventOrder.shift());
      }

      const record = {
        v: 1,
        type: "model",
        at: Number.isFinite(event.created)
          ? new Date(event.created).toISOString()
          : new Date().toISOString(),
        project: await project,
        session: await sessionIdFor(data.sessionID, environment),
        agent: known?.agent ?? "unknown",
        model: known?.model ?? null,
        ...tokenFields,
        ...(cost === null ? {} : { cost, currency: "USD" }),
        source: event.type,
        ...(event.type === "session.step.ended" &&
        ["stop", "length", "tool-calls", "content-filter", "error", "unknown"].includes(data.finish)
          ? { finish: data.finish }
          : {}),
        ...(event.type === "session.usage.recorded" &&
        ["title", "compaction", "generate"].includes(data.source)
          ? { origin: data.source }
          : {}),
      };
      await append("usage", record);
    },

    async prune() {
      return pruneTelemetryDaily(environment, retentionDays, new Date(), await project);
    },
  };
}

async function projectsInFile(file) {
  const projects = new Set();
  const text = await readFile(file, "utf8");
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      projects.add(typeof record.project === "string" ? record.project : "?");
    } catch {
      // Corrupt or partial line: never assume it belongs to the caller.
      projects.add("?");
    }
  }
  return projects;
}

export async function pruneTelemetry(
  environment = process.env,
  retentionDays = 30,
  now = new Date(),
  project,
) {
  const directory = observabilityDirectory(environment);
  let entries;
  try {
    entries = await readdir(directory);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const cutoff = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;
  const removed = [];
  for (const name of entries) {
    const match = TELEMETRY_FILE.exec(name);
    if (!match) continue;
    // Keep the whole last day of a file before dropping it.
    const endOfDay = Date.parse(`${match[2]}T23:59:59.999Z`);
    if (!Number.isFinite(endOfDay) || endOfDay >= cutoff) continue;
    const file = path.join(directory, name);
    if (project) {
      // Shared directory: one project's retention must never delete another
      // project's records. Mixed or unattributable files wait for clear.
      const projects = await projectsInFile(file);
      if (projects.size !== 1 || !projects.has(project)) continue;
    }
    try {
      await unlink(file);
      removed.push(name);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return removed;
}

export async function enforceStorageBudget(
  environment = process.env,
  budgetBytes = DEFAULT_STORAGE_BUDGET_BYTES,
  now = new Date(),
) {
  const directory = observabilityDirectory(environment);
  let entries;
  try {
    entries = await readdir(directory);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const files = [];
  let total = 0;
  for (const name of entries) {
    const match = TELEMETRY_FILE.exec(name);
    if (!match) continue;
    const info = await stat(path.join(directory, name));
    total += info.size;
    files.push({ name, size: info.size, day: match[2], stream: match[1] });
  }
  if (total <= budgetBytes) return [];
  // Oldest first; detailed events yield before usage; today's file is in use.
  const today = now.toISOString().slice(0, 10);
  files.sort(
    (a, b) =>
      a.day.localeCompare(b.day) || (a.stream === b.stream ? 0 : a.stream === "events" ? -1 : 1),
  );
  const removed = [];
  for (const file of files) {
    if (total <= budgetBytes) break;
    if (file.day >= today) continue;
    try {
      await unlink(path.join(directory, file.name));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      continue;
    }
    total -= file.size;
    removed.push(file.name);
  }
  return removed;
}

export async function pruneTelemetryDaily(
  environment = process.env,
  retentionDays = 30,
  now = new Date(),
  project,
) {
  const directory = observabilityDirectory(environment);
  // One marker per project: retentions differ and must not block each other.
  const marker = path.join(directory, project ? `${PRUNE_MARKER}-${project}` : PRUNE_MARKER);
  const day = now.toISOString().slice(0, 10);
  try {
    if ((await readFile(marker, "utf8")).trim() === day) return [];
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const removed = await pruneTelemetry(environment, retentionDays, now, project);
  const evicted = await enforceStorageBudget(environment, DEFAULT_STORAGE_BUDGET_BYTES, now);
  await mkdir(directory, { recursive: true });
  await writeFile(marker, `${day}\n`, { mode: 0o600 });
  return [...removed, ...evicted];
}
