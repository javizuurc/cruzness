import { Plugin, Skill } from "@opencode/plugin";
import contextMode from "context-mode";
import ponytail from "@dietrichgebert/ponytail";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readCruznessConfig, registerCruznessMcpServers } from "../src/cruzness-config.mjs";
import { pruneChats } from "../src/chats-prune.mjs";
import { registerModelRouter } from "../src/model-router.mjs";
import { routerStatus } from "../src/router-tui.mjs";
import { registerExtensions, registerSkills } from "../src/extension-plugin.mjs";
import { filterRouterSkills, readSkills } from "../src/skill-files.mjs";
import { taskCompletionPreferences } from "../src/task-completion.mjs";
import { recordToolInventory } from "../src/tool-inventory.mjs";
import { excludeAgents, registerBundledPlugins } from "../src/bundled-plugins.mjs";
import { beginToolCall, recordToolUsage } from "../src/tool-usage.mjs";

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
    await context.session.hook("context", (event) =>
      recordToolInventory(event).catch((error) => {
        console.warn("CruzNess could not record tool inventory", error);
      }),
    );
    await context.tool.hook("execute.before", beginToolCall);
    await context.tool.hook("execute.after", (event) =>
      recordToolUsage(event).catch((error) => {
        console.warn("CruzNess could not record tool usage", error);
      }),
    );
    // Retention only: old sessions of this project, never pinned, never the
    // context-mode store. Best effort so a prune failure never breaks load.
    pruneChats({ directory, deleteDays: config.chats.delete_days }).catch((error) => {
      console.warn("CruzNess could not prune old chats", error);
    });
    await registerExtensions(context, config.extensions, Skill);
    const cleanupModelRouter = await registerModelRouter(context, config.router, config.extensions);
    return async () => {
      await cleanupModelRouter?.();
      await cleanupBundledPlugins();
    };
  },
});
