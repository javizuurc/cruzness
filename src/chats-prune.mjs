import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const CHAT_LIST_LIMIT = 1000;
export const DAY_MS = 86_400_000;

// Pinned sessions are always preserved. OpenCode v2.4.4 exposes no pinned
// flag in `session list --format json`, so the check is forward-compatible:
// anything without `pinned: true` is eligible once older than delete_days.
export function expiredSessionIds(sessions, deleteDays, now = Date.now()) {
  if (deleteDays == null) return [];
  const cutoff = now - deleteDays * DAY_MS;
  return sessions
    .filter(
      (session) =>
        typeof session?.id === "string" &&
        typeof session?.updated === "number" &&
        session.updated < cutoff &&
        session.pinned !== true,
    )
    .map((session) => session.id);
}

export async function listProjectSessions(
  directory,
  run = execFileAsync,
  maxCount = CHAT_LIST_LIMIT,
) {
  const { stdout } = await run(
    "opencode",
    ["session", "list", "--format", "json", "--max-count", String(maxCount)],
    { cwd: directory },
  );
  const sessions = JSON.parse(stdout);
  if (!Array.isArray(sessions)) {
    throw new TypeError("opencode session list must return a JSON array");
  }
  return sessions;
}

// Retention only: deletes sessions of this project older than deleteDays.
// It only shells out to `opencode session list/delete`, so the
// context-mode store is never touched.
export async function pruneChats({
  directory,
  deleteDays,
  now = Date.now(),
  listSessions,
  deleteSession,
  logger = console,
}) {
  if (deleteDays == null) return { disabled: true, examined: 0, pruned: 0 };
  const sessions = listSessions ? await listSessions() : await listProjectSessions(directory);
  const ids = expiredSessionIds(sessions, deleteDays, now);
  let pruned = 0;
  for (const id of ids) {
    try {
      if (deleteSession) {
        await deleteSession(id);
      } else {
        await execFileAsync("opencode", ["session", "delete", id], { cwd: directory });
      }
      pruned += 1;
    } catch (error) {
      logger.warn?.(`CruzNess could not delete session ${id}`, error);
    }
  }
  if (pruned > 0) {
    logger.info?.(`CruzNess pruned ${pruned} chat session(s) older than ${deleteDays} day(s)`);
  }
  return { disabled: false, examined: sessions.length, pruned };
}
