#!/usr/bin/env node
// Controlled before/after benchmark for codebase-memory tool guidance (#40).
// Arms differ only in the presence of skills/efficient-exploration/SKILL.md.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MODEL = "opencode-go/deepseek-v4.1-flash";

const TASKS = [
  {
    id: "storage-writer-reader",
    prompt:
      "In this repository, which function appends a line to the observability JSONL file, and which function loads telemetry records back? Give exact file paths and function names.",
    rubric: [
      "appendObservability",
      "src/telemetry/storage.mjs",
      "loadTelemetry",
      "src/telemetry/report.mjs",
    ],
  },
  {
    id: "tool-usage-pipeline",
    prompt:
      "In this repository, which functions record a tool call, summarize telemetry records into per-tool statistics, and format the tools report? Give exact file paths and function names.",
    rubric: ["recordToolUsage", "summarize", "formatTools"],
  },
  {
    id: "config-and-status",
    prompt:
      "In this repository, which function resolves the observability directory from the environment, and which functions normalize tool and model status strings? Give exact file paths and function names.",
    rubric: ["observabilityDirectory", "normalizeStatus", "src/telemetry/storage.mjs"],
  },
];

function parseArgs(argv) {
  const options = { repetitions: 3, model: MODEL, work: "", out: "" };
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === "--repetitions") options.repetitions = Number(argv[++index]);
    else if (argv[index] === "--model") options.model = argv[++index];
    else if (argv[index] === "--work") options.work = path.resolve(argv[++index]);
    else if (argv[index] === "--out") options.out = path.resolve(argv[++index]);
  }
  return options;
}

function runOpenCode({ cwd, configDir, model, prompt }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(
      "opencode",
      ["run", "--standalone", "--auto", "--format", "json", "-m", model, prompt],
      {
        cwd,
        env: { ...process.env, OPENCODE_CONFIG_DIR: configDir },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) =>
      resolve({ code, stdout, stderr, durationMs: Date.now() - started }),
    );
  });
}

function parseRun(stdout) {
  const events = stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  const sessionID = events[0]?.sessionID ?? null;
  const text = events
    .filter((event) => event.type === "text")
    .map((event) => event.part?.text ?? "")
    .join("\n");
  const steps = events.filter((event) => event.type === "step_finish");
  const tokens = steps.reduce(
    (total, step) => ({
      input: total.input + (step.part?.tokens?.input ?? 0),
      output: total.output + (step.part?.tokens?.output ?? 0),
      reasoning: total.reasoning + (step.part?.tokens?.reasoning ?? 0),
      cacheRead: total.cacheRead + (step.part?.tokens?.cache?.read ?? 0),
    }),
    { input: 0, output: 0, reasoning: 0, cacheRead: 0 },
  );
  return { sessionID, text, steps: steps.length, tokens };
}

async function readSessionRecords(configDir, since) {
  const directory = path.join(configDir, "cruzness", "observability");
  let files;
  try {
    files = await readdir(directory);
  } catch {
    return [];
  }
  const records = [];
  for (const file of files.filter((name) => name.startsWith("telemetry-usage-"))) {
    const lines = await readFile(path.join(directory, file), "utf8");
    for (const line of lines.split("\n")) {
      if (!line.trim()) continue;
      try {
        const record = JSON.parse(line);
        // Telemetry hashes session IDs with a local salt, so select by run window.
        if (!since || record.at >= since) records.push(record);
      } catch {
        // Ignore truncated lines.
      }
    }
  }
  return records;
}

function summarizeArm(attempts) {
  const passed = attempts.filter((a) => a.success).length;
  const metric = (get) => {
    const values = attempts.map(get).filter(Number.isFinite);
    if (!values.length) return null;
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance =
      values.length > 1
        ? values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1)
        : 0;
    return {
      mean: Number(mean.toFixed(3)),
      variance: Number(variance.toFixed(3)),
      n: values.length,
    };
  };
  return {
    n: attempts.length,
    success: `${passed}/${attempts.length}`,
    toolCalls: metric((a) => a.metrics.toolCalls),
    broadReads: metric((a) => a.metrics.broadReads),
    codebaseMemoryCalls: metric((a) => a.metrics.codebaseMemoryCalls),
    errorRate: metric((a) => a.metrics.errorRate),
    inputTokens: metric((a) => a.metrics.inputTokens),
    durationMs: metric((a) => a.metrics.durationMs),
  };
}

async function prepareWork(directory, arm) {
  for (const name of [
    "src",
    "plugin",
    "skills",
    "extensions",
    "package.json",
    "cruzness.yml",
    "opencode.json",
  ]) {
    await rm(path.join(directory, name), { recursive: true, force: true });
  }
  await mkdir(directory, { recursive: true });
  for (const name of ["src", "plugin", "skills", "extensions"]) {
    await mkdir(path.join(directory, name), { recursive: true });
    const source = path.join(ROOT, name);
    const copy = async (from, to) => {
      for (const entry of await readdir(from, { withFileTypes: true })) {
        const sourcePath = path.join(from, entry.name);
        const targetPath = path.join(to, entry.name);
        if (entry.isDirectory()) {
          await mkdir(targetPath, { recursive: true });
          await copy(sourcePath, targetPath);
        } else {
          await copyFile(sourcePath, targetPath);
        }
      }
    };
    await copy(source, path.join(directory, name));
  }
  // Remove the whole skill directory: an empty directory breaks readSkills().
  if (arm === "before") {
    await rm(path.join(directory, "skills", "efficient-exploration"), {
      recursive: true,
      force: true,
    });
  }
  await copyFile(path.join(ROOT, "package.json"), path.join(directory, "package.json"));
  await symlinkNodeModules(directory);
  await writeFile(
    path.join(directory, "cruzness.yml"),
    "chats:\n  telemetry: advanced\n  telemetry_days: 30\n",
  );
  await writeFile(
    path.join(directory, "opencode.json"),
    `${JSON.stringify({ plugins: [directory] })}\n`,
  );
}

async function symlinkNodeModules(directory) {
  const { symlink } = await import("node:fs/promises");
  const target = path.join(ROOT, "node_modules");
  try {
    await symlink(target, path.join(directory, "node_modules"));
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const root = options.work || (await mkdtemp(path.join(tmpdir(), "cruzness-cbm-bench-")));
  const own = !options.work;
  const attempts = [];
  try {
    for (let repetition = 1; repetition <= options.repetitions; repetition++) {
      for (let index = 0; index < TASKS.length; index++) {
        const task = TASKS[index];
        // Alternate arm order per task/repetition to balance time effects.
        const arms = (repetition + index) % 2 ? ["before", "after"] : ["after", "before"];
        for (const arm of arms) {
          let result;
          let parsed;
          let tools;
          let records;
          let activationRetries = 0;
          // OpenCode's 5 s plugin activation cutoff can miss telemetry on host startup.
          for (let tryNumber = 1; tryNumber <= 3; tryNumber++) {
            const configDir = path.join(root, `cfg-${repetition}-${index}-${arm}-${tryNumber}`);
            await mkdir(configDir, { recursive: true });
            await writeFile(
              path.join(configDir, "opencode.json"),
              `${JSON.stringify({ plugins: [root] })}\n`,
            );
            await prepareWork(root, arm);
            const startedAt = new Date().toISOString();
            result = await runOpenCode({
              cwd: root,
              configDir,
              model: options.model,
              prompt: task.prompt,
            });
            parsed = parseRun(result.stdout);
            records = await readSessionRecords(configDir, startedAt);
            tools = records.filter((entry) => entry.type === "tool");
            if (records.length) break;
            activationRetries = tryNumber;
          }
          const calls = tools.length;
          const errors = tools.filter((entry) => entry.status === "error").length;
          const broadReads = tools.filter((entry) =>
            ["read", "grep", "glob"].includes(entry.tool),
          ).length;
          const codebaseMemoryCalls = tools.filter((entry) =>
            String(entry.tool).startsWith("codebase-memory_"),
          ).length;
          const success =
            result.code === 0 &&
            records.length > 0 &&
            task.rubric.every((needle) => parsed.text.toLowerCase().includes(needle.toLowerCase()));
          attempts.push({
            task: task.id,
            arm,
            repetition,
            activationRetries,
            status: result.code === 0 && records.length ? "completed" : "invalid",
            success,
            rubric: Object.fromEntries(
              task.rubric.map((needle) => [
                needle,
                parsed.text.toLowerCase().includes(needle.toLowerCase()),
              ]),
            ),
            metrics: {
              toolCalls: calls,
              broadReads,
              codebaseMemoryCalls,
              errorRate: calls ? errors / calls : null,
              inputTokens: parsed.tokens.input,
              durationMs: result.durationMs,
              steps: parsed.steps,
            },
          });
        }
      }
    }
  } finally {
    if (own) await rm(root, { recursive: true, force: true });
  }
  const byArm = {
    before: summarizeArm(attempts.filter((a) => a.arm === "before")),
    after: summarizeArm(attempts.filter((a) => a.arm === "after")),
  };
  const byTask = Object.fromEntries(
    TASKS.map((task) => [
      task.id,
      {
        before: summarizeArm(attempts.filter((a) => a.task === task.id && a.arm === "before")),
        after: summarizeArm(attempts.filter((a) => a.task === task.id && a.arm === "after")),
      },
    ]),
  );
  const report = {
    model: options.model,
    method: "ISO-8601 alternating arms, fixed model, isolated OPENCODE_CONFIG_DIR per run",
    arms: {
      before: "skills/efficient-exploration/SKILL.md absent",
      after: "skills/efficient-exploration/SKILL.md present",
    },
    tasks: TASKS.map((task) => ({ id: task.id, rubric: task.rubric })),
    byArm,
    byTask,
    attempts,
  };
  if (options.out) await writeFile(options.out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(byArm, null, 2));
}

if (process.argv.includes("--self-check")) {
  const stats = summarizeArm([
    {
      success: true,
      metrics: {
        toolCalls: 2,
        broadReads: 2,
        codebaseMemoryCalls: 0,
        errorRate: 0,
        inputTokens: 100,
        durationMs: 100,
      },
    },
    {
      success: false,
      metrics: {
        toolCalls: 4,
        broadReads: 4,
        codebaseMemoryCalls: 0,
        errorRate: 0.25,
        inputTokens: 300,
        durationMs: 300,
      },
    },
  ]);
  assert.equal(stats.success, "1/2");
  assert.deepEqual(stats.toolCalls, { mean: 3, variance: 2, n: 2 });
  assert.equal(stats.errorRate.mean, 0.125);
  const parsed = parseRun(
    '{"type":"text","sessionID":"s_1","part":{"text":"appendObservability"}}\n' +
      '{"type":"step_finish","part":{"tokens":{"input":10,"output":2,"cache":{"read":5}}}}',
  );
  assert.equal(parsed.sessionID, "s_1");
  assert.equal(parsed.tokens.input, 10);
  assert.equal(parsed.tokens.cacheRead, 5);
  console.log("OK");
} else {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
