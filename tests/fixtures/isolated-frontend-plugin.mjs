// Wraps the shipped frontend plugin for the isolated test: records what the
// plugin registers and disables every MCP server so no process starts.
import { Plugin } from "@opencode/plugin";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import frontend from "../fixtures/frontend-under-test.mjs";

export default Plugin.define({
  id: frontend.id,
  async setup(context) {
    const skillIds = new Set(
      Object.keys(
        JSON.parse(
          readFileSync(
            path.join(context.location.directory, "extensions/frontend/skills-lock.json"),
            "utf8",
          ),
        ).skills,
      ),
    );
    return frontend.setup({
      location: context.location,
      agent: {
        transform: (apply) =>
          context.agent.transform((editor) => {
            apply(editor);
            writeFileSync(
              path.join(context.location.directory, "fixture-agents.json"),
              JSON.stringify(editor.list().filter(({ id }) => id.startsWith("frontend/"))),
            );
          }),
      },
      skill: {
        transform: (apply) =>
          context.skill.transform((editor) => {
            apply(editor);
            writeFileSync(
              path.join(context.location.directory, "fixture-skills.json"),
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
              path.join(context.location.directory, "fixture-mcp.json"),
              JSON.stringify(Object.fromEntries(servers)),
            );
          }),
      },
    });
  },
});
