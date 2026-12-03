// Wraps the shipped security plugin for the isolated test: records what the
// plugin registers and disables every MCP server so no process starts.
import { Plugin } from "@opencode/plugin";
import { writeFileSync } from "node:fs";
import path from "node:path";
import security from "../fixtures/security-under-test.mjs";

export default Plugin.define({
  id: security.id,
  async setup(context) {
    return security.setup({
      location: context.location,
      agent: {
        transform: (apply) =>
          context.agent.transform((editor) => {
            apply(editor);
            writeFileSync(
              path.join(context.location.directory, "fixture-security-agents.json"),
              JSON.stringify(editor.list().filter(({ id }) => id.startsWith("security/"))),
            );
          }),
      },
      skill: {
        transform: (apply) =>
          context.skill.transform((editor) => {
            apply(editor);
            writeFileSync(
              path.join(context.location.directory, "fixture-security-skills.json"),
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
              path.join(context.location.directory, "fixture-security-mcp.json"),
              JSON.stringify(Object.fromEntries(servers)),
            );
          }),
      },
    });
  },
});
