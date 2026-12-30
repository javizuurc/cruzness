import { Plugin, Skill } from "@opencode/plugin";
import contextMode from "context-mode";
import ponytail from "@dietrichgebert/ponytail";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readCruznessConfig, registerCruznessMcpServers } from "../src/cruzness-config.mjs";
import { registerCodebaseMemoryLifecycle } from "../src/codebase-memory.mjs";
import { pruneChats } from "../src/chats-prune.mjs";
import { registerModelRouter } from "../src/model-router.mjs";
import { routerStatus } from "../src/router-tui.mjs";
import { registerExtensions, registerSkills } from "../src/extension-plugin.mjs";
import { filterRouterSkills, readSkills } from "../src/skill-files.mjs";
import { taskCompletionPreferences } from "../src/task-completion.mjs";
import { createTelemetryCapture } from "../src/telemetry/capture.mjs";
import { excludeAgents, registerBundledPlugins } from "../src/bundled-plugins.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const bundledPlugins = [
  { id: "context-mode", package: "context-mode", setup: (context) => contextMode.setup(context) },
  {
    id: "ponytail",
    package: "@dietrichgebert/ponytail",
    // fast investigates; it does not choose how to simplify an implementation.
    setup: (context) => ponytail.setup(excludeAgents(context, ["fast"])),
  },
];

export default Plugin.define({
  id: "cruzness",
  async setup(context) {
    const directory = context.location?.directory;
    await registerCruznessMcpServers(context);
    const codebaseMemory = registerCodebaseMemoryLifecycle(context, { directory });
    const config = directory ? await readCruznessConfig(directory) : undefined;
    const skills = await readSkills(path.join(root, "skills"));
    await registerSkills(context, filterRouterSkills(skills, config?.router.enabled), Skill, {
      skipExisting: true,
    });

    if (!directory) return;
    const cleanupBundledPlugins = await registerBundledPlugins(context, bundledPlugins);
    await context.rpc.register(taskCompletionPreferences, {
      async taskComplete() {
        const config = await readCruznessConfig(directory);
        return { enabled: config.chats.notifications };
      },
    });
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
      await context.session.hook("context", (event) =>
        telemetry.recordToolInventory(event).catch((error) => {
          console.warn("CruzNess could not record telemetry inventory", error);
        }),
      );
      await context.tool.hook("execute.before", (event) => telemetry.beginToolCall(event));
      await context.tool.hook("execute.after", (event) =>
        telemetry.recordToolUsage(event).catch((error) => {
          console.warn("CruzNess could not record telemetry", error);
        }),
      );
      if (context.event?.subscribe) {
        const abort = new AbortController();
        stopModelUsage = () => abort.abort();
        const stream = context.event.subscribe({
          types: ["session.step.ended", "session.step.failed", "session.usage.recorded"],
          signal: abort.signal,
        });
        (async () => {
          for await (const event of stream) {
            try {
              await telemetry.recordModelUsage(event);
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
    await registerExtensions(context, config.extensions, Skill);
    const cleanupModelRouter = await registerModelRouter(context, config.router, config.extensions);
    return async () => {
      stopModelUsage?.();
      await telemetry?.close();
      const telemetryStats = telemetry?.stats();
      if (telemetryStats?.dropped) {
        console.warn(
          `CruzNess dropped ${telemetryStats.dropped} telemetry records (storage budget reached)`,
        );
      }
      await cleanupModelRouter?.();
      await cleanupBundledPlugins();
      const stats = codebaseMemory.stats;
      if (stats.connectionErrors || stats.indexFailed || stats.coverageGaps) {
        console.warn(
          `CruzNess Codebase Memory: ${stats.indexSucceeded} indexed, ${stats.indexFailed} failed, ` +
            `${stats.connectionErrors} connection errors, ${stats.coverageGaps} coverage gaps`,
        );
      }
    };
  },
});
