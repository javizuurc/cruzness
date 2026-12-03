import { Plugin, Skill } from "@opencode/plugin";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  frontendAgentPermissions,
  frontendAgentRoles,
  readCruznessConfig,
  registerCruznessMcpServers,
  registerFrontendMcpServers,
  registerSecurityMcpServers,
  securityAgentPermissions,
  securityAgentRoles,
} from "../src/cruzness-config.mjs";
import { registerExtensionContent } from "../src/extension-plugin.mjs";
import { readSkills } from "../src/skill-files.mjs";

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
    await registerCruznessMcpServers(context);
    await registerBaseSkills(context);

    const directory = context.location?.directory;
    if (!directory) return;
    const config = await readCruznessConfig(directory);

    if (config.frontend) {
      await registerFrontendMcpServers(context, {
        enabled: true,
        tools: config.frontendTools,
        directory,
      });
      await registerExtensionContent(context, {
        directory: path.join(root, "extensions", "frontend"),
        name: "frontend",
        roles: frontendAgentRoles,
        permissions: frontendAgentPermissions(config.frontendTools),
        Skill,
      });
    }

    if (config.security) {
      await registerSecurityMcpServers(context, {
        enabled: true,
        tools: config.securityTools,
      });
      await registerExtensionContent(context, {
        directory: path.join(root, "extensions", "security"),
        name: "security",
        roles: securityAgentRoles,
        permissions: securityAgentPermissions(config.securityTools),
        Skill,
      });
    }
  },
});
