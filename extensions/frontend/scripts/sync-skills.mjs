#!/usr/bin/env node
/**
 * Install or update the frontend external skills from their origin repos.
 *
 * Source of truth: `extensions/frontend/skills-lock.json`. Each entry re-runs
 * the documented `npx skills add <repo-url> --skill <name>`, so every run
 * converges to the repos' current HEAD and records the installed commit and
 * content hash in the lock.
 *
 * The CLI is run in a temporary directory so it cannot touch a project
 * `skills-lock.json`; its output is copied into `.agents/skills/`, which
 * OpenCode scans at project and ancestor level. Copies that the previous
 * version left in `.opencode/skills/` are removed to avoid duplicate IDs.
 *
 * Usage:
 *   node extensions/frontend/scripts/sync-skills.mjs            # install/update all
 *   node extensions/frontend/scripts/sync-skills.mjs --dry-run  # print only
 */
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { listSkillIds } from "../../../src/skill-files.mjs";

const execFileAsync = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const lockFile = path.join(root, "extensions", "frontend", "skills-lock.json");

export async function readSkillsLock(lockPath = lockFile) {
  const lock = JSON.parse(await readFile(lockPath, "utf8"));
  return lock.skills ?? {};
}

export function buildInstallCommands(skills) {
  const bySource = new Map();
  for (const [name, entry] of Object.entries(skills)) {
    const group = bySource.get(entry.source) ?? [];
    group.push(name);
    bySource.set(entry.source, group);
  }
  return [...bySource].map(([source, names]) => ({
    names,
    command: [
      "npx",
      "-y",
      "skills",
      "add",
      `https://github.com/${source}`,
      ...names.flatMap((name) => ["--skill", name]),
      "--agent",
      "opencode",
      "--copy",
      "--yes",
    ],
  }));
}

/** Copy one staged install into the project, keeping the previous copy until it succeeds. */
export async function copySkill(name, staged, directory) {
  const source = path.join(staged, ".agents", "skills", name);
  const target = path.join(directory, ".agents", "skills", name);
  const staging = `${target}.tmp`;
  await rm(staging, { recursive: true, force: true });
  await cp(source, staging, { recursive: true });
  await rm(target, { recursive: true, force: true });
  await rename(staging, target);
}

/** Drop copies written to `.opencode/skills/` by the old sync, or shadowing a managed ID. */
export async function dedupeSkills(names, directory = root) {
  const managed = new Set(names);
  const installed = await listSkillIds(path.join(directory, ".agents", "skills")).catch(() => []);
  for (const name of installed) managed.add(name);
  for (const name of managed) {
    await rm(path.join(directory, ".opencode", "skills", name), { recursive: true, force: true });
  }
}

async function managedSkillIds(directory, skills) {
  const vendored = await listSkillIds(
    path.join(directory, "extensions", "frontend", "skills"),
  ).catch(() => []);
  return [...Object.keys(skills), ...vendored];
}

async function writeSkillsLock(lockPath, skills) {
  const sorted = Object.fromEntries(
    Object.entries(skills).sort(([left], [right]) => left.localeCompare(right)),
  );
  await writeFile(lockPath, `${JSON.stringify({ version: 2, skills: sorted }, null, 2)}\n`);
}

// Invoke the npm entrypoint directly on Windows: npx.cmd needs a shell.
function npxInvocation(command) {
  if (process.platform !== "win32") return [command[0], command.slice(1)];
  return [
    process.execPath,
    [
      path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js"),
      ...command.slice(1),
    ],
  ];
}

async function installGroup(group, staged) {
  const [executable, args] = npxInvocation(group.command);
  await execFileAsync(executable, args, { cwd: staged });
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const skills = await readSkillsLock();
  const groups = buildInstallCommands(skills);

  if (dryRun) {
    for (const { names, command } of groups) {
      console.log(`[dry-run] ${names.join(" ")}: ${command.join(" ")}`);
      console.log(`[dry-run] copy ${names.length} skills to .agents/skills`);
    }
    console.log(`done: ${groups.length} sources`);
    return;
  }

  const staged = await mkdtemp(path.join(tmpdir(), "cruzness-skills-"));
  await dedupeSkills(await managedSkillIds(root, skills));
  const installed = {};
  const failures = [];
  try {
    for (const group of groups) {
      try {
        console.log(`${group.names.join(" ")}: ${group.command.join(" ")}`);
        await installGroup(group, staged);
        const generated =
          JSON.parse(await readFile(path.join(staged, "skills-lock.json"), "utf8")).skills ?? {};
        for (const name of group.names) await copySkill(name, staged, root);
        Object.assign(installed, generated);
      } catch (error) {
        failures.push(`${group.names.join(" ")}: ${error.message}`);
      }
    }
  } finally {
    await rm(staged, { recursive: true, force: true });
  }

  if (Object.keys(installed).length > 0) {
    await writeSkillsLock(lockFile, { ...skills, ...installed });
  }
  for (const failure of failures) console.error(failure);
  console.log(`done: ${groups.length - failures.length} of ${groups.length} sources`);
  if (failures.length > 0) process.exitCode = 1;
}

const invoked =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) await main();
