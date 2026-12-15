import { createHash } from "node:crypto";
import { appendObservability } from "./observability.mjs";

const pending = new Map();

// shortcut: entries clear on execute.after; a call that never settles leaks
// one entry until the plugin reloads.
export function beginToolCall(event) {
  pending.set(event.id, Date.now());
}

function getCategory(tool, namespace, command) {
  if (tool === "skill") return "skill";
  if (namespace) return "mcp";
  if (tool === "subagent") return "delegation";
  if (tool === "execute") return "aggregate";
  if (["read", "grep", "glob"].includes(tool)) return "file-explore";
  if (["edit", "write", "patch"].includes(tool)) return "file-edit";
  if (tool !== "shell" || typeof command !== "string") return "tool";

  const firstToken = command.trim().split(/\s+/, 1)[0]?.toLowerCase();
  const allowed = ["git", "test", "build", "install", "python", "node", "search", "read", "list"];
  return allowed.includes(firstToken) ? firstToken : "other";
}

function getCommandSegments(command) {
  return command.split(/&&|\|\||[;|]/).filter((part) => part.trim() !== "").length;
}

function getTargetHash(input) {
  const target = [input?.filePath, input?.path].find((value) => typeof value === "string");
  return typeof target === "string"
    ? createHash("sha256").update(target.replace(/\\/g, "/")).digest("hex").slice(0, 12)
    : undefined;
}

export async function recordToolUsage(event, environment) {
  const startedAt = pending.get(event.id);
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
    durationMs: startedAt === undefined ? null : Date.now() - startedAt,
  };
  await appendObservability("tool-usage.jsonl", record, environment);
}
