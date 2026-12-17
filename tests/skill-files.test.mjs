import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { filterRouterSkills, readSkills, splitFrontmatter } from "../src/skill-files.mjs";

const skillsDirectory = fileURLToPath(new URL("../skills/", import.meta.url));

describe("skill files", () => {
  it("splits YAML frontmatter from the skill body", () => {
    const markdown = "---\r\nname: demo\r\ndescription: does things\r\n---\r\n\r\n# Body\r\n";
    assert.deepEqual(splitFrontmatter(markdown), {
      metadata: { name: "demo", description: "does things" },
      content: "# Body\r\n",
    });
    assert.deepEqual(splitFrontmatter("# No frontmatter\n"), {
      metadata: {},
      content: "# No frontmatter\n",
    });
  });

  it("reads the base skills sorted with name, description and body", async () => {
    const skills = await readSkills(skillsDirectory);
    const ids = skills.map((skill) => skill.id);
    assert.deepEqual(ids, [...ids].sort());
    assert.ok(ids.includes("find-skills"));
    for (const skill of skills) {
      assert.ok(skill.name.length > 0, `${skill.id} declares a name`);
      assert.ok(skill.description.length > 0, `${skill.id} declares a description`);
      assert.ok(skill.content.length > 0, `${skill.id} has a body`);
      assert.equal(skill.path, path.join(skillsDirectory, skill.id, "SKILL.md"));
    }
  });

  it("drops efficient-exploration only when the router is enabled", () => {
    const skills = [{ id: "efficient-exploration" }, { id: "find-skills" }];
    assert.deepEqual(filterRouterSkills(skills, true), [{ id: "find-skills" }]);
    assert.deepEqual(filterRouterSkills(skills, false), skills);
  });

  it("rejects a skill without name or description", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "cruzness-skill-"));
    try {
      await mkdir(path.join(directory, "broken"));
      await writeFile(path.join(directory, "broken", "SKILL.md"), "---\nname: broken\n---\nbody\n");
      await assert.rejects(readSkills(directory), /must declare name and description/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
