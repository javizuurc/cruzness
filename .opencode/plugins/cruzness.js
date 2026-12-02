import { Plugin, Skill } from "@opencode/plugin";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { registerCruznessMcpServers } from "../../src/cruzness-config.mjs";
import { readSkills } from "../../src/skill-files.mjs";

const skillsDirectory = fileURLToPath(new URL("../../skills/", import.meta.url));

async function registerBaseSkills(context) {
  const skills = await readSkills(skillsDirectory);
  await context.skill.transform((editor) => {
    for (const skill of skills) {
      // The environment already provides this ID; registering it again fails the load.
      if (editor.get(skill.id)) continue;
      editor.add({
        id: Skill.ID.make(skill.id),
        name: Skill.Name.make(skill.name),
        description: skill.description,
        path: Skill.Info.fields.path.make(path.join(skillsDirectory, skill.id, "SKILL.md")),
        content: skill.content,
      });
    }
  });
}

export default Plugin.define({
  id: "cruzness",
  async setup(context) {
    await registerCruznessMcpServers(context);
    await registerBaseSkills(context);
  },
});
