import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  access,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { readSkills } from "./skill-files.mjs";

const execFileAsync = promisify(execFile);
const cacheMarker = ".cruzness-lock-hash";

export function extensionSkillsCacheRoot(projectDirectory, extension) {
  return path.join(projectDirectory, ".cruzness", "cache", "extensions", extension);
}

function lockHash(skills) {
  const sorted = Object.fromEntries(
    Object.entries(skills).sort(([left], [right]) => left.localeCompare(right)),
  );
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}

function sourceUrl(source) {
  if (path.isAbsolute(source) || source.startsWith("file:")) return source;
  if (!/^[\w.-]+\/[\w.-]+$/.test(source)) {
    throw new Error(`Invalid GitHub skill source: ${source}`);
  }
  return `https://github.com/${source}.git`;
}

function sourceDirectory(entry) {
  const sourcePath = entry.sourceSkillPath.replaceAll("\\", "/");
  if (sourcePath.startsWith("/") || sourcePath.split("/").includes("..")) {
    throw new Error(`Invalid skill path: ${entry.sourceSkillPath}`);
  }
  return path.posix.dirname(sourcePath);
}

async function git(args, label) {
  try {
    return await execFileAsync("git", args, { windowsHide: true });
  } catch (error) {
    const detail = error.stderr?.toString().trim() || error.message;
    throw new Error(`Unable to fetch skill source ${label}: ${detail}`, { cause: error });
  }
}

async function cacheIsReady(directory, key, skillIds) {
  try {
    if ((await readFile(path.join(directory, cacheMarker), "utf8")) !== key) return false;
    await Promise.all(skillIds.map((id) => access(path.join(directory, "skills", id, "SKILL.md"))));
    return true;
  } catch {
    return false;
  }
}

async function copySkill(sourceRoot, skillRoot, id, entry) {
  const sourceSkill = path.resolve(sourceRoot, ...sourceDirectory(entry).split("/"));
  const destination = path.join(skillRoot, id);
  if (entry.files) {
    await mkdir(destination, { recursive: true });
    for (const relative of entry.files) {
      const file = path.posix.normalize(relative.replaceAll("\\", "/"));
      if (file.startsWith("/") || file === ".." || file.startsWith("../")) {
        throw new Error(`Invalid included file for ${id}: ${relative}`);
      }
      const source = path.join(sourceSkill, ...file.split("/"));
      const target = path.join(destination, ...file.split("/"));
      await mkdir(path.dirname(target), { recursive: true });
      await cp(source, target);
    }
    return;
  }
  await cp(sourceSkill, destination, { recursive: true });
}

export async function prepareExtensionSkills({
  projectDirectory,
  extensionDirectory,
  extension,
  enabled,
}) {
  if (!/^[a-z0-9-]+$/.test(extension)) throw new Error(`Invalid extension name: ${extension}`);
  const cacheRoot = extensionSkillsCacheRoot(projectDirectory, extension);
  if (!enabled) {
    await rm(cacheRoot, { recursive: true, force: true });
    return undefined;
  }

  const source = await readFile(path.join(extensionDirectory, "skills-lock.json"), "utf8").catch(
    (error) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    },
  );
  if (source === undefined) return undefined;
  const lock = JSON.parse(source);
  const skills = lock.skills ?? {};
  const ids = Object.keys(skills).sort();
  const key = lockHash(skills);
  const versionDirectory = path.join(cacheRoot, key);
  const skillDirectory = path.join(versionDirectory, "skills");
  if (await cacheIsReady(versionDirectory, key, ids)) return skillDirectory;
  if (
    await stat(versionDirectory).then(
      () => true,
      () => false,
    )
  ) {
    await rm(versionDirectory, { recursive: true, force: true });
  }

  await mkdir(cacheRoot, { recursive: true });
  const staging = await mkdtemp(path.join(cacheRoot, ".download-"));
  const stagedSkills = path.join(staging, "skills");
  await mkdir(stagedSkills, { recursive: true });
  try {
    const groups = new Map();
    for (const [id, entry] of Object.entries(skills)) {
      const groupKey = `${entry.source}\n${entry.commit}`;
      const group = groups.get(groupKey) ?? { ...entry, skills: [] };
      group.skills.push([id, entry]);
      groups.set(groupKey, group);
    }

    let index = 0;
    const repositories = [];
    for (const group of groups.values()) {
      const repository = path.join(staging, `repo-${index++}`);
      repositories.push(repository);
      const directories = [...new Set(group.skills.map(([, entry]) => sourceDirectory(entry)))];
      const label = `${group.source}@${group.commit}`;
      await git(
        [
          "clone",
          "--filter=blob:none",
          "--no-checkout",
          "--quiet",
          sourceUrl(group.source),
          repository,
        ],
        label,
      );
      await git(["-C", repository, "sparse-checkout", "init", "--cone"], label);
      await git(["-C", repository, "sparse-checkout", "set", ...directories], label);
      await git(["-C", repository, "checkout", "--quiet", "--detach", group.commit], label);
      for (const [id, entry] of group.skills) {
        await copySkill(repository, stagedSkills, id, entry);
      }
    }

    const installed = await readSkills(stagedSkills);
    if (installed.length !== ids.length || installed.some(({ id }, index) => id !== ids[index])) {
      throw new Error(`Downloaded ${extension} skills do not match skills-lock.json`);
    }
    if (await cacheIsReady(versionDirectory, key, ids)) return skillDirectory;
    await Promise.all(
      repositories.map((repository) => rm(repository, { recursive: true, force: true })),
    );
    await writeFile(path.join(staging, cacheMarker), key);
    try {
      await rename(staging, versionDirectory);
    } catch (error) {
      if (!(await cacheIsReady(versionDirectory, key, ids))) throw error;
    }
    return skillDirectory;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
