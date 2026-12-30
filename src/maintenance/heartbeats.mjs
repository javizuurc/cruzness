const DEFAULT_CLOSED = ["closed", "completed", "done", "failed", "cancelled", "canceled"];
export const timestamp = (value) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export function overdueHeartbeats(
  tasks,
  timeoutMinutes,
  now = Date.now(),
  closedStates = DEFAULT_CLOSED,
) {
  const flagged = [];
  const skipped = [];
  for (const task of tasks) {
    if (
      closedStates.some(
        (state) => String(state).toLowerCase() === String(task?.status ?? "").toLowerCase(),
      )
    )
      continue;
    const heartbeat = timestamp(task?.lastHeartbeat);
    const started = timestamp(task?.startedAt);
    const since = heartbeat ?? started;
    if (since == null) {
      skipped.push({ taskId: task?.id, reason: "no heartbeat or start time" });
      continue;
    }
    const missing = heartbeat == null;
    const ageMs = now - since;
    if (ageMs >= timeoutMinutes * 60_000) {
      flagged.push({
        taskId: task.id,
        reason: missing ? "missing heartbeat" : "overdue heartbeat",
        since,
        ageMs,
      });
    }
  }
  return { flagged, skipped };
}

export function heartbeatCheck({ listTasks, timeoutMinutes = 30, closedStates, now }) {
  return {
    name: "heartbeats",
    run: async ({ now: runNow } = {}) => {
      try {
        const tasks = await listTasks();
        return {
          ...overdueHeartbeats(tasks, timeoutMinutes, runNow ?? now ?? Date.now(), closedStates),
          removed: [],
          errors: [],
        };
      } catch (error) {
        return { flagged: [], removed: [], skipped: [], errors: [{ message: error.message }] };
      }
    },
  };
}
