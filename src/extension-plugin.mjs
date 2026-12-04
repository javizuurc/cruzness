import { readFile } from "node:fs/promises";
import path from "node:path";
import { readSkills, splitFrontmatter } from "./skill-files.mjs";

/** Register an extension package's agents and skills from its configured directory. */
export async function registerExtensionContent(context, options) {
  const { directory, name, roles, permissions, Skill } = options;
  const skillsDirectory = options.skillsDirectory ?? path.join(directory, "skills");
  const agents = await Promise.all(
    roles.map(async (role) => ({
      role,
      ...splitFrontmatter(await readFile(path.join(directory, "agents", `${role}.md`), "utf8")),
    })),
  );
  const skills = await readSkills(skillsDirectory);
  await context.agent.transform((editor) => {
    for (const { role, metadata, content } of agents) {
      const id = `${name}/${role}`;
      if (editor.get(id)) throw new Error(`OpenCode agent already registered: ${id}`);
      editor.update(id, (agent) => {
        Object.assign(agent, metadata, { system: content, permissions: permissions[role] });
      });
    }
  });
  await context.skill.transform((editor) => {
    for (const { id, name: skillName, description, path: file, content } of skills) {
      if (editor.get(id)) throw new Error(`OpenCode skill already registered: ${id}`);
      editor.add({
        id: Skill.ID.make(id),
        name: Skill.Name.make(skillName),
        description,
        path: Skill.Info.fields.path.make(file),
        content,
      });
    }
  });
}
