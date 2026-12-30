import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const runGit = promisify(execFile);

// Pinned for reproducible installs; bump only after checking the upstream changelog and tests.
export const codebaseMemoryVersion = "0.13.0";

export const graphQueries = [
  "codebase-memory_list_projects",
  "codebase-memory_index_status",
  "codebase-memory_check_index_coverage",
  "codebase-memory_get_graph_schema",
  "codebase-memory_get_architecture",
  "codebase-memory_search_graph",
  "codebase-memory_search_code",
  "codebase-memory_get_file_outline",
  "codebase-memory_get_code_snippet",
  "codebase-memory_trace_path",
  "codebase-memory_detect_changes",
  "codebase-memory_query_graph",
  "codebase-memory_compare_graphs",
];

export const graphMutations = [
  "codebase-memory_index_repository",
  "codebase-memory_delete_project",
  "codebase-memory_ingest_traces",
  "codebase-memory_manage_adr",
];

const cbmTool = (action) => action.startsWith("codebase-memory_");
const isCallError = (event) => event.status === "error" || Boolean(event.error);
const connectionPattern = /reconnect|timed out|timeout|unavailable|ECONN|not connected/i;
const isConnectionError = (event) => connectionPattern.test(String(event.error ?? ""));

function normalized(root, platform) {
  const resolved = path.resolve(root);
  return platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isBroadRoot(root, home, platform) {
  const key = normalized(root, platform);
  return (
    key === normalized(path.parse(root).root, platform) ||
    key === normalized(home, platform) ||
    key === normalized(path.dirname(path.resolve(home)), platform)
  );
}

async function isProjectMarker(candidate) {
  return stat(candidate)
    .then(() => true)
    .catch(() => false);
}

async function hasMultipleCheckouts(directory, limit = 2) {
  let found = 0;
  const entries = await stat(directory)
    .then((info) => (info.isDirectory() ? readdir(directory) : []))
    .catch(() => []);
  for (const entry of entries) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    if (await isProjectMarker(path.join(directory, entry, ".git"))) {
      found++;
      if (found >= limit) return true;
    }
  }
  return false;
}

// Resolve the nearest git checkout root; never fall back to /, $HOME or a
// directory containing many repositories. Subdirectories of monorepos and
// linked worktrees both resolve to their own git toplevel.
export async function resolveProjectRoot(
  directory,
  { home = os.homedir(), platform = process.platform, git = runGit } = {},
) {
  if (typeof directory !== "string" || directory.trim() === "") return null;
  let current;
  try {
    current = await realpath(path.resolve(directory));
  } catch {
    return null;
  }
  let toplevel;
  try {
    const { stdout } = await git("git", ["rev-parse", "--show-toplevel"], {
      cwd: current,
      timeout: 5000,
      windowsHide: true,
    });
    toplevel = path.resolve(stdout.trim());
  } catch {
    toplevel = null;
  }
  if (
    toplevel &&
    !isBroadRoot(toplevel, home, platform) &&
    (normalized(current, platform) === normalized(toplevel, platform) ||
      normalized(current, platform).startsWith(normalized(toplevel, platform) + path.sep))
  ) {
    return toplevel;
  }

  for (let dir = current; ; dir = path.dirname(dir)) {
    if (isBroadRoot(dir, home, platform) || (await hasMultipleCheckouts(dir))) return null;
    for (const marker of [".git", "package.json"]) {
      if (await isProjectMarker(path.join(dir, marker))) return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
  }
}

// Distinct deterministic CBM project name per checkout root, including worktrees.
export function codebaseMemoryProjectName(root, platform = process.platform) {
  const slug =
    path
      .basename(root)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "project";
  const hash = createHash("sha256").update(normalized(root, platform)).digest("hex").slice(0, 8);
  return `${slug}-${hash}`;
}

function parseContent(result) {
  if (typeof result === "string") return result;
  const content = result?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => typeof part?.text === "string")
      .map((part) => part.text)
      .join("\n");
  }
  if (result?.output !== undefined) return JSON.stringify(result.output);
  if (result === undefined || result === null) return "";
  if (typeof result === "object") return JSON.stringify(result);
  return String(result);
}

function parseJson(result) {
  const text = parseContent(result);
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function coverageGaps(result) {
  const data = parseJson(result);
  const text = parseContent(result);
  if (data && typeof data === "object") {
    if (Array.isArray(data.gaps)) return data.gaps.length;
    if (Array.isArray(data.missing)) return data.missing.length;
    const counts = [data.unresolved_calls, data.missing, data.gaps, data.coverage_gaps].filter(
      (value) => typeof value === "number" && value > 0,
    );
    if (counts.length) return Math.max(...counts);
    if (data.clean === true) return 0;
    if (data.clean === false) return 1;
  }
  return /unresolved_calls\s*[:=]\s*[1-9]|missing\s*[:=]\s*[1-9]|gaps?\s*[:=]\s*[1-9]/i.test(text)
    ? 1
    : 0;
}

export function indexState(result) {
  const data = parseJson(result);
  const state = data?.state ?? data?.status;
  if (typeof state === "string") return state.toLowerCase();
  const text = parseContent(result);
  const match = /\b(queued|running|cancelling|succeeded|failed|cancelled|idle)\b/i.exec(text);
  return match ? match[1].toLowerCase() : null;
}

export function lifecyclePrompt(root, name, degraded = false) {
  if (degraded) {
    return (
      "Codebase Memory is unavailable or indexing failed for this session. " +
      "Use grep, glob and read for exploration; do not retry indexing in this session."
    );
  }
  return [
    `Codebase Memory is ready for this session: project root ${root}, project name ${name}.`,
    "CruzNess already created or verified the index for this checkout; do not call list_projects, index_status, index_repository or check_index_coverage.",
    "Use get_architecture, search_graph, get_file_outline, get_code_snippet, trace_path, detect_changes or query_graph for structural questions, then verify by reading the source when the graph is incomplete or calls are unresolved.",
    "On connection failure, stop using Codebase Memory for this session and continue with grep, glob and read.",
  ].join("\n");
}

// Orchestrates the CBM lifecycle from plugin hooks: invokes MCP tools through
// the host tool catalog, validates responses, serializes indexing per checkout,
// and keeps aggregated counters without paths or code.
export function registerCodebaseMemoryLifecycle(context, { directory } = {}) {
  const sessions = new Map();
  const checkouts = new Map();
  const failedSessions = new Set();
  const stats = {
    tools: {},
    indexStarted: 0,
    indexSucceeded: 0,
    indexFailed: 0,
    indexReused: 0,
    connectionErrors: 0,
    coverageChecks: 0,
    coverageGaps: 0,
    fallbacks: 0,
  };

  const sessionId = (event) =>
    typeof event?.sessionID === "string" && event.sessionID ? event.sessionID : "__default__";

  function recordFailure(id, event) {
    let fresh = false;
    if (!failedSessions.has(id)) {
      failedSessions.add(id);
      stats.fallbacks++;
      fresh = true;
    }
    const state = sessions.get(id);
    if (state) {
      state.failed = true;
      state.injected = false;
    }
    if (isConnectionError(event)) stats.connectionErrors++;
    if (event?.tool === "codebase-memory_index_repository") stats.indexFailed++;
    return fresh;
  }

  async function directoryFor(event) {
    const id = sessionId(event);
    if (event?.session?.directory) return event.session.directory;
    if (context.session?.get) {
      try {
        const session = await context.session.get({ sessionID: id });
        const found = session?.location?.directory;
        if (typeof found === "string" && found) return found;
      } catch {
        // fall through to the plugin directory or cached session directory
      }
    }
    return sessions.get(id)?.cwd ?? directory;
  }

  async function stateFor(event) {
    const id = sessionId(event);
    const cwd = await directoryFor(event);
    let state = sessions.get(id);
    if (state && (!cwd || state.cwd === cwd)) return state;
    const root = cwd ? await resolveProjectRoot(cwd) : null;
    state = {
      cwd,
      root,
      name: root ? codebaseMemoryProjectName(root) : null,
      injected: false,
      failed: failedSessions.has(id),
    };
    sessions.set(id, state);
    return state;
  }

  async function invoke(tool, input) {
    const list = await context.tool.list?.();
    const found = list?.find((entry) => entry.id === tool || entry.name === tool);
    if (!found?.execute) throw new Error(`tool unavailable: ${tool}`);
    return parseContent(
      await found.execute(input, {
        sessionID: "__cruzness_cbm__",
        agent: "cruzness",
        messageID: "__cruzness_cbm__",
        id: "__cruzness_cbm__",
        progress: () => {},
      }),
    );
  }

  async function ensureIndex(state) {
    if (!state.root || state.failed) return;
    const key = normalized(state.root, process.platform);
    let checkout = checkouts.get(key);
    if (!checkout) {
      checkout = { ready: false, project: state.name, promise: null };
      checkouts.set(key, checkout);
    }
    if (checkout.promise) return checkout.promise;
    if (checkout.ready) {
      stats.indexReused++;
      return;
    }
    checkout.promise = (async () => {
      try {
        const projects = parseJson(
          await invoke("codebase-memory_list_projects", { format: "json" }),
        );
        const list = Array.isArray(projects?.projects) ? projects.projects : [];
        const match = list.find(
          (entry) =>
            typeof entry?.root_path === "string" &&
            normalized(entry.root_path, process.platform) === key,
        );
        if (match) {
          const status = parseJson(
            await invoke("codebase-memory_index_status", { project: match.name, format: "json" }),
          );
          const statusText = JSON.stringify(status ?? {});
          if (!/stale|missing|unindexed|out.of.date|error|failed/i.test(statusText)) {
            checkout.ready = true;
            checkout.project = match.name;
            stats.indexReused++;
            return;
          }
        }
        stats.indexStarted++;
        let phase = null;
        let lastResponse = null;
        for (let attempt = 0; attempt < 30; attempt++) {
          const response = parseJson(
            await invoke("codebase-memory_index_repository", {
              repo_path: state.root,
              name: state.name,
              index_worktree: true,
              async: true,
              mode: "full",
            }),
          );
          lastResponse = response;
          phase = indexState(response);
          if (phase === "succeeded" || phase === "idle") {
            checkout.ready = true;
            checkout.project = state.name;
            stats.indexSucceeded++;
            return;
          }
          if (phase === "failed" || phase === "cancelled") break;
          const progress = parseJson(
            await invoke("codebase-memory_index_repository", {
              repo_path: state.root,
              name: state.name,
              status: true,
            }),
          );
          phase = indexState(progress);
          if (phase === "succeeded" || phase === "idle") {
            checkout.ready = true;
            checkout.project = state.name;
            stats.indexSucceeded++;
            return;
          }
          if (phase === "failed" || phase === "cancelled") break;
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
        checkout.ready = false;
        stats.indexFailed++;
        if (connectionPattern.test(parseContent(lastResponse))) stats.connectionErrors++;
        stats.fallbacks++;
        for (const [id, session] of sessions) {
          if (session.root === state.root) {
            session.failed = true;
            session.injected = false;
            failedSessions.add(id);
          }
        }
      } catch {
        checkout.ready = false;
        stats.indexFailed++;
        stats.fallbacks++;
        for (const [id, session] of sessions) {
          if (session.root === state.root) {
            session.failed = true;
            session.injected = false;
            failedSessions.add(id);
          }
        }
      } finally {
        checkout.promise = null;
      }
    })();
    return checkout.promise;
  }

  async function onContext(event) {
    const state = await stateFor(event);
    if (!state.root) return;
    if (state.failed) {
      if (!state.injected) {
        state.injected = true;
        event.system.push({
          type: "text",
          text: lifecyclePrompt(state.root, state.name, true),
        });
      }
      return;
    }
    await ensureIndex(state);
    if (state.failed) {
      state.injected = false;
      return;
    }
    if (state.injected) return;
    state.injected = true;
    event.system.push({
      type: "text",
      text: lifecyclePrompt(state.root, state.name, state.failed),
    });
  }

  const hooks = {
    context: onContext,
    "execute.before": (event) => {
      if (!cbmTool(event?.tool)) return;
      stats.tools[event.tool] = (stats.tools[event.tool] ?? 0) + 1;
    },
    "execute.after": (event) => {
      if (!cbmTool(event?.tool)) return;
      const id = sessionId(event);
      if (isCallError(event)) {
        recordFailure(id, event);
        return;
      }
      if (event.tool === "codebase-memory_index_repository" && event.status === "completed") {
        stats.indexSucceeded++;
      }
      if (event.tool === "codebase-memory_check_index_coverage") {
        stats.coverageChecks++;
        stats.coverageGaps += coverageGaps(event.result);
      }
    },
  };

  context.session.hook("context", hooks.context);
  context.tool.hook("execute.before", hooks["execute.before"]);
  context.tool.hook("execute.after", hooks["execute.after"]);

  return { stats, hooks, invoke };
}
