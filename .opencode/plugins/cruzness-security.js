import { Plugin, Skill } from "@opencode/plugin";
import { fileURLToPath } from "node:url";
import {
  readCruznessConfig,
  registerSecurityMcpServers,
  securityAgentPermissions,
  securityAgentRoles,
} from "../../src/cruzness-config.mjs";
import { registerExtensionContent } from "../../src/extension-plugin.mjs";

const security = fileURLToPath(new URL("../../extensions/security/", import.meta.url));

export default Plugin.define({
  id: "cruzness.security",
  async setup(context) {
    const location = context.location;
    if (!location?.directory) return;

    const config = await readCruznessConfig(location.directory);
    if (!config.security) return;

    await registerSecurityMcpServers(context, {
      enabled: config.security,
      tools: config.securityTools,
    });
    await registerExtensionContent(context, {
      directory: security,
      name: "security",
      roles: securityAgentRoles,
      permissions: securityAgentPermissions(config.securityTools),
      Skill,
    });
  },
});
