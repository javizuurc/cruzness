import { createHash } from "node:crypto";
import { appendObservability } from "./observability.mjs";

const pending = new Map();
let sequence = 0;

// shortcut: entries clear on execute.after; a call that never settles leaks
// one entry until the plugin reloads.
export function beginToolCall(event) {
  pending.set(event.id, { startedAt: Date.now(), sequence: ++sequence });
}

export function getCategory(tool, namespace, command) {
  if (tool === "skill") return "skill";
  if (namespace) return "mcp";
  if (tool === "subagent") return "delegation";
  if (tool === "execute") return "aggregate";
  if (["read", "grep", "glob"].includes(tool)) return "file-explore";
  if (["edit", "write", "patch"].includes(tool)) return "file-edit";
  if (tool !== "shell" || typeof command !== "string") return "tool";

  const [head, ...rest] = command.trim().toLowerCase().split(/\s+/);
  // `npm test`, `npm run build`: the action is the subcommand, not the manager.
  const action = ["npm", "pnpm", "yarn", "bun"].includes(head)
    ? rest[0] === "run"
      ? rest[1]
      : rest[0]
    : head;
  const category = action === "ci" ? "install" : action;
  const allowed = [
    "git",
    "test",
    "build",
    "install",
    "lint",
    "python",
    "node",
    "search",
    "read",
    "list",
  ];
  return allowed.includes(category) ? category : "other";
}

// Counts segments outside quotes; `&&`/`||` are conditional, so this is an
// upper bound on the commands actually run.
export function getCommandSegments(command) {
  let segments = 0;
  let hasContent = false;
  let quote;
  for (let index = 0; index < command.length; index++) {
    const char = command[index];
    if (quote) {
      if (char === quote) quote = undefined;
      else if (char === "\\" && quote === '"') index++;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      hasContent = true;
    } else if (char === "\\") {
      index++;
      hasContent = true;
    } else if ("\n;|&".includes(char)) {
      if (hasContent) segments++;
      hasContent = false;
    } else if (char !== " " && char !== "\t" && char !== "\r") {
      hasContent = true;
    }
  }
  return segments + (hasContent ? 1 : 0);
}

function getTargetHash(input) {
  const target = [input?.filePath, input?.path].find((value) => typeof value === "string");
  return typeof target === "string"
    ? createHash("sha256").update(target.replace(/\\/g, "/")).digest("hex").slice(0, 12)
    : undefined;
}

export async function recordToolUsage(event, environment) {
  const started = pending.get(event.id);
  pending.delete(event.id);
  const namespace = event.info?.options?.namespace;
  const command = event.tool === "shell" ? event.input?.command : undefined;
  const targetHash = getTargetHash(event.input);
  const record = {
    capturedAt: new Date().toISOString(),
    source: "tool.usage",
    sessionID: event.sessionID,
    agent: event.agent,
    tool: event.tool,
    // MCP tools register under their server namespace; direct tools have none.
    kind: event.tool === "skill" ? "skill" : namespace ? "mcp" : "tool",
    category: getCategory(event.tool, namespace, command),
    ...(event.tool === "shell" && typeof command === "string"
      ? { commandSegments: getCommandSegments(command) }
      : {}),
    ...(targetHash ? { targetHash } : {}),
    ...(namespace ? { namespace } : {}),
    ...(event.tool === "skill" && event.input?.id ? { skill: event.input.id } : {}),
    status: event.status,
    durationMs: started === undefined ? null : Date.now() - started.startedAt,
    // Records are appended on completion, so keep start order for run analysis.
    ...(started ? { sequence: started.sequence } : {}),
  };
  await appendObservability("tool-usage.jsonl", record, environment);
}
