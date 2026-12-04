import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  extensionSkillsCacheRoot,
  prepareExtensionSkills,
} from "../src/extension-skill-cache.mjs";

test("downloads pinned skills into an extension cache and removes only that cache when disabled", async () => {
  const project = await mkdtemp(path.join(os.tmpdir(), "cruzness-skill-cache-"));
  const source = path.join(project, "source");
  const extension = path.join(project, "extension");
  const frontendCache = extensionSkillsCacheRoot(project, "frontend");
  const securityCache = extensionSkillsCacheRoot(project, "security");
  const writeSkill = async (id, description) => {
    const directory = path.join(source, "skills", id);
    await mkdir(directory, { recursive: true });
    await writeFile(
      path.join(directory, "SKILL.md"),
      `---\nname: ${id}\ndescription: ${description}\n---\n${id}\n`,
    );
    await writeFile(path.join(directory, "guide.md"), `${id} guide\n`);
  };

  try {
    await writeSkill("minimal", "minimal fixture");
    await writeSkill("sample", "sample fixture");
    execFileSync("git", ["init"], { cwd: source, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@example.test"], { cwd: source });
    execFileSync("git", ["config", "user.name", "CruzNess test"], { cwd: source });
    execFileSync("git", ["add", "."], { cwd: source });
    execFileSync("git", ["commit", "--quiet", "-m", "fixture"], { cwd: source });
    const commit = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: source,
      encoding: "utf8",
    }).trim();
    await mkdir(extension, { recursive: true });
    await writeFile(
      path.join(extension, "skills-lock.json"),
      JSON.stringify({
        skills: {
          minimal: {
            source,
            commit,
            sourceSkillPath: "skills/minimal/SKILL.md",
            files: ["SKILL.md"],
          },
          sample: { source, commit, sourceSkillPath: "skills/sample/SKILL.md" },
        },
      }),
    );

    const installed = await prepareExtensionSkills({
      projectDirectory: project,
      extensionDirectory: extension,
      extension: "frontend",
      enabled: true,
    });
    assert.deepEqual(
      (await readdir(installed)).sort(),
      ["minimal", "sample"],
    );
    assert.equal(
      (await readFile(path.join(installed, "sample", "guide.md"), "utf8")).replace(/\r\n/g, "\n"),
      "sample guide\n",
    );
    await assert.rejects(readFile(path.join(installed, "minimal", "guide.md")), { code: "ENOENT" });

    const movedSource = `${source}-offline`;
    await rename(source, movedSource);
    assert.equal(
      await prepareExtensionSkills({
        projectDirectory: project,
        extensionDirectory: extension,
        extension: "frontend",
        enabled: true,
      }),
      installed,
      "an enabled project reuses the pinned cache without network access",
    );

    await mkdir(securityCache, { recursive: true });
    await writeFile(path.join(securityCache, "keep"), "security cache");
    await prepareExtensionSkills({
      projectDirectory: project,
      extensionDirectory: extension,
      extension: "frontend",
      enabled: false,
    });
    await assert.rejects(readFile(path.join(installed, "sample", "SKILL.md")), { code: "ENOENT" });
    assert.equal(await readFile(path.join(securityCache, "keep"), "utf8"), "security cache");
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});
