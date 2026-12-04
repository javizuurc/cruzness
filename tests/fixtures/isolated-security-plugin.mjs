// Exercises the security extension package for the isolated test: records what
// the package registers and disables every MCP server so no process starts.
// Self-contained: the legacy project-local adapter was removed so the npm
// package stays the only "cruzness" plugin id.
import { Plugin, Skill } from "@opencode/plugin";
import { writeFileSync } from "node:fs";
import path from "node:path";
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

    const recording = {
      location,
      agent: {
        transform: (apply) =>
          context.agent.transform((editor) => {
            apply(editor);
            writeFileSync(
              path.join(location.directory, "fixture-security-agents.json"),
              JSON.stringify(editor.list().filter(({ id }) => id.startsWith("security/"))),
            );
          }),
      },
      skill: {
        transform: (apply) =>
          context.skill.transform((editor) => {
            apply(editor);
            writeFileSync(
              path.join(location.directory, "fixture-security-skills.json"),
              JSON.stringify(
                editor
                  .list()
                  .map(({ id }) => String(id))
                  .filter((id) => id === "threat-model"),
              ),
            );
          }),
      },
      mcp: {
        transform: (apply) =>
          context.mcp.transform((editor) => {
            const servers = new Map();
            apply({
              list: () => editor.list(),
              set: (name, config) => {
                servers.set(name, config);
                editor.set(name, { ...config, disabled: true });
              },
            });
            writeFileSync(
              path.join(location.directory, "fixture-security-mcp.json"),
              JSON.stringify(Object.fromEntries(servers)),
            );
          }),
      },
    };
    await registerSecurityMcpServers(recording, {
      enabled: config.security,
      tools: config.securityTools,
    });
    await registerExtensionContent(recording, {
      directory: security,
      name: "security",
      roles: securityAgentRoles,
      permissions: securityAgentPermissions(config.securityTools),
      Skill,
    });
  },
});
