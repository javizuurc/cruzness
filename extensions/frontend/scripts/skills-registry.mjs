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
    Math.max(cell.length, ...rows.map((row) => row[index].length)),
  );
  const line = (cells) =>
    `| ${cells.map((cell, index) => cell.padEnd(widths[index])).join(" | ")} |`;
  const separator = `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`;
  return [line(header), separator, ...rows.map(line)].join("\n");
}

/** Replace the generated block of a document, leaving the prose untouched. */
export function withTable(document, table) {
  const start = document.indexOf(START);
  const end = document.indexOf(END);
  if (start < 0 || end < start) throw new Error(`REGISTRY.md is missing ${START} .. ${END}`);
  return `${document.slice(0, start + START.length)}\n\n${table}\n\n${document.slice(end)}`;
}

async function main() {
  const skills = JSON.parse(await readFile(lockFile, "utf8")).skills ?? {};
  const document = await readFile(registryFile, "utf8");
  const next = withTable(document, renderTable(skills));
  if (process.argv.includes("--check")) {
    if (next !== document) {
      console.error(
        "REGISTRY.md is out of date; run node extensions/frontend/scripts/skills-registry.mjs",
      );
      process.exitCode = 1;
    }
    return;
  }
  await writeFile(registryFile, next);
}

const invoked =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) await main();
