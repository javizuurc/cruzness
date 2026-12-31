import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import path, { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { safeBranch } from "./git-cleanup.mjs";

const execFileAsync = promisify(execFile);
const defaultRunGit = (cwd, args) => execFileAsync("git", args, { cwd });
const defaultClosedStates = ["closed", "completed", "done", "failed", "cancelled", "canceled"];
const safeId = (id) =>
  typeof id === "string" &&
  /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id) &&
  !id.includes("..") &&
  !id.endsWith(".") &&
  !id.endsWith(".lock");

function parseTaskInventory(text) {
  const value = JSON.parse(text);
  const tasks = Array.isArray(value) ? value : value?.tasks;
  if (
    !Array.isArray(tasks) ||
    tasks.some((task) => !task || typeof task !== "object" || typeof task.id !== "string")
  ) {
    throw new TypeError("task inventory must be an array of tasks with string ids");
  }
  return { doc: value, tasks };
}

export async function readTaskInventory(directory, tasksFile) {
  if (typeof tasksFile !== "string" || tasksFile.trim() === "") {
    throw new TypeError("tasksFile must be a non-empty path");
  }
  return (await loadInventory(directory, tasksFile)).tasks;
}

async function withInventoryLock(file, operation) {
  const lock = `${file}.lock`;
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      await mkdir(lock);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${lock}`);
      await delay(50);
    }
  }
  try {
    return await operation();
  } finally {
    await rmdir(lock);
  }
}

async function loadInventory(directory, tasksFile, allowMissing = false) {
  const file = resolve(directory, tasksFile);
  let raw = '{"tasks":[]}';
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    if (!(allowMissing && error.code === "ENOENT")) throw error;
  }
  return { file, ...parseTaskInventory(raw) };
}

async function saveInventory(file, doc) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(doc, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

async function updateTask(directory, tasksFile, id, update) {
  if (!safeId(id)) throw new TypeError("task id must be a safe single path segment");
  return withInventoryLock(resolve(directory, tasksFile), async () => {
    const { file, doc, tasks } = await loadInventory(directory, tasksFile);
    const index = tasks.findIndex((task) => task.id === id);
    if (index < 0) throw new Error(`task ${id} not found`);
    const updated = update({ ...tasks[index] });
    tasks[index] = updated;
    await saveInventory(file, doc);
    return updated;
  });
}

export async function startTask({
  directory,
  tasksFile,
  id,
  base = "main",
  closedStates = defaultClosedStates,
  runGit = defaultRunGit,
  now = Date.now(),
}) {
  if (!safeId(id)) throw new TypeError("task id must be a safe single path segment");
  if (!safeBranch(base)) throw new TypeError("base branch is not safe");
  const branch = `task/${id}`;
  const repo = (await runGit(directory, ["rev-parse", "--show-toplevel"])).stdout.trim();
  const inventory = resolve(directory, tasksFile);
  await mkdir(path.dirname(inventory), { recursive: true });
  return withInventoryLock(inventory, async () => {
    const { file, doc, tasks } = await loadInventory(directory, tasksFile, true);
    const index = tasks.findIndex((task) => task.id === id);
    const existing = index < 0 ? null : tasks[index];
    const status = String(existing?.status ?? "").toLowerCase();
    if (existing && !closedStates.some((state) => state.toLowerCase() === status)) {
      throw new Error(`task ${id} is already active`);
    }
    const worktreePath = path.join(repo, ".cruzness", "worktrees", id);
    await runGit(repo, ["-C", repo, "worktree", "add", "-b", branch, "--", worktreePath, base]);
    const startedAt = new Date(now).toISOString();
    const task = {
      ...existing,
      id,
      status: "active",
      startedAt,
      lastHeartbeat: startedAt,
      closedAt: null,
      worktrees: [{ path: worktreePath, repository: repo }],
      branches: [{ name: branch, base, repository: repo }],
    };
    if (existing) tasks[index] = task;
    else tasks.push(task);
    try {
      await saveInventory(file, doc);
    } catch (error) {
      try {
        await runGit(repo, ["worktree", "remove", "--", worktreePath]);
        await runGit(repo, ["branch", "-d", "--", branch]);
      } catch (rollback) {
        throw new AggregateError(
          [error, rollback],
          `Failed to save ${file} and roll back ${branch}`,
        );
      }
      throw error;
    }
    return task;
  });
}

export function heartbeatTask({ directory, tasksFile, id, now = Date.now() }) {
  return updateTask(directory, tasksFile, id, (task) => ({
    ...task,
    lastHeartbeat: new Date(now).toISOString(),
  }));
}

export function closeTask({ directory, tasksFile, id, status = "closed", now = Date.now() }) {
  return updateTask(directory, tasksFile, id, (task) => ({
    ...task,
    status,
    closedAt: new Date(now).toISOString(),
  }));
}

export function createTaskSource({ directory, tasksFile, listTasks, getTask }) {
  const source = {
    listTasks:
      listTasks ??
      (tasksFile == null ? async () => [] : () => readTaskInventory(directory, tasksFile)),
    getTask: getTask ?? (async (id) => (await source.listTasks()).find((task) => task?.id === id)),
  };
  return source;
}
