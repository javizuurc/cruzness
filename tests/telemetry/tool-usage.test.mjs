import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { observabilityDirectory } from "../../src/telemetry/storage.mjs";
import { beginToolCall, recordToolUsage } from "../../src/telemetry/tool-usage.mjs";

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
    category: "skill",
    skill: "ponytail",
    status: "completed",
    durationMs: lines[0].durationMs,
    sequence: lines[0].sequence,
  });
  assert.equal(typeof lines[0].durationMs, "number");
  assert.equal(typeof lines[0].sequence, "number");
  assert.ok(lines[1].sequence > lines[0].sequence);

  assert.equal(lines[1].kind, "mcp");
  assert.equal(lines[1].namespace, "github");
  assert.equal(lines[1].status, "error");

  assert.equal(lines[2].kind, "tool");
  assert.equal(lines[2].namespace, undefined);
  assert.equal(lines[2].skill, undefined);
  assert.equal(lines[2].durationMs, null);
  assert.equal(lines[2].sequence, undefined);

  assert.doesNotMatch(output, /private|prompt|search|secret|filePath/);
});

test("records coarse shell intent and command segment count without raw command or path", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "tool-usage-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const environment = { OPENCODE_CONFIG_DIR: directory };
  const pathOne = "private\\folder\\file.txt";
  const pathOther = "private/folder/other.txt";
  const commands = [
    "git status && install package || echo done",
    'echo "a && b"',
    "git status\ngit diff",
    "npm test",
  ];

  for (const [index, command] of commands.entries()) {
    await recordToolUsage(
      {
        ...base,
        id: `shell_${index}`,
        tool: "shell",
        input: { command, filePath: pathOne },
        status: "completed",
      },
      environment,
    );
  }
  await recordToolUsage(
    {
      ...base,
      id: "read_other",
      tool: "read",
      input: { path: pathOther },
      status: "completed",
    },
    environment,
  );

  const output = await readFile(
    path.join(directory, "cruzness/observability/tool-usage.jsonl"),
    "utf8",
  );
  const lines = output.trimEnd().split("\n").map(JSON.parse);
  assert.equal(lines[0].category, "git");
  assert.equal(lines[0].commandSegments, 3);
  // Quoted operators are text, not segments; a newline separates commands.
  assert.equal(lines[1].commandSegments, 1);
  assert.equal(lines[2].commandSegments, 2);
  // Package-manager subcommands carry the intent, not the manager name.
  assert.equal(lines[3].category, "test");
  assert.equal(lines[0].targetHash, lines[1].targetHash);
  assert.equal(lines[0].targetHash.length, 12);
  assert.notEqual(lines[0].targetHash, lines[4].targetHash);
  assert.doesNotMatch(
    output,
    /git status|install package|echo done|npm test|git diff|private|folder|file\.txt|other\.txt/,
  );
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
