import { chatCheck } from "./maintenance/chats.mjs";
import { gitCleanupCheck } from "./maintenance/git-cleanup.mjs";
import { heartbeatCheck } from "./maintenance/heartbeats.mjs";

export function normalizeResult(name, result) {
  const flagged = result?.flagged ?? [],
    removed = result?.removed ?? [],
    skipped = result?.skipped ?? [],
    errors = result?.errors ?? [];
  return {
    name,
    flagged,
    removed,
    skipped,
    errors,
    counts: {
      flagged: flagged.length,
      removed: removed.length,
      skipped: skipped.length,
      errors: errors.length,
    },
  };
}
export function formatSummary(summary) {
  const lines = [];
  for (const check of summary.checks ?? []) {
    lines.push(
      `${check.name}: flagged ${check.counts.flagged}, removed ${check.counts.removed}, skipped ${check.counts.skipped}, failed ${check.counts.errors}`,
    );
    for (const item of check.flagged)
      lines.push(
        `  flagged ${item.taskId}: ${item.reason}${item.since == null ? "" : ` since ${new Date(item.since).toISOString()}`}`,
      );
    for (const item of check.removed)
      lines.push(
        `  ${item.dryRun ? "[dry-run] " : ""}removed ${item.type ?? "resource"} ${item.id ?? item.path ?? item.name ?? ""}`,
      );
    for (const item of check.skipped)
      lines.push(`  skipped${item.taskId ? ` ${item.taskId}` : ""}: ${item.reason}`);
    for (const item of check.errors)
      lines.push(
        `  error${item.taskId ? ` ${item.taskId}` : item.check ? ` ${item.check}` : ""}: ${item.message}`,
      );
  }
  return lines.join("\n");
}
export async function runMaintenance({
  checks,
  dryRun = false,
  now = Date.now(),
  logger = console,
  reporter,
  lock = { running: false },
}) {
  const startedAt = now;
  if (lock.running)
    return {
      startedAt,
      finishedAt: Date.now(),
      dryRun,
      overlap: true,
      flagged: [],
      removed: [],
      skipped: [],
      errors: [],
      checks: [],
    };
  lock.running = true;
  try {
    const results = await Promise.all(
      checks.map(async (check) => {
        try {
          return normalizeResult(check.name, await check.run({ dryRun, now }));
        } catch (error) {
          return normalizeResult(check.name, {
            errors: [{ check: check.name, message: error.message }],
          });
        }
      }),
    );
    const summary = {
      startedAt,
      finishedAt: Date.now(),
      dryRun,
      overlap: false,
      flagged: results.flatMap((r) => r.flagged),
      removed: results.flatMap((r) => r.removed),
      skipped: results.flatMap((r) => r.skipped),
      errors: results.flatMap((r) => r.errors),
      checks: results,
    };
    if (reporter) reporter(summary);
    else logger.info?.(formatSummary(summary));
    return summary;
  } finally {
    lock.running = false;
  }
}
export function createMaintenanceScheduler({
  checks,
  intervalMinutes = 60,
  runOnStartup = true,
  dryRun = false,
  logger = console,
  reporter,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
}) {
  const lock = { running: false };
  let interval, inFlight;
  const run = () => {
    if (inFlight) return inFlight;
    inFlight = runMaintenance({ checks, dryRun, logger, reporter, lock }).finally(() => {
      inFlight = undefined;
    });
    return inFlight;
  };
  return {
    run,
    start() {
      if (runOnStartup) void run().catch((error) => logger.warn?.("Maintenance run failed", error));
      if (!interval) {
        interval = setIntervalFn(() => {
          void run().catch((error) => logger.warn?.("Maintenance run failed", error));
        }, intervalMinutes * 60_000);
        interval?.unref?.();
      }
      return this;
    },
    async stop() {
      if (interval) clearIntervalFn(interval);
      interval = undefined;
      await inFlight;
    },
    isRunning: () => lock.running,
  };
}
export function startMaintenance({
  directory,
  maintenance = {},
  chats = {},
  taskSource,
  listSessions,
  deleteSession,
  runGit,
  logger = console,
  reporter,
}) {
  const listTasks = taskSource?.listTasks ?? (async () => []);
  const getTask = taskSource?.getTask ?? (async () => undefined);
  const closedStates = (
    maintenance.closed_states ?? ["closed", "completed", "done", "failed", "cancelled", "canceled"]
  ).map((state) => String(state).toLowerCase());
  const checks = [
    chatCheck({
      directory,
      deleteDays: chats.delete_days ?? chats.deleteDays,
      listSessions,
      deleteSession,
    }),
    heartbeatCheck({
      listTasks,
      timeoutMinutes: maintenance.heartbeat_timeout_minutes ?? 30,
      closedStates,
    }),
    gitCleanupCheck({
      listTasks,
      getTask,
      directory,
      runGit,
      retentionDays: maintenance.closed_retention_days ?? 7,
      defaultBase: maintenance.default_base ?? "main",
      protectedBranches: maintenance.protected_branches ?? ["main", "master", "develop"],
      closedStates,
    }),
  ];
  const scheduler = createMaintenanceScheduler({
    checks,
    intervalMinutes: maintenance.interval_minutes ?? 60,
    runOnStartup: maintenance.run_on_startup ?? true,
    dryRun: maintenance.dry_run ?? false,
    logger,
    reporter,
  });
  if (maintenance.enabled !== false) scheduler.start();
  return scheduler;
}
