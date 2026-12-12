import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const SESSION_LIST_PAGE_SIZE = 200;
const MAX_PAGES = 500;
export const DAY_MS = 86_400_000;

// Pinned sessions are always preserved. Verified against OpenCode v2.4.4:
// no pin state exists in `session list --format json`, the `session.list`
// API, the session_v2 table, or the kv store (no pin/unpin command either),
// so today every age-eligible session is prunable. The `pinned !== true`
// check is forward-compatible: the moment OpenCode surfaces pins, they are
// honored without a code change.
export function expiredSessionIds(sessions, deleteDays, now = Date.now()) {
  if (deleteDays == null) return [];
  const cutoff = now - deleteDays * DAY_MS;
  const ids = [];
  for (const session of sessions) {
    if (
      typeof session?.id === "string" &&
      typeof session.updated === "number" &&
      session.updated < cutoff &&
      session.pinned !== true
    ) {
      ids.push(session.id);
    }
  }
  return ids;
}

// Enumerates the full session history through the paginated `session.list`
// API, following cursor.next until exhausted. `session list --max-count`
// only returns the N most recent sessions, so a single page can never prove
// that no older expired session exists.
export async function listProjectSessions(
  directory,
  run = execFileAsync,
  pageSize = SESSION_LIST_PAGE_SIZE,
) {
  const sessions = [];
  let cursor;
  for (let page = 0; page < MAX_PAGES; page++) {
    const args = [
      "api",
      "session.list",
      "--param",
      `directory=${directory}`,
      "--param",
      `limit=${pageSize}`,
    ];
    if (cursor) args.push("--param", `cursor=${cursor}`);
    const { stdout } = await run("opencode", args, { cwd: directory });
    const payload = JSON.parse(stdout);
    const data = Array.isArray(payload) ? payload : payload?.data;
    if (!Array.isArray(data)) {
      throw new TypeError("opencode session.list must return a data array");
    }
    for (const session of data) {
      sessions.push({
        id: session?.id,
        updated: session?.time?.updated ?? session?.updated,
        pinned: session?.pinned === true,
      });
    }
    cursor = Array.isArray(payload) ? undefined : payload?.cursor?.next;
    if (!cursor) break;
  }
  return sessions;
}

// Retention only: deletes sessions of this project older than deleteDays.
// It only shells out to `opencode api session.list` / `session delete`, so
// the context-mode store is never touched.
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
