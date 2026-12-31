import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { link, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { gitCleanupCheck } from "../src/maintenance/git-cleanup.mjs";
import { heartbeatCheck } from "../src/maintenance/heartbeats.mjs";
import {
  createTaskSource,
  readTaskInventory,
  startTask,
  closeTask,
  heartbeatTask,
} from "../src/maintenance/tasks.mjs";

const execFileAsync = promisify(execFile);
const cli = fileURLToPath(new URL("../scripts/tasks.mjs", import.meta.url));
const tasksFile = "./.cruzness/tasks.json";
const DAY = 86_400_000;

async function scratchRepo() {
  const directory = await mkdtemp(path.join(tmpdir(), "cruzness-tasks-"));
  const git = (args) => execFileAsync("git", ["-C", directory, ...args]);
  await git(["init", "-q", "-b", "main"]);
  await git(["config", "user.name", "CruzNess"]);
  await git(["config", "user.email", "cruzness@example.test"]);
  await git(["commit", "-q", "--allow-empty", "-m", "init"]);
  await writeFile(
    path.join(directory, "cruzness.yml"),
    `maintenance:\n  tasks_file: ${tasksFile}\n  dry_run: false\n  closed_retention_days: 7\n  default_base: main\n`,
  );
  return { directory, git };
}

test("task producer feeds heartbeat and git cleanup end to end", async () => {
  const { directory, git } = await scratchRepo();
  try {
    const startedAt = Date.parse("2025-01-01T00:00:00Z");
    const task = await startTask({ directory, tasksFile, id: "42", now: startedAt });
    const worktree = path.join(directory, ".cruzness", "worktrees", "42");
    assert.equal(task.status, "active");
    assert.equal(task.startedAt, new Date(startedAt).toISOString());
    assert.equal(task.lastHeartbeat, task.startedAt);
    assert.equal(task.closedAt, null);
    assert.deepEqual(task.worktrees, [{ path: worktree, repository: directory }]);
    assert.deepEqual(task.branches, [{ name: "task/42", base: "main", repository: directory }]);
    assert.deepEqual(await readTaskInventory(directory, tasksFile), [task]);
    const listed = (await git(["worktree", "list", "--porcelain"])).stdout;
    assert.match(listed, new RegExp(`worktree ${worktree.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    assert.match(listed, /branch refs\/heads\/task\/42/);

    const source = createTaskSource({ directory, tasksFile });
    const check = gitCleanupCheck({ ...source, directory, closedStates: ["done"] });
    const active = await check.run({ now: startedAt + 1000 });
    assert.deepEqual(active.removed, []);
    assert.ok(active.skipped.some((item) => item.reason === "task active"));
    assert.equal(
      (await heartbeatCheck({ listTasks: source.listTasks }).run({ now: startedAt + 1000 })).flagged
        .length,
      0,
    );
    assert.equal(
      (await heartbeatCheck({ listTasks: source.listTasks }).run({ now: startedAt + 31 * 60_000 }))
        .flagged.length,
      1,
    );

    const heartbeatAt = startedAt + 60_000;
    await heartbeatTask({ directory, tasksFile, id: "42", now: heartbeatAt });
    assert.equal(
      (await readTaskInventory(directory, tasksFile))[0].lastHeartbeat,
      new Date(heartbeatAt).toISOString(),
    );

    const closedAt = startedAt + DAY;
    await closeTask({ directory, tasksFile, id: "42", now: closedAt, status: "DONE" });
    const result = await check.run({ now: startedAt + 8 * DAY });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.removed, [
      { taskId: "42", type: "worktree", path: worktree, dryRun: false },
      { taskId: "42", type: "branch", name: "task/42", base: "main", dryRun: false },
    ]);
    assert.equal(
      (await git(["worktree", "list", "--porcelain"])).stdout.trim().split(/\n\n+/).length,
      1,
    );
    await assert.rejects(git(["show-ref", "--verify", "--quiet", "refs/heads/task/42"]));

    const reopened = await startTask({
      directory,
      tasksFile,
      id: "42",
      closedStates: ["DONE"],
      now: startedAt + 8 * DAY + 1000,
    });
    assert.equal(reopened.status, "active");
    assert.equal(reopened.closedAt, null);
    assert.deepEqual(await readTaskInventory(directory, tasksFile), [reopened]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("failed inventory save rolls back both Git resources and allows retry", async (t) => {
  const { directory, git } = await scratchRepo();
  t.after(() => rm(directory, { recursive: true, force: true }));
  const options = { directory, tasksFile: "inventory/tasks.json", id: "retry" };
  const file = path.join(directory, options.tasksFile);
  const runGit = async (cwd, args) => {
    const result = await execFileAsync("git", args, { cwd });
    if (args.includes("add")) await mkdir(file);
    return result;
  };
  await assert.rejects(startTask({ ...options, runGit }), /rename/);
  assert.doesNotMatch((await git(["worktree", "list"])).stdout, /retry/);
  assert.equal((await git(["branch", "--list", "task/retry"])).stdout, "");
  await rm(file, { recursive: true });
  assert.equal((await startTask(options)).status, "active");
});

test("overlapping updates replace the inventory without modifying the old file", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "cruzness-inventory-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const options = { directory, tasksFile: "tasks.json", id: "one" };
  const file = path.join(directory, options.tasksFile);
  const original = JSON.stringify([{ id: "one", status: "active" }]);
  await writeFile(file, original);
  await link(file, path.join(directory, "snapshot"));
  const [heartbeat, closed] = await Promise.all([heartbeatTask(options), closeTask(options)]);
  assert.equal(await readFile(path.join(directory, "snapshot"), "utf8"), original);
  const [published] = JSON.parse(await readFile(file, "utf8"));
  assert.equal(published.lastHeartbeat, heartbeat.lastHeartbeat);
  assert.equal(published.closedAt, closed.closedAt);
  assert.equal(published.status, "closed");
});

test("parallel CLI starts preserve both task records", async (t) => {
  const { directory } = await scratchRepo();
  t.after(() => rm(directory, { recursive: true, force: true }));
  const ids = ["first", "second"];
  await Promise.all(
    ids.map((id) => execFileAsync(process.execPath, [cli, "start", id], { cwd: directory })),
  );
  const tasks = await readTaskInventory(directory, tasksFile);
  assert.deepEqual(tasks.map((task) => task.id).sort(), ids);
});

test("task producer validates ids and rejects duplicate or missing tasks", async () => {
  const { directory, git } = await scratchRepo();
  try {
    for (const id of ["", "../escape", "-flag", "a b", "a..b", "a.", "a.lock", "/abs", "a/b"]) {
      await assert.rejects(
        startTask({ directory, tasksFile, id, now: Date.now() }),
        /safe single path segment/,
      );
    }
    await assert.rejects(readFile(path.join(directory, ".cruzness", "tasks.json")));
    await assert.rejects(
      startTask({ directory, tasksFile, id: "7", base: "bad branch", now: Date.now() }),
      /base branch is not safe/,
    );
    await assert.rejects(closeTask({ directory, tasksFile, id: "7" }), /ENOENT/);

    await startTask({ directory, tasksFile, id: "7", now: Date.now() });
    await assert.rejects(
      startTask({ directory, tasksFile, id: "7", now: Date.now() }),
      /already active/,
    );
    await assert.rejects(heartbeatTask({ directory, tasksFile, id: "missing" }), /not found/);
    assert.equal(
      (await git(["worktree", "list", "--porcelain"])).stdout.trim().split(/\n\n+/).length,
      2,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("cruzness-tasks CLI reads config and drives the inventory", async () => {
  const { directory } = await scratchRepo();
  try {
    const run = (...args) =>
      execFileAsync(process.execPath, [cli, ...args, "--directory", directory]);
    assert.match((await run("help")).stdout, /cruzness-tasks <start\|heartbeat\|close>/);
    assert.match((await run("start", "cli-1")).stdout, /start cli-1 \(active\)/);
    assert.match((await run("heartbeat", "cli-1")).stdout, /heartbeat cli-1 \(active\)/);
    assert.match((await run("close", "cli-1")).stdout, /close cli-1 \(closed\)/);
    const [task] = await readTaskInventory(directory, tasksFile);
    assert.equal(task.id, "cli-1");
    assert.equal(task.status, "closed");
    assert.ok(task.closedAt);
    assert.equal(task.branches[0].name, "task/cli-1");
    await assert.rejects(run("unknown", "cli-1"), /Unknown command/);

    await writeFile(path.join(directory, "cruzness.yml"), "maintenance:\n  enabled: true\n");
    await assert.rejects(run("start", "cli-2"), /Set maintenance\.tasks_file/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
