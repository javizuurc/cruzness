import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { recordToolInventory } from "../../src/telemetry/tool-inventory.mjs";

test("records only tool names and session correlation metadata, appending snapshots", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "tool-inventory-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const event = {
    sessionID: "ses_fixture",
    agent: "build",
    model: { providerID: "provider", id: "model" },
    tools: {
      z_tool: { description: "private description", input: { secret: true } },
      a_tool: { description: "also private" },
    },
    messages: [{ text: "private prompt" }],
  };
  await recordToolInventory(event, { OPENCODE_CONFIG_DIR: directory });
  await recordToolInventory(event, { OPENCODE_CONFIG_DIR: directory });

  const output = await readFile(
    path.join(directory, "cruzness/observability/tool-inventory.jsonl"),
    "utf8",
  );
  const lines = output.trimEnd().split("\n").map(JSON.parse);
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0], {
    capturedAt: lines[0].capturedAt,
    source: "session.context",
    sessionID: "ses_fixture",
    agent: "build",
    model: "provider/model",
    tools: ["a_tool", "z_tool"],
    toolCount: 2,
  });
  assert.doesNotMatch(output, /private|description|secret|messages|prompt/);
});
