import { Plugin, Skill } from "@opencode/plugin";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  readProjectGitHubToken,
  readCruznessConfig,
  registerCruznessMcpServers,
} from "../src/cruzness-config.mjs";
import { pruneChats } from "../src/chats-prune.mjs";
import { registerModelRouter } from "../src/model-router.mjs";
import { routerStatus } from "../src/router-tui.mjs";
import { registerExtensions, registerSkills } from "../src/extension-plugin.mjs";
import { readSkills } from "../src/skill-files.mjs";
import { taskCompletionPreferences } from "../src/task-completion.mjs";
import { recordToolInventory } from "../src/tool-inventory.mjs";
import { beginToolCall, recordToolUsage } from "../src/tool-usage.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

export default Plugin.define({
  id: "cruzness",
  async setup(context) {
    const directory = context.location?.directory;
    const githubToken = await readProjectGitHubToken(directory);
    await registerCruznessMcpServers(context, { GITHUB_PERSONAL_ACCESS_TOKEN: githubToken });
    await registerSkills(context, await readSkills(path.join(root, "skills")), Skill, {
      skipExisting: true,
    });

    if (!directory) return;
    await context.rpc.register(taskCompletionPreferences, {
      async taskComplete() {
        const config = await readCruznessConfig(directory);
        return { enabled: config.chats.notifications };
      },
    });
    const config = await readCruznessConfig(directory);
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
    return registerModelRouter(context, config.router);
  },
});
