import { Plugin, Skill } from "@opencode/plugin";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  deployAgentPermissions,
  deployAgentRoles,
  frontendAgentPermissions,
  frontendAgentRoles,
  readProjectGitHubToken,
  readCruznessConfig,
  registerCruznessMcpServers,
  registerDeployMcpServers,
  registerFrontendMcpServers,
  registerSecurityMcpServers,
  securityAgentPermissions,
  securityAgentRoles,
} from "../src/cruzness-config.mjs";
import { pruneChats } from "../src/chats-prune.mjs";
import { registerExtensionContent } from "../src/extension-plugin.mjs";
import { prepareExtensionSkills } from "../src/extension-skill-cache.mjs";
import { readSkills } from "../src/skill-files.mjs";
import { taskCompletionPreferences } from "./task-completion.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

async function registerBaseSkills(context) {
  const skills = await readSkills(path.join(root, "skills"));
  await context.skill.transform((editor) => {
    for (const skill of skills) {
      if (editor.get(skill.id)) continue;
      editor.add({
        id: Skill.ID.make(skill.id),
        name: Skill.Name.make(skill.name),
        description: skill.description,
        path: Skill.Info.fields.path.make(skill.path),
        content: skill.content,
      });
    }
  });
}

export default Plugin.define({
  id: "cruzness",
  async setup(context) {
    const directory = context.location?.directory;
    const githubToken = await readProjectGitHubToken(directory);
    await registerCruznessMcpServers(context, {
      ...process.env,
      ...(githubToken ? { GITHUB_PERSONAL_ACCESS_TOKEN: githubToken } : {}),
    });
    await registerBaseSkills(context);

    if (!directory) return;
    await context.rpc.register(taskCompletionPreferences, {
      async taskComplete() {
        const config = await readCruznessConfig(directory);
        return { enabled: config.chats.notifications };
      },
    });
    const config = await readCruznessConfig(directory);
    // Retention only: old sessions of this project, never pinned, never the
    // context-mode store. Best effort so a prune failure never breaks load.
    pruneChats({ directory, deleteDays: config.chats.delete_days }).catch((error) => {
      console.warn("CruzNess could not prune old chats", error);
    });
    const frontendDirectory = path.join(root, "extensions", "frontend");
    const frontendSkillsDirectory = await prepareExtensionSkills({
      projectDirectory: directory,
      extensionDirectory: frontendDirectory,
      extension: "frontend",
      enabled: config.frontend,
    });

    if (config.frontend) {
      await registerFrontendMcpServers(context, {
        enabled: true,
        tools: config.frontendTools,
        directory,
      });
      await registerExtensionContent(context, {
        directory: frontendDirectory,
        name: "frontend",
        roles: frontendAgentRoles,
        permissions: frontendAgentPermissions(config.frontendTools),
        skillsDirectory: frontendSkillsDirectory,
        Skill,
      });
    }

    const securityDirectory = path.join(root, "extensions", "security");
    const securitySkillsDirectory = await prepareExtensionSkills({
      projectDirectory: directory,
      extensionDirectory: securityDirectory,
      extension: "security",
      enabled: config.security,
    });

    if (config.security) {
      await registerSecurityMcpServers(context, {
        enabled: true,
        tools: config.securityTools,
      });
      await registerExtensionContent({
        directory: securityDirectory,
        name: "security",
        roles: securityAgentRoles,
        permissions: securityAgentPermissions(config.securityTools),
        Skill,
      });
      if (securitySkillsDirectory) {
        await registerExtensionContent(context, {
          directory: securityDirectory,
          name: "security",
          roles: [],
          permissions: {},
          skillsDirectory: securitySkillsDirectory,
          Skill,
        });
      }
    }

    const deployDirectory = path.join(root, "extensions", "deploy");
    const deploySkillsDirectory = await prepareExtensionSkills({
      projectDirectory: directory,
      extensionDirectory: deployDirectory,
      extension: "deploy",
      enabled: config.deploy,
    });

    if (config.deploy) {
      await registerDeployMcpServers(context, {
        enabled: true,
        tools: config.deployTools,
      });
      await registerExtensionContent(context, {
        directory: deployDirectory,
        name: "deploy",
        roles: deployAgentRoles,
        permissions: deployAgentPermissions(config.deployTools),
        Skill,
      });
      if (deploySkillsDirectory) {
        await registerExtensionContent(context, {
          directory: deployDirectory,
          name: "deploy",
          roles: [],
          permissions: {},
          skillsDirectory: deploySkillsDirectory,
          Skill,
        });
      }
    }
  },
});
