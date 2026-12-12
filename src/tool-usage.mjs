import { appendObservability } from "./observability.mjs";

const pending = new Map();

// shortcut: entries clear on execute.after; a call that never settles leaks
// one entry until the plugin reloads.
export function beginToolCall(event) {
  pending.set(event.id, Date.now());
}

export async function recordToolUsage(event, environment) {
  const startedAt = pending.get(event.id);
  pending.delete(event.id);
  const namespace = event.info?.options?.namespace;
  const record = {
    capturedAt: new Date().toISOString(),
    source: "tool.usage",
    sessionID: event.sessionID,
    agent: event.agent,
    tool: event.tool,
    // MCP tools register under their server namespace; direct tools have none.
    kind: event.tool === "skill" ? "skill" : namespace ? "mcp" : "tool",
    ...(namespace ? { namespace } : {}),
    ...(event.tool === "skill" && event.input?.id ? { skill: event.input.id } : {}),
    status: event.status,
    durationMs: startedAt === undefined ? null : Date.now() - startedAt,
  };
  await appendObservability("tool-usage.jsonl", record, environment);
}
