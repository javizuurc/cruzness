import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { observabilityDirectory } from "../src/observability.mjs";
import { beginToolCall, recordToolUsage } from "../src/tool-usage.mjs";

const base = { sessionID: "ses_fixture", agent: "build" };

test("records one line per tool call with kind, skill id, status and duration", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "tool-usage-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const environment = { OPENCODE_CONFIG_DIR: directory };

  beginToolCall({ id: "call_skill" });
  await recordToolUsage(
    {
      ...base,
      id: "call_skill",
      tool: "skill",
      input: { id: "ponytail", text: "private prompt" },
      status: "completed",
    },
    environment,
  );

  beginToolCall({ id: "call_mcp" });
  await recordToolUsage(
    {
      ...base,
      id: "call_mcp",
      tool: "github_list_issues",
      info: { options: { namespace: "github" } },
      input: { query: "private search" },
      status: "error",
    },
    environment,
  );

  // No beginToolCall: the call started before a reload, so duration is unknown.
  await recordToolUsage(
    {
      ...base,
      id: "call_read",
      tool: "read",
      input: { filePath: "secret.txt" },
      status: "completed",
    },
    environment,
  );

  const output = await readFile(
    path.join(directory, "cruzness/observability/tool-usage.jsonl"),
    "utf8",
  );
  const lines = output.trimEnd().split("\n").map(JSON.parse);
  assert.equal(lines.length, 3);

  assert.deepEqual(lines[0], {
    capturedAt: lines[0].capturedAt,
    source: "tool.usage",
    sessionID: "ses_fixture",
    agent: "build",
    tool: "skill",
    kind: "skill",
    skill: "ponytail",
    status: "completed",
    durationMs: lines[0].durationMs,
  });
  assert.equal(typeof lines[0].durationMs, "number");

  assert.equal(lines[1].kind, "mcp");
  assert.equal(lines[1].namespace, "github");
  assert.equal(lines[1].status, "error");

  assert.equal(lines[2].kind, "tool");
  assert.equal(lines[2].namespace, undefined);
  assert.equal(lines[2].skill, undefined);
  assert.equal(lines[2].durationMs, null);

  assert.doesNotMatch(output, /private|prompt|search|secret|filePath/);
});

test("resolves observability under the OpenCode config directory", () => {
  assert.equal(
    observabilityDirectory({ OPENCODE_CONFIG_DIR: path.join("cfg", "opencode") }),
    path.join("cfg", "opencode", "cruzness", "observability"),
  );
  assert.equal(
    observabilityDirectory({ XDG_CONFIG_HOME: path.join("cfg", "home") }),
    path.join("cfg", "home", "opencode", "cruzness", "observability"),
  );
});
