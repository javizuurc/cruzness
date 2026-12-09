import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

export async function recordToolInventory(directory, event) {
  const record = {
    capturedAt: new Date().toISOString(),
    source: "session.context",
    sessionID: event.sessionID,
    agent: event.agent,
    model: event.model ? `${event.model.providerID}/${event.model.id}` : null,
    tools: Object.keys(event.tools ?? {}).sort(),
  };
  const output = path.join(directory, ".cruzness", "observability", "tool-inventory.jsonl");
  await mkdir(path.dirname(output), { recursive: true });
  await appendFile(output, `${JSON.stringify(record)}\n`, { mode: 0o600 });
}
