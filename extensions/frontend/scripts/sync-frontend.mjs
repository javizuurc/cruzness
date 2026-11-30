#!/usr/bin/env node
/**
 * Materialize the optional frontend package into the project's OpenCode tree.
 *
 * OpenCode registers file-based agents and skills after every plugin setup, and
 * `ctx.agent.transform` can neither add nor see them. So `cruzness.yml` cannot
 * add or hide them from a plugin; this script owns that:
 *   - frontend.enabled: true  -> copies the agents (with per-role MCP denials in their
 *                        frontmatter) and the vendored skills into `.opencode/`.
 *   - frontend.enabled: false -> removes unchanged files it recorded.
 *
 * Sources live in `extensions/frontend/agents/` and `extensions/frontend/skills/`. Re-run it after
 * editing `cruzness.yml`; the plugin only registers MCP servers at runtime.
 *
 * Usage:
 *   node extensions/frontend/scripts/sync-frontend.mjs              # apply
 *   node extensions/frontend/scripts/sync-frontend.mjs --dry-run    # print only
 *   node extensions/frontend/scripts/sync-frontend.mjs --project .  # other project root
 */
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import { frontendAgentPermissions, readCruznessConfig } from "../../../src/cruzness-config.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const source = path.join(root, "extensions", "frontend");
const agentRoles = ["ui", "seo", "analytics"];

export async function vendoredSkills(directory = source) {
  const entries = await readdir(path.join(directory, "skills"), { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function withPermissions(markdown, permissions) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(markdown);
  const data = (match ? parse(match[1]) : null) ?? {};
  data.permissions = permissions;
  const body = (match ? markdown.slice(match[0].length) : markdown).replace(/^\r?\n+/, "");
  return `---\n${stringify(data)}---\n\n${body}`;
}

function digest(content) {
  return createHash("sha256").update(content).digest("hex");
}

async function replaceFile(target, content) {
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { flag: "wx" });
    await rename(temporary, target);
  } finally {
    await unlink(temporary).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

async function readLocalFile(directory, relative) {
  const parts = relative.split("/");
  let target = directory;
  try {
    for (const [index, part] of parts.entries()) {
      target = path.join(target, part);
      const stat = await lstat(target);
      const safe = index === parts.length - 1 ? stat.isFile() && stat.nlink === 1 : stat.isDirectory();
      if (!safe) throw new Error(`Frontend path conflict: ${relative}`);
    }
    return await readFile(target);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  }
}

export async function syncFrontend({
  directory = root,
  enabled,
  tools = {},
  dryRun = false,
  log = console.log,
} = {}) {
  const skills = await vendoredSkills();
  const manifest = ".opencode/.cruzness-frontend.json";
  const schema = "cruzness.frontend-ownership/v1";
  const previous = await readLocalFile(directory, manifest);
  const record = previous === undefined ? { schema, files: {} } : JSON.parse(previous);
  const owned = record?.files;
  if (
    record?.schema !== schema || !owned || typeof owned !== "object" || Array.isArray(owned) ||
    Object.values(owned).some((hashes) =>
      !Array.isArray(hashes) || hashes.length < 1 || hashes.length > 2 ||
      hashes.some((hash) => typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash))
    )
  ) {
    throw new Error(`Invalid frontend manifest: ${manifest}`);
  }
  const permissions = frontendAgentPermissions(tools);
  const outputs = new Map();
  for (const role of agentRoles) {
    outputs.set(
      `.opencode/agents/frontend/${role}.md`,
      enabled
        ? withPermissions(
          await readFile(path.join(source, "agents", `${role}.md`), "utf8"),
          permissions[role] ?? [],
        )
        : undefined,
    );
  }
  for (const id of skills) {
    outputs.set(
      `.opencode/skills/${id}/SKILL.md`,
      enabled ? await readFile(path.join(source, "skills", id, "SKILL.md"), "utf8") : undefined,
    );
  }

  const next = {};
  const pending = {};
  const actions = [];
  for (const [relative, content] of outputs) {
    if (!enabled && !Object.hasOwn(owned, relative)) continue;
    const current = await readLocalFile(directory, relative);
    const hash = current === undefined ? undefined : digest(current);
    const managed = hash !== undefined && owned[relative]?.includes(hash);
    const target = path.join(directory, relative);
    if (!enabled) {
      if (managed) actions.push(["removed", target, () => unlink(target)]);
      else if (current !== undefined) actions.push(["preserved", target]);
      continue;
    }
    if (current !== undefined && !managed) throw new Error(`Frontend file conflict: ${relative}`);
    const desired = digest(content);
    next[relative] = [desired];
    pending[relative] = managed && hash !== desired ? [hash, desired] : [desired];
    if (hash === desired) actions.push(["unchanged", target]);
    else {
      if (managed && !dryRun) await access(target, constants.W_OK);
      actions.push([managed ? "updated" : "created", target, async () => {
        await mkdir(path.dirname(target), { recursive: true });
        if (managed) await replaceFile(target, content);
        else await writeFile(target, content, { flag: "wx" });
      }]);
    }
  }

  const manifestPath = path.join(directory, manifest);
  const serialize = (files) => `${JSON.stringify({ schema, files }, null, 2)}\n`;
  const journal = serialize(pending);
  if (!dryRun && enabled && journal !== previous?.toString()) {
    // Keep both hashes until the update finishes so a retry can recognise either version.
    await mkdir(path.dirname(manifestPath), { recursive: true });
    if (previous === undefined) await writeFile(manifestPath, journal, { flag: "wx" });
    else await replaceFile(manifestPath, journal);
  }
  for (const [action, target, apply] of actions) {
    log(`${dryRun ? "[dry-run] " : ""}${action}: ${path.relative(directory, target)}`);
    if (!dryRun && apply) await apply();
  }
  if (!dryRun) {
    const content = serialize(next);
    if (enabled && journal !== content) {
      await replaceFile(manifestPath, content);
    } else if (!enabled && previous !== undefined) {
      await unlink(manifestPath);
    }
  }
  return { enabled: Boolean(enabled), files: enabled ? outputs.size : 0 };
}

async function main() {
  const args = process.argv.slice(2);
  const index = args.indexOf("--project");
  const directory = index === -1 ? root : path.resolve(args[index + 1]);
  const config = await readCruznessConfig(directory);
  const result = await syncFrontend({
    directory,
    enabled: config.frontend,
    tools: config.frontendTools,
    dryRun: args.includes("--dry-run"),
  });
  const prefix = args.includes("--dry-run") ? "[dry-run] " : "";
  console.log(
    result.enabled
      ? `${prefix}frontend enabled: ${result.files} files under ${path.relative(root, directory) || "."}`
      : `${prefix}frontend disabled: only unchanged managed files are removed`,
  );
}

const invoked =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) await main();
