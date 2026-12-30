import ponytail from "@dietrichgebert/ponytail";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pruneChats } from "../src/chats-prune.mjs";
import { createTaskSource } from "../src/maintenance/tasks.mjs";
import { startMaintenance } from "../src/maintenance.mjs";
import { registerModelRouter } from "../src/model-router.mjs";
import { routerStatus } from "../src/router-tui.mjs";
import { registerExtensions, registerSkills } from "../src/extension-plugin.mjs";
import { filterRouterSkills, readSkills } from "../src/skill-files.mjs";
import { createTelemetryCapture } from "../src/telemetry/capture.mjs";
import { excludeAgents, registerBundledPlugins } from "../src/bundled-plugins.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
// Plugin.define and the Skill schema constructors are runtime identities in
// @opencode/plugin; importing it eagerly adds ~2.3 s to cold startup.
const Skill = {
  ID: { make: (value) => value },
  Name: { make: (value) => value },
  Info: { fields: { path: { make: (value) => value } } },
};
let contextModePromise;
const bundledPlugins = [
  {
    id: "context-mode",
    package: "context-mode",
    setup: (context) =>
      contextModePromise.then(({ default: contextMode }) => contextMode.setup(context)),
  },
  {
    id: "ponytail",
    package: "@dietrichgebert/ponytail",
    // fast investigates; it does not choose how to simplify an implementation.
    setup: (context) => ponytail.setup(excludeAgents(context, ["fast"])),
  },
];

export default {
  id: "cruzness",
  async setup(context) {
    // Start heavy imports now so they overlap with config/skills I/O.
    contextModePromise = import("context-mode");
    const configModule = import("../src/cruzness-config.mjs");
    const codebaseMemoryModule = import("../src/codebase-memory.mjs");
    const directory = context.location?.directory;
    const [, config, skills, codebaseMemory] = await Promise.all([
      configModule.then(({ registerCruznessMcpServers }) => registerCruznessMcpServers(context)),
      directory
        ? configModule.then(({ readCruznessConfig }) => readCruznessConfig(directory))
        : undefined,
      readSkills(path.join(root, "skills")),
      codebaseMemoryModule.then(({ registerCodebaseMemoryLifecycle }) =>
        registerCodebaseMemoryLifecycle(context, { directory }),
      ),
    ]);
    // Overlap heavy router and bundled-plugin imports with other startup I/O.
    if (config?.router.enabled) import("opencode-model-router/server.ts").catch(() => {});
    const modelRouterPromise = directory
      ? registerModelRouter(context, config.router, config.extensions)
      : undefined;
    modelRouterPromise?.catch(() => {});
    const [, cleanupBundledPlugins] = await Promise.all([
      registerSkills(context, filterRouterSkills(skills, config?.router.enabled), Skill, {
        skipExisting: true,
      }),
      directory ? registerBundledPlugins(context, bundledPlugins) : undefined,
    ]);

    if (!directory) return;
    await context.rpc.register(routerStatus, {
      async statusOptions() {
        if (!config.router.enabled) return { enabled: false };
        const { parseOptions } = await import("opencode-model-router/src/tui/status-model.ts");
        const { options, notices } = parseOptions(config.router.tui);
        for (const notice of notices) console.warn(notice);
        return options;
      },
    });
    const telemetry = createTelemetryCapture({
      directory,
      level: config.chats.telemetry,
      retentionDays: config.chats.telemetry_days,
    });
    let stopModelUsage;
    if (telemetry) {
      await Promise.all([
        context.session.hook("context", (event) =>
          telemetry.recordToolInventory(event).catch((error) => {
            console.warn("CruzNess could not record telemetry inventory", error);
          }),
        ),
        context.tool.hook("execute.before", (event) => telemetry.beginToolCall(event)),
        context.tool.hook("execute.after", (event) =>
          telemetry.recordToolUsage(event).catch((error) => {
            console.warn("CruzNess could not record telemetry", error);
          }),
        ),
      ]);
      if (context.event?.subscribe) {
        const abort = new AbortController();
        stopModelUsage = () => abort.abort();
        const stream = context.event.subscribe({
          types: [
            "session.step.ended",
            "session.step.failed",
            "session.usage.recorded",
            "session.execution.started",
            "session.execution.succeeded",
            "session.execution.failed",
            "session.execution.interrupted",
            "session.retry.scheduled",
          ],
          signal: abort.signal,
        });
        (async () => {
          for await (const event of stream) {
            try {
              await telemetry.recordModelUsage(event);
              await telemetry.recordOutcome(event);
            } catch (error) {
              if (!abort.signal.aborted) {
                console.warn("CruzNess could not record telemetry usage", error);
              }
            }
          }
        })().catch((error) => {
          if (!abort.signal.aborted) {
            console.warn("CruzNess could not subscribe to telemetry usage", error);
          }
        });
      }
      telemetry.prune().catch((error) => {
        console.warn("CruzNess could not prune telemetry", error);
      });
    }
    // Retention only: old sessions of this project, never pinned, never the
    // context-mode store. Best effort so a prune failure never breaks load.
    pruneChats({ directory, deleteDays: config.chats.delete_days }).catch((error) => {
      console.warn("CruzNess could not prune old chats", error);
    });
    const maintenance = startMaintenance({
      directory,
      maintenance: config.maintenance,
      chats: config.chats,
      taskSource: createTaskSource({ directory, tasksFile: config.maintenance.tasks_file }),
    });
    await registerExtensions(context, config.extensions, Skill);
    const cleanupModelRouter = await modelRouterPromise;
    return async () => {
      await maintenance?.stop();
      stopModelUsage?.();
      await telemetry?.close();
      const telemetryStats = telemetry?.stats();
      if (telemetryStats?.dropped) {
        console.warn(
          `CruzNess dropped ${telemetryStats.dropped} telemetry records (storage budget reached)`,
        );
      }
      await cleanupModelRouter?.();
      await cleanupBundledPlugins?.();
      const stats = codebaseMemory.stats;
      if (stats.connectionErrors || stats.indexFailed || stats.coverageGaps) {
        console.warn(
          `CruzNess Codebase Memory: ${stats.indexSucceeded} indexed, ${stats.indexFailed} failed, ` +
            `${stats.connectionErrors} connection errors, ${stats.coverageGaps} coverage gaps`,
        );
      }
    };
  },
};
