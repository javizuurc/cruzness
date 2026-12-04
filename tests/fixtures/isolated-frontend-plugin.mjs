// Exercises the frontend extension package for the isolated test: records what
// the package registers and disables every MCP server so no process starts.
// Self-contained: the legacy project-local adapter was removed so the npm
// package stays the only "cruzness" plugin id.
import { Plugin, Skill } from "@opencode/plugin";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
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
    const skillIds = new Set(
      Object.keys(
        JSON.parse(
          readFileSync(
            path.join(location.directory, "extensions/frontend/skills-lock.json"),
            "utf8",
          ),
        ).skills,
      ),
    );
    const recording = {
      location,
      agent: {
        transform: (apply) =>
          context.agent.transform((editor) => {
            apply(editor);
            writeFileSync(
              path.join(location.directory, "fixture-agents.json"),
              JSON.stringify(editor.list().filter(({ id }) => id.startsWith("frontend/"))),
            );
          }),
      },
      skill: {
        transform: (apply) =>
          context.skill.transform((editor) => {
            apply(editor);
            writeFileSync(
              path.join(location.directory, "fixture-skills.json"),
              JSON.stringify(
                editor
                  .list()
                  .map(({ id }) => String(id))
                  .filter((id) => [...skillIds].some((skillId) => id.endsWith(skillId))),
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
              path.join(location.directory, "fixture-mcp.json"),
              JSON.stringify(Object.fromEntries(servers)),
            );
          }),
      },
    };
    const skillsDirectory = await prepareExtensionSkills({
      projectDirectory: location.directory,
      extensionDirectory: frontend,
      extension: "frontend",
      enabled: config.frontend,
    });
    if (!config.frontend) return;

    await registerFrontendMcpServers(recording, {
      enabled: config.frontend,
      tools: config.frontendTools,
      directory: location.directory,
    });
    await registerExtensionContent(recording, {
      directory: frontend,
      name: "frontend",
      roles: frontendAgentRoles,
      permissions: frontendAgentPermissions(config.frontendTools),
      skillsDirectory,
      Skill,
    });
  },
});
