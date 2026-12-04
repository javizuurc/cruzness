import { Plugin, Skill } from "@opencode/plugin";
import { fileURLToPath } from "node:url";
import {
  frontendAgentPermissions,
  frontendAgentRoles,
  readCruznessConfig,
  registerFrontendMcpServers,
} from "../../src/cruzness-config.mjs";
import { registerExtensionContent } from "../../src/extension-plugin.mjs";
import { prepareExtensionSkills } from "../../src/extension-skill-cache.mjs";

const frontend = fileURLToPath(new URL("../../extensions/frontend/", import.meta.url));

export default Plugin.define({
  id: "cruzness.frontend",
  async setup(context) {
    const location = context.location;
    if (!location?.directory) return;

    const config = await readCruznessConfig(location.directory);
    const skillsDirectory = await prepareExtensionSkills({
      projectDirectory: location.directory,
      extensionDirectory: frontend,
      extension: "frontend",
      enabled: config.frontend,
    });
    if (!config.frontend) return;

    await registerFrontendMcpServers(context, {
      enabled: config.frontend,
      tools: config.frontendTools,
      directory: location.directory,
    });
    await registerExtensionContent(context, {
      directory: frontend,
      name: "frontend",
      roles: frontendAgentRoles,
      permissions: frontendAgentPermissions(config.frontendTools),
      skillsDirectory,
      Skill,
    });
  },
});
