import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expiredSessionIds, listProjectSessions, pruneChats } from "../chats-prune.mjs";

const execFileAsync = promisify(execFile);
export function chatCheck({ directory, deleteDays, now, listSessions, deleteSession }) {
  return {
    name: "chats",
    run: async ({ dryRun = false, now: runNow } = {}) => {
      const removed = [],
        skipped = [],
        errors = [];
      if (deleteDays == null)
        return { flagged: [], removed, skipped: [{ reason: "chat pruning disabled" }], errors };
      try {
        const sessions = listSessions ? await listSessions() : await listProjectSessions(directory);
        const effectiveNow = runNow ?? now ?? Date.now();
        const expired = new Set(expiredSessionIds(sessions, deleteDays, effectiveNow));
        for (const session of sessions) {
          if (session?.pinned === true) skipped.push({ id: session.id, reason: "pinned session" });
          else if (
            typeof session?.id !== "string" ||
            typeof session?.updated !== "number" ||
            !Number.isFinite(session.updated)
          )
            skipped.push({ id: session?.id, reason: "missing id or timestamp" });
          else if (!expired.has(session.id))
            skipped.push({ id: session.id, reason: "within retention period" });
        }
        await pruneChats({
          directory,
          deleteDays,
          now: effectiveNow,
          listSessions: async () => sessions,
          logger: {},
          deleteSession: async (id) => {
            if (dryRun) {
              removed.push({ type: "chat", id, dryRun: true });
              return;
            }
            try {
              if (deleteSession) await deleteSession(id);
              else await execFileAsync("opencode", ["session", "delete", id], { cwd: directory });
              removed.push({ type: "chat", id });
            } catch (error) {
              errors.push({ id, message: error.message });
              throw error;
            }
          },
        });
      } catch (error) {
        errors.push({ message: error.message });
      }
      return { flagged: [], removed, skipped, errors };
    },
  };
}
