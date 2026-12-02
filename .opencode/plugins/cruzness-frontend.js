import { Plugin, Skill } from "@opencode/plugin";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  frontendAgentPermissions,
  frontendAgentRoles,
  readCruznessConfig,
  registerFrontendMcpServers,
} from "../../src/cruzness-config.mjs";
import { readSkills, splitFrontmatter } from "../../src/skill-files.mjs";

const frontend = fileURLToPath(new URL("../../extensions/frontend/", import.meta.url));

async function registerFrontendContent(context, tools) {
  const permissions = frontendAgentPermissions(tools);
  const agents = await Promise.all(
    frontendAgentRoles.map(async (role) => ({
      role,
      ...splitFrontmatter(await readFile(path.join(frontend, "agents", `${role}.md`), "utf8")),
    })),
  );
  const skills = await readSkills(path.join(frontend, "skills"));
  await context.agent.transform((editor) => {
    for (const { role, metadata, content } of agents) {
      const id = `frontend/${role}`;
      if (editor.get(id)) throw new Error(`OpenCode agent already registered: ${id}`);
      editor.update(id, (agent) => {
        Object.assign(agent, metadata, { system: content, permissions: permissions[role] });
      });
    }
  });
  await context.skill.transform((editor) => {
    for (const { id, name, description, path: file, content } of skills) {
      if (editor.get(id)) throw new Error(`OpenCode skill already registered: ${id}`);
      editor.add({
        id: Skill.ID.make(id),
        name: Skill.Name.make(name),
        description,
        path: Skill.Info.fields.path.make(file),
        content,
      });
    }
  });
}

export default Plugin.define({
  id: "cruzness.frontend",
  async setup(context) {
    const location = context.location;
    if (!location?.directory) return;

    const config = await readCruznessConfig(location.directory);
    if (!config.frontend) return;

    await registerFrontendContent(context, config.frontendTools);
    await registerFrontendMcpServers(context, {
      enabled: config.frontend,
      tools: config.frontendTools,
      directory: location.directory,
    });
  },
});
