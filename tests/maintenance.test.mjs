import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { overdueHeartbeats, heartbeatCheck } from "../src/maintenance/heartbeats.mjs";
import { chatCheck } from "../src/maintenance/chats.mjs";
import { gitCleanupCheck } from "../src/maintenance/git-cleanup.mjs";
import {
  formatSummary,
  normalizeResult,
  runMaintenance,
  createMaintenanceScheduler,
  startMaintenance,
} from "../src/maintenance.mjs";
import { createTaskSource, readTaskInventory } from "../src/maintenance/tasks.mjs";

const now = Date.parse("2025-01-20T00:00:00Z");
test("heartbeats flag overdue and missing, ignore healthy/new/closed and never remove", async () => {
  const result = overdueHeartbeats(
    [
      { id: "late", lastHeartbeat: now - 1_900_000 },
      { id: "missing", startedAt: now - 1_900_000 },
      { id: "healthy", lastHeartbeat: now - 1000 },
      { id: "new", startedAt: now - 1000 },
      { id: "closed", status: "done" },
      { id: "empty" },
    ],
    30,
    now,
  );
  assert.deepEqual(
    result.flagged.map((x) => [x.taskId, x.since]),
    [
      ["late", now - 1_900_000],
      ["missing", now - 1_900_000],
    ],
  );
  assert.deepEqual(result.skipped[0], { taskId: "empty", reason: "no heartbeat or start time" });
  const check = heartbeatCheck({
    listTasks: async () => [{ id: "late", startedAt: now - 2_000_000 }],
  });
  assert.deepEqual((await check.run({ now })).removed, []);
});
test("chats report disabled, skipped and failed; dry-run does not delete", async () => {
  let deletes = 0;
  const sessions = [
    { id: "old", updated: now - 10 * 86_400_000 },
    { id: "pin", updated: now - 10 * 86_400_000, pinned: true },
    { id: "fresh", updated: now },
  ];
  const check = chatCheck({
    directory: "/project",
    deleteDays: 2,
    listSessions: async () => sessions,
    deleteSession: async () => {
      deletes++;
    },
  });
  const result = await check.run({ dryRun: true, now });
  assert.deepEqual(result.removed, [{ type: "chat", id: "old", dryRun: true }]);
  assert.equal(result.skipped.length, 2);
  assert.equal(deletes, 0);
  assert.deepEqual((await chatCheck({ directory: "/", deleteDays: null }).run()).skipped, [
    { reason: "chat pruning disabled" },
  ]);
  const failed = await chatCheck({
    directory: "/",
    deleteDays: 1,
    listSessions: async () => sessions,
    deleteSession: async () => {
      throw Error("no");
    },
  }).run({ now });
  assert.equal(failed.errors.length, 1);
});
test("git cleanup dry-run and mutation ordering, retention and safety", async () => {
  const old = now - 10 * 86_400_000;
  let tasks = [
    {
      id: "t",
      status: "closed",
      closedAt: old,
      worktrees: ["/repo/wt"],
      branches: [{ name: "feature", base: "main" }],
    },
  ];
  const calls = [];
  const runGit = async (_cwd, args) => {
    calls.push(args);
    if (args.includes("--untracked-files=all")) return { stdout: "" };
    if (args.includes("--porcelain"))
      return {
        stdout:
          "worktree /repo\nbranch refs/heads/main\n\nworktree /repo/wt\nbranch refs/heads/feature\n",
      };
    return { stdout: "" };
  };
  const check = gitCleanupCheck({
    listTasks: async () => tasks,
    getTask: async (id) => tasks.find((t) => t.id === id),
    directory: "/repo",
    now,
    runGit,
  });
  const result = await check.run({ dryRun: true, now });
  assert.deepEqual(
    result.removed.map((x) => x.type),
    ["worktree", "branch"],
  );
  assert.equal(
    calls.some((x) => x.includes("remove") || x.includes("-d")),
    false,
  );
  assert.equal(
    calls.some((x) => x.includes("--force")),
    false,
  );
  calls.length = 0;
  await check.run({ now });
  assert.ok(
    calls.findIndex((x) => x.includes("worktree") && x.includes("remove")) <
      calls.findIndex((x) => x.includes("branch") && x.includes("-d")),
  );
  tasks = [{ ...tasks[0], closedAt: now - 100 }];
  assert.equal((await check.run({ now })).removed.length, 0);
});
test("git cleanup skips dirty, unmerged, shared, reopened and safely handles failures", async () => {
  const tasks = [
    {
      id: "a",
      status: "closed",
      closedAt: now - 9 * 86_400_000,
      worktrees: ["/repo/w"],
      branches: ["feature"],
    },
  ];
  const getTask = async () => ({ ...tasks[0], status: "open" });
  const dirty = gitCleanupCheck({
    listTasks: async () => tasks,
    getTask: async (id) => tasks.find((x) => x.id === id),
    directory: "/repo",
    now,
    runGit: async (_cwd, args) => ({
      stdout: args.includes("--porcelain") ? "worktree /repo/w" : "?? file",
    }),
  });
  assert.ok((await dirty.run({ now })).skipped.some((x) => x.reason === "dirty worktree"));
  const reopened = gitCleanupCheck({
    listTasks: async () => tasks,
    getTask,
    directory: "/",
    now,
    runGit: async () => ({ stdout: "" }),
  });
  assert.ok((await reopened.run({ now })).skipped.every((x) => x.reason === "task reopened"));
  const unavailable = gitCleanupCheck({
    listTasks: async () => {
      throw Error("offline");
    },
    directory: "/",
  });
  assert.equal((await unavailable.run()).errors[0].message, "offline");
});
test("overlap, summaries, and independent check failures", async () => {
  const lock = { running: true };
  assert.equal((await runMaintenance({ checks: [], lock })).overlap, true);
  let intervalFn;
  const scheduler = createMaintenanceScheduler({
    checks: [
      {
        name: "broken",
        run: async () => {
          throw Error("boom");
        },
      },
      { name: "ok", run: async () => ({ skipped: [{ reason: "fine" }] }) },
    ],
    runOnStartup: false,
    setIntervalFn: (fn) => {
      intervalFn = fn;
      return { unref() {} };
    },
    clearIntervalFn() {},
  });
  const result = await scheduler.run();
  assert.equal(result.errors[0].check, "broken");
  assert.equal(result.checks[1].counts.skipped, 1);
  assert.match(formatSummary(result), /broken: flagged 0, removed 0, skipped 0, failed 1/);
  assert.deepEqual(normalizeResult("x", {}).counts, {
    flagged: 0,
    removed: 0,
    skipped: 0,
    errors: 0,
  });
  await scheduler.stop();
  assert.equal(typeof intervalFn, "undefined");
});

test("heartbeat custom closed states, error isolation, and ISO summary", async () => {
  const flagged = overdueHeartbeats(
    [
      { id: "custom-closed", status: "archived", startedAt: now - 4_000_000 },
      { id: "late", startedAt: now - 4_000_000 },
    ],
    30,
    now,
    ["archived"],
  );
  assert.deepEqual(
    flagged.flagged.map((item) => item.taskId),
    ["late"],
  );
  const check = heartbeatCheck({
    listTasks: async () => [{ id: "late", startedAt: now - 4_000_000 }],
  });
  const summary = await runMaintenance({ checks: [check], now });
  assert.match(formatSummary(summary), /since 2025-01-19T22:53:20\.000Z/);
  const failed = await heartbeatCheck({
    listTasks: async () => {
      throw new Error("offline");
    },
  }).run({ now });
  assert.equal(failed.errors[0].message, "offline");
  assert.deepEqual(failed.removed, []);
});

test("cleanup honors retention, re-opened tasks, and protects branch names", async () => {
  const closed = {
    id: "old",
    status: "closed",
    closedAt: now - 5 * 86_400_000,
    branches: ["feature"],
  };
  const calls = [];
  const runGit = async (_cwd, args) => {
    calls.push(args);
    if (args[0] === "symbolic-ref" && args.at(-1) === "refs/remotes/origin/HEAD")
      return { stdout: "origin/HEAD\n" };
    if (args[0] === "symbolic-ref" && args.at(-1) === "HEAD") return { stdout: "trunk\n" };
    if (args[0] === "show-ref") return { stdout: "" };
    if (args[0] === "worktree") return { stdout: "worktree /repo\nbranch refs/heads/trunk\n" };
    return { stdout: "" };
  };
  const check = gitCleanupCheck({
    listTasks: async () => [closed],
    getTask: async () => closed,
    directory: "/repo",
    retentionDays: 4,
    protectedBranches: ["feature"],
    now,
    runGit,
  });
  assert.ok(
    (await check.run({ now })).skipped.some(
      (item) => item.reason === "protected or default branch",
    ),
  );
  const young = gitCleanupCheck({
    listTasks: async () => [closed],
    getTask: async () => closed,
    directory: "/repo",
    retentionDays: 6,
    now,
    runGit,
  });
  assert.ok(
    (await young.run({ now })).skipped.some((item) => item.reason === "within retention period"),
  );
});

test("git cleanup skips locked, missing, dirty, unmerged, and elsewhere-checked-out resources", async () => {
  const task = {
    id: "t",
    status: "closed",
    closedAt: now - 9 * 86_400_000,
    worktrees: ["/repo/w"],
    branches: ["feature"],
  };
  const cases = [
    [
      "locked worktree",
      async (_cwd, args) => ({
        stdout: args[0] === "worktree" ? "worktree /repo/w\nlocked reason\n" : "",
      }),
    ],
    [
      "already removed",
      async (_cwd, args) => {
        if (args[0] === "worktree") return { stdout: "worktree /repo\n" };
        return { stdout: "" };
      },
    ],
    [
      "dirty worktree",
      async (_cwd, args) => ({
        stdout:
          args[0] === "worktree"
            ? "worktree /repo/w\n"
            : args.includes("--porcelain")
              ? "?? file"
              : "",
      }),
    ],
  ];
  for (const [reason, runGit] of cases) {
    const result = await gitCleanupCheck({
      listTasks: async () => [task],
      getTask: async () => task,
      directory: "/repo",
      now,
      runGit,
    }).run({ now });
    assert.ok(
      result.skipped.some((item) => item.reason === reason),
      reason,
    );
  }
  const branchTask = { ...task, worktrees: [], branches: ["feature"] };
  const branchGit = async (_cwd, args) => {
    if (args[0] === "symbolic-ref") return { stdout: "" };
    if (args[0] === "show-ref") return { stdout: "" };
    if (args[0] === "worktree")
      return {
        stdout:
          "worktree /repo\nbranch refs/heads/main\n\nworktree /other\nbranch refs/heads/feature\n",
      };
    if (args[0] === "merge-base") throw new Error("not ancestor");
    return { stdout: "" };
  };
  const result = await gitCleanupCheck({
    listTasks: async () => [branchTask],
    getTask: async () => branchTask,
    directory: "/repo",
    now,
    runGit: branchGit,
  }).run({ now });
  assert.ok(result.skipped.some((item) => item.reason === "checked out elsewhere"));
});

test("cleanup reports unmerged branches, task ownership, and safety errors without mutation", async () => {
  const branchTask = {
    id: "closed",
    status: "closed",
    closedAt: now - 9 * 86_400_000,
    worktrees: ["/repo/w"],
  };
  const activeOwner = { id: "active", status: "open", branches: ["feature"] };
  const shared = await gitCleanupCheck({
    listTasks: async () => [branchTask, activeOwner],
    getTask: async () => branchTask,
    directory: "/repo",
    now,
    runGit: async (_cwd, args) => ({
      stdout: args[0] === "worktree" ? "worktree /repo/w\nbranch refs/heads/feature\n" : "",
    }),
  }).run({ now });
  assert.ok(shared.skipped.some((item) => item.reason === "shared with active task"));
  const branchTaskForMerge = { ...branchTask, worktrees: [], branches: ["feature"] };
  let mutated = false;
  const calls = [];
  const runGit = async (_cwd, args) => {
    calls.push(args);
    if (args[0] === "symbolic-ref") return { stdout: "" };
    if (args[0] === "show-ref" && args.at(-1) === "refs/heads/feature") return { stdout: "" };
    if (args[0] === "worktree") return { stdout: "worktree /repo\nbranch refs/heads/main\n" };
    if (args[0] === "merge-base") throw new Error("not merged");
    if (args[0] === "show-ref") return { stdout: "" };
    if (args.includes("remove") || args.includes("-d")) mutated = true;
    return { stdout: "" };
  };
  const result = await gitCleanupCheck({
    listTasks: async () => [branchTaskForMerge],
    getTask: async () => branchTaskForMerge,
    directory: "/repo",
    now,
    runGit,
  }).run({ now });
  assert.ok(result.skipped.some((item) => item.reason === "unmerged commits"));
  assert.equal(mutated, false);
  assert.ok(
    calls.every(
      (args) => !args.includes("--force") && !args.includes("push") && !args.includes("remote"),
    ),
  );
  const safetyTask = { ...branchTaskForMerge, worktrees: ["/repo/w"] };
  const safety = await gitCleanupCheck({
    listTasks: async () => [safetyTask],
    getTask: async () => safetyTask,
    directory: "/repo",
    now,
    runGit: async () => {
      throw new Error("git unavailable");
    },
  }).run({ now });
  assert.equal(safety.errors[0].taskId, "closed");
  assert.equal(safety.removed.length, 0);
});

test("maintenance overlap and scheduler concurrent calls share the in-flight promise", async () => {
  let release;
  let calls = 0;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const scheduler = createMaintenanceScheduler({
    checks: [
      {
        name: "wait",
        run: async () => {
          calls++;
          await gate;
          return {};
        },
      },
    ],
    runOnStartup: false,
  });
  const first = scheduler.run(),
    second = scheduler.run();
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(calls, 1);
  release();
  await Promise.all([first, second]);
  await scheduler.stop();
});

test("maintenance summary keeps check counts, IDs, and task-level failures isolated", async () => {
  const logged = [];
  const result = await runMaintenance({
    now,
    logger: { info: (text) => logged.push(text) },
    checks: [
      {
        name: "one",
        run: async () => ({
          flagged: [{ taskId: "task-1", reason: "late", since: now }],
          skipped: [{ taskId: "task-2", reason: "safe" }],
        }),
      },
      { name: "two", run: async () => ({ errors: [{ taskId: "task-3", message: "failed" }] }) },
      {
        name: "independent",
        run: async () => ({ removed: [{ type: "branch", name: "feature" }] }),
      },
    ],
  });
  assert.equal(result.checks.length, 3);
  assert.equal(result.checks[0].counts.flagged, 1);
  assert.equal(result.checks[1].counts.errors, 1);
  assert.equal(result.removed.length, 1);
  assert.match(logged[0], /flagged task-1/);
  assert.match(logged[0], /skipped task-2/);
  assert.match(logged[0], /error task-3/);
});

test("chat pruning preserves pins, forwards the project directory, and supports dry-run", async () => {
  const calls = [];
  const sessions = [
    { id: "old", updated: now - 8 * 86_400_000 },
    { id: "pin", updated: now - 8 * 86_400_000, pinned: true },
  ];
  const check = chatCheck({
    directory: "/project-x",
    deleteDays: 2,
    listSessions: async () => sessions,
    deleteSession: async (id) => calls.push(id),
  });
  const result = await check.run({ dryRun: true, now });
  assert.deepEqual(result.removed, [{ type: "chat", id: "old", dryRun: true }]);
  assert.ok(result.skipped.some((item) => item.reason === "pinned session"));
  assert.deepEqual(calls, []);
});

test("startMaintenance wires startup, scheduled runs, and disabled pruning/config", async () => {
  const reports = [];
  const scheduler = startMaintenance({
    directory: "/forwarded",
    chats: { delete_days: 1 },
    maintenance: {
      run_on_startup: true,
      interval_minutes: 3,
      dry_run: true,
      heartbeat_timeout_minutes: 7,
      enabled: true,
    },
    taskSource: { listTasks: async () => [], getTask: async () => undefined },
    listSessions: async () => [{ id: "old", updated: now - 3 * 86_400_000 }],
    deleteSession: async () => assert.fail("dry-run must not delete"),
    runGit: async () => ({ stdout: "" }),
    reporter: (summary) => reports.push(summary),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reports.length, 1);
  assert.equal(reports[0].dryRun, true);
  assert.ok(reports[0].checks.find((item) => item.name === "chats").counts.removed === 1);
  await scheduler.stop();
  const disabled = startMaintenance({
    directory: "/",
    maintenance: { enabled: false },
    reporter: () => assert.fail("disabled scheduler ran"),
    runGit: async () => ({ stdout: "" }),
  });
  assert.equal(disabled.isRunning(), false);
  await disabled.stop();
});

test("scheduler invokes its injected interval and startup path", async () => {
  let callback;
  let started = 0;
  let cleared = false;
  const scheduler = createMaintenanceScheduler({
    checks: [
      {
        name: "count",
        run: async () => {
          started++;
          return {};
        },
      },
    ],
    runOnStartup: true,
    setIntervalFn: (fn) => {
      callback = fn;
      return { unref() {} };
    },
    clearIntervalFn: () => {
      cleared = true;
    },
  });
  scheduler.start();
  await new Promise((resolve) => setImmediate(resolve));
  callback();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started, 2);
  await scheduler.stop();
  assert.equal(cleared, true);
});

test("task inventory accepts both shapes, resolves relative paths, and rereads getTask", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cruzness-maint-"));
  try {
    const source = createTaskSource({ directory, tasksFile: "tasks.json" });
    await writeFile(join(directory, "tasks.json"), JSON.stringify([{ id: "a" }]));
    assert.deepEqual(await readTaskInventory(directory, "tasks.json"), [{ id: "a" }]);
    assert.equal((await source.getTask("a")).id, "a");
    await writeFile(join(directory, "tasks.json"), JSON.stringify({ tasks: [{ id: "b" }] }));
    assert.equal((await source.getTask("b")).id, "b");
    await writeFile(join(directory, "tasks.json"), JSON.stringify({ tasks: [{ nope: true }] }));
    await assert.rejects(readTaskInventory(directory, "tasks.json"), /must be an array of tasks/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  assert.deepEqual(await createTaskSource({ directory, tasksFile: null }).listTasks(), []);
});
