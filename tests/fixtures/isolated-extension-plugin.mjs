// Records the isolated extension's registrations without starting MCP processes.
import { Plugin, Skill } from "@opencode/plugin";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { readCruznessConfig } from "../../src/cruzness-config.mjs";
import { registerExtensions } from "../../src/extension-plugin.mjs";

export default Plugin.define({
  id: "cruzness.extension-fixture",
  async setup(context) {
    const location = context.location;
    if (!location?.directory) return;

    const config = await readCruznessConfig(location.directory);
    const [name] = Object.keys(config.extensions);
    const record = (file, value) =>
      writeFileSync(path.join(location.directory, `fixture-${file}.json`), JSON.stringify(value));
    const recording = {
      location,
      agent: {
        transform: (apply) =>
          context.agent.transform((editor) => {
            apply(editor);
            record(
              "agents",
              editor.list().filter(({ id }) => id.startsWith(`${name}/`)),
            );
          }),
      },
      skill: {
        transform: (apply) =>
          context.skill.transform((editor) => {
            const ids = [];
            apply({
              get: (id) => editor.get(id),
              add: (skill) => {
                editor.add(skill);
                ids.push(String(skill.id));
              },
            });
            record("skills", ids);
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
            record("mcp", Object.fromEntries(servers));
          }),
      },
    };
    await registerExtensions(recording, config.extensions, Skill);
  },
});
