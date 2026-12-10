import { readFile } from "node:fs/promises";
import path from "node:path";
import { readSkills, splitFrontmatter } from "./skill-files.mjs";
import { loadExtensionPackages } from "./extensions.mjs";
import { prepareExtensionSkills } from "./extension-skill-cache.mjs";

export async function registerExtensions(context, settings, Skill) {
  for (const extension of await loadExtensionPackages()) {
    const { directory, name } = extension;
    const { enabled, servers } = settings[name];
    const skillsDirectory = await prepareExtensionSkills({
      projectDirectory: context.location.directory,
      extensionDirectory: directory,
      extension: name,
      enabled,
    });
    if (!enabled) continue;

    await extension.registerMcpServers(context, { servers, directory: context.location.directory });
    await registerExtensionContent(
      context,
      extension,
      extension.agentPermissions(servers),
      Skill,
      skillsDirectory,
    );
  }
}

async function registerExtensionContent(context, extension, permissions, Skill, skillsDirectory) {
  const { directory, name, roles } = extension;
  const agents = await Promise.all(
    roles.map(async (role) => ({
      role,
      ...splitFrontmatter(await readFile(path.join(directory, "agents", `${role}.md`), "utf8")),
    })),
  );
  const skills = await readSkills(path.join(directory, "skills"), { optional: true });
  if (skillsDirectory) skills.push(...(await readSkills(skillsDirectory)));
  await context.agent.transform((editor) => {
    for (const { role, metadata, content } of agents) {
      const id = `${name}/${role}`;
      if (editor.get(id)) throw new Error(`OpenCode agent already registered: ${id}`);
      editor.update(id, (agent) => {
        Object.assign(agent, metadata, { system: content, permissions: permissions[role] });
      });
    }
  });
  await registerSkills(context, skills, Skill);
}

export async function registerSkills(context, skills, Skill, { skipExisting = false } = {}) {
  if (!skills.length) return;
  await context.skill.transform((editor) => {
    for (const { id, name: skillName, description, path: file, content } of skills) {
      if (editor.get(id)) {
        if (skipExisting) continue;
        throw new Error(`OpenCode skill already registered: ${id}`);
      }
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
