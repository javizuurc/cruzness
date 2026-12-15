import { appendObservability } from "./observability.mjs";

export async function recordToolInventory(event, environment) {
  const record = {
    capturedAt: new Date().toISOString(),
    source: "session.context",
    sessionID: event.sessionID,
    agent: event.agent,
    model: event.model ? `${event.model.providerID}/${event.model.id}` : null,
    tools: Object.keys(event.tools ?? {}).sort(),
    toolCount: Object.keys(event.tools ?? {}).length,
  };
  await appendObservability("tool-inventory.jsonl", record, environment);
}
