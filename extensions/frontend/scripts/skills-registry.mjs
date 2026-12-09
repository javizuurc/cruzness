#!/usr/bin/env node
/**
 * Generate the skills table in `extensions/frontend/skills/REGISTRY.md` from the lock,
 * so the registry is a view instead of a second source of truth.
 *
 * Usage:
 *   node extensions/frontend/scripts/skills-registry.mjs           # rewrite the table
 *   node extensions/frontend/scripts/skills-registry.mjs --check   # exit 1 when stale
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const registryFile = path.join(root, "extensions", "frontend", "skills", "REGISTRY.md");
export const lockFile = path.join(root, "extensions", "frontend", "skills-lock.json");
export const START = "<!-- generated:skills start -->";
export const END = "<!-- generated:skills end -->";

/** Render the lock as a Markdown table, one row per skill, sorted by name. */
export function renderTable(skills) {
  const header = ["Skill", "Origen", "Commit", "Hash"];
  const rows = Object.entries(skills)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, entry]) => {
      const source = entry.source ?? "unknown";
      const commit = entry.commit ? `\`${entry.commit.slice(0, 8)}\`` : "—";
      const hash = entry.computedHash ? `\`${entry.computedHash.slice(0, 8)}\`` : "—";
      return [`\`${name}\``, `[${source}](https://github.com/${source})`, commit, hash];
    });
  const widths = header.map((cell, index) =>
    Math.max(3, cell.length, ...rows.map((row) => row[index].length)),
  );
  const line = (cells) =>
    `| ${cells.map((cell, index) => cell.padEnd(widths[index])).join(" | ")} |`;
  return [
    line(header),
    `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`,
    ...rows.map(line),
  ].join("\n");
}

/** Replace the generated block of a document, leaving the prose untouched. */
export function withTable(document, table) {
  const start = document.indexOf(START);
  const end = document.indexOf(END);
  if (start < 0 || end < start) throw new Error(`REGISTRY.md is missing ${START} .. ${END}`);
  // Keep the file's line endings so a CRLF checkout stays byte-identical after regeneration.
  const eol = document.includes("\r\n") ? "\r\n" : "\n";
  const block = table.split("\n").join(eol);
  const head = document.slice(0, start + START.length);
  const tail = document.slice(end);
  return `${head}${eol}${eol}${block}${eol}${eol}${tail}`;
}

/** Sync one `skills-lock.json` into its `skills/REGISTRY.md` (shared by packages). */
export async function syncPair(registryPath, lockPath, check) {
  const lock = JSON.parse(await readFile(lockPath, "utf8"));
  const skills = lock.skills ?? {};
  const document = await readFile(registryPath, "utf8");
  const next = withTable(document, renderTable(skills));
  if (check) {
    if (next !== document) {
      console.error(
        `REGISTRY.md is out of date: ${path.relative(root, registryPath)}; run npm run skills:registry`,
      );
      process.exitCode = 1;
    }
    return;
  }
  await writeFile(registryPath, next);
}

async function main() {
  const check = process.argv.includes("--check");
  await syncPair(registryFile, lockFile, check);
}

const invoked =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) await main();
