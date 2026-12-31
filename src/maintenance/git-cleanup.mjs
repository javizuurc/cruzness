import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { timestamp } from "./heartbeats.mjs";
import { DAY_MS } from "../chats-prune.mjs";

const execFileAsync = promisify(execFile);
const CLOSED = ["closed", "completed", "done", "failed", "cancelled", "canceled"];
const output = async (runGit, cwd, args) => (await runGit(cwd, args)).stdout ?? "";
function parseWorktrees(text) {
  return text
    .replace(/\r\n/g, "\n")
    .trim()
    .split(/\n\n+/)
    .filter(Boolean)
    .map((block) => {
      const item = {};
      for (const line of block.split("\n")) {
        const [key, ...rest] = line.split(" ");
        if (key === "worktree") item.path = rest.join(" ");
        if (key === "branch") item.branch = rest.join(" ");
        if (key === "locked") item.locked = true;
      }
      return item;
    });
}
const resources = (task, key, field) =>
  Array.isArray(task?.[key])
    ? task[key]
        .map((item) => (typeof item === "string" ? { [field]: item } : item))
        .filter((item) => typeof item?.[field] === "string")
    : [];
const closedSince = (task) =>
  timestamp(task.closedAt) ?? timestamp(task.updatedAt) ?? timestamp(task.lastHeartbeat);
const active = (task, states) => !states.includes(String(task?.status ?? "").toLowerCase());
export const safeBranch = (name) =>
  typeof name === "string" &&
  !!name &&
  !name.startsWith("-") &&
  ![...name].some(
    (char) => /\s/.test(char) || char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
  ) &&
  !name.includes("..") &&
  !name.includes("@{") &&
  !name.endsWith(".lock") &&
  !name.startsWith("/") &&
  !name.endsWith("/") &&
  !name.includes("//");

export function gitCleanupCheck({
  listTasks,
  getTask,
  directory,
  retentionDays = 7,
  defaultBase = "main",
  protectedBranches = ["main", "master", "develop"],
  closedStates = CLOSED,
  now,
  runGit = (cwd, args) => execFileAsync("git", args, { cwd }),
}) {
  return {
    name: "git-cleanup",
    run: async ({ dryRun = false, now: runNow } = {}) => {
      const removed = [],
        skipped = [],
        errors = [],
        flagged = [];
      let tasks;
      try {
        tasks = await listTasks();
      } catch (error) {
        return { flagged, removed, skipped, errors: [{ message: error.message }] };
      }
      const effectiveNow = runNow ?? now ?? Date.now();
      const initialWorktreeOwners = new Map(),
        initialBranchOwners = new Map();
      const addOwners = (map, key, id) => map.set(key, [...(map.get(key) ?? []), id]);
      const removedWorktrees = new Set();
      for (const task of tasks) {
        for (const item of resources(task, "worktrees", "path"))
          addOwners(initialWorktreeOwners, resolve(item.path), task.id);
        for (const item of resources(task, "branches", "name"))
          addOwners(initialBranchOwners, item.name, task.id);
      }
      const ownership = async (kind, key) => {
        const fresh = await listTasks();
        const owners = fresh.filter((task) =>
          resources(task, kind, kind === "worktrees" ? "path" : "name").some((r) =>
            kind === "worktrees" ? resolve(r.path) === key : r.name === key,
          ),
        );
        if (owners.length > 1) return "ambiguous ownership";
        if (owners.some((task) => active(task, closedStates))) return "shared with active task";
        return null;
      };
      for (const task of tasks) {
        if (active(task, closedStates)) {
          for (const item of resources(task, "worktrees", "path"))
            skipped.push({ taskId: task.id, path: resolve(item.path), reason: "task active" });
          for (const item of resources(task, "branches", "name"))
            skipped.push({ taskId: task.id, name: item.name, reason: "task active" });
          continue;
        }
        for (const item of resources(task, "worktrees", "path")) {
          const path = resolve(item.path);
          const taskId = task.id,
            repo = item.repository ?? task.repository ?? directory;
          try {
            const initialOwners = initialWorktreeOwners.get(path) ?? [];
            if (initialOwners.length > 1) {
              skipped.push({ taskId, path, reason: "ambiguous ownership" });
              continue;
            }
            if (
              initialOwners.some((id) =>
                active(
                  tasks.find((t) => t.id === id),
                  closedStates,
                ),
              )
            ) {
              skipped.push({ taskId, path, reason: "shared with active task" });
              continue;
            }
            const latest = await getTask(taskId);
            if (!latest || active(latest, closedStates)) {
              skipped.push({ taskId, path, reason: "task reopened" });
              continue;
            }
            const closed = closedSince(latest);
            if (closed == null) {
              skipped.push({ taskId, path, reason: "missing closed timestamp" });
              continue;
            }
            if (effectiveNow - closed < retentionDays * DAY_MS) {
              skipped.push({ taskId, path, reason: "within retention period" });
              continue;
            }
            const ownerReason = await ownership("worktrees", path);
            if (ownerReason) {
              skipped.push({ taskId, path, reason: ownerReason });
              continue;
            }
            let listed;
            try {
              listed = parseWorktrees(
                await output(runGit, repo, ["worktree", "list", "--porcelain"]),
              );
            } catch (error) {
              skipped.push({ taskId, path, reason: "git safety check unavailable" });
              errors.push({ taskId, message: error.message });
              continue;
            }
            const entry = listed.find((w) => resolve(w.path) === path);
            if (!entry) {
              skipped.push({ taskId, path, reason: "already removed" });
              continue;
            }
            if (entry.locked) {
              skipped.push({ taskId, path, reason: "locked worktree" });
              continue;
            }
            if (
              entry.branch &&
              initialBranchOwners.has(entry.branch.replace(/^refs\/heads\//, "")) &&
              initialBranchOwners.get(entry.branch.replace(/^refs\/heads\//, "")).some((id) =>
                active(
                  tasks.find((t) => t.id === id),
                  closedStates,
                ),
              )
            ) {
              skipped.push({ taskId, path, reason: "shared with active task" });
              continue;
            }
            try {
              const dirty = await output(runGit, path, [
                "-C",
                path,
                "status",
                "--porcelain",
                "--untracked-files=all",
              ]);
              if (dirty.trim()) {
                skipped.push({ taskId, path, reason: "dirty worktree" });
                continue;
              }
            } catch (error) {
              skipped.push({ taskId, path, reason: "git safety check unavailable" });
              errors.push({ taskId, message: error.message });
              continue;
            }
            const check = await getTask(taskId);
            if (!check || active(check, closedStates)) {
              skipped.push({ taskId, path, reason: "task reopened" });
              continue;
            }
            const changedOwnership = await ownership("worktrees", path);
            if (changedOwnership) {
              skipped.push({ taskId, path, reason: changedOwnership });
              continue;
            }
            if (!dryRun) await output(runGit, repo, ["-C", repo, "worktree", "remove", "--", path]);
            removed.push({ taskId, type: "worktree", path, dryRun });
            removedWorktrees.add(path);
          } catch (error) {
            errors.push({ taskId, message: error.message });
          }
        }
        for (const item of resources(task, "branches", "name")) {
          const name = item.name,
            taskId = task.id,
            repo = item.repository ?? task.repository ?? directory,
            base = item.base ?? defaultBase;
          try {
            const owners = initialBranchOwners.get(name) ?? [];
            if (owners.length > 1) {
              skipped.push({ taskId, name, reason: "ambiguous ownership" });
              continue;
            }
            if (
              owners.some((id) =>
                active(
                  tasks.find((t) => t.id === id),
                  closedStates,
                ),
              )
            ) {
              skipped.push({ taskId, name, reason: "shared with active task" });
              continue;
            }
            const latest = await getTask(taskId);
            if (!latest || active(latest, closedStates)) {
              skipped.push({ taskId, name, reason: "task reopened" });
              continue;
            }
            const closed = closedSince(latest);
            if (closed == null) {
              skipped.push({ taskId, name, reason: "missing closed timestamp" });
              continue;
            }
            if (effectiveNow - closed < retentionDays * DAY_MS) {
              skipped.push({ taskId, name, reason: "within retention period" });
              continue;
            }
            const ownerReason = await ownership("branches", name);
            if (ownerReason) {
              skipped.push({ taskId, name, reason: ownerReason });
              continue;
            }
            if (!safeBranch(name)) {
              skipped.push({ taskId, name, reason: "invalid branch name" });
              continue;
            }
            let defaultHead = "";
            try {
              defaultHead = (
                await output(runGit, repo, [
                  "symbolic-ref",
                  "--quiet",
                  "--short",
                  "refs/remotes/origin/HEAD",
                ])
              )
                .trim()
                .replace(/^origin\//, "");
            } catch {}
            let head = "";
            try {
              head = (
                await output(runGit, repo, ["symbolic-ref", "--quiet", "--short", "HEAD"])
              ).trim();
            } catch {}
            if (protectedBranches.includes(name) || name === defaultHead || name === head) {
              skipped.push({ taskId, name, reason: "protected or default branch" });
              continue;
            }
            try {
              await output(runGit, repo, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`]);
            } catch {
              skipped.push({ taskId, name, reason: "already removed" });
              continue;
            }
            let listed;
            try {
              listed = parseWorktrees(
                await output(runGit, repo, ["worktree", "list", "--porcelain"]),
              );
            } catch (error) {
              skipped.push({ taskId, name, reason: "git safety check unavailable" });
              errors.push({ taskId, message: error.message });
              continue;
            }
            if (
              listed.some(
                (w) => !removedWorktrees.has(resolve(w.path)) && w.branch === `refs/heads/${name}`,
              ) ||
              head === name
            ) {
              skipped.push({ taskId, name, reason: "checked out elsewhere" });
              continue;
            }
            try {
              await output(runGit, repo, ["merge-base", "--is-ancestor", name, base]);
            } catch {
              let baseExists = true;
              try {
                await output(runGit, repo, [
                  "show-ref",
                  "--verify",
                  "--quiet",
                  `refs/heads/${base}`,
                ]);
              } catch {
                baseExists = false;
              }
              skipped.push({
                taskId,
                name,
                reason: baseExists ? "unmerged commits" : "base branch unavailable",
              });
              continue;
            }
            const check = await getTask(taskId);
            if (!check || active(check, closedStates)) {
              skipped.push({ taskId, name, reason: "task reopened" });
              continue;
            }
            const changedOwnership = await ownership("branches", name);
            if (changedOwnership) {
              skipped.push({ taskId, name, reason: changedOwnership });
              continue;
            }
            if (!dryRun) await output(runGit, repo, ["-C", repo, "branch", "-d", name]);
            removed.push({ taskId, type: "branch", name, base, dryRun });
          } catch (error) {
            errors.push({ taskId, message: error.message });
          }
        }
      }
      return { flagged, removed, skipped, errors };
    },
  };
}
