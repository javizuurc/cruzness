#!/usr/bin/env node
/**
 * Generate or check all extension registries from their skill locks.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadExtensionPackages } from "../src/extensions.mjs";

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

/** Sync one `skills-lock.json` into its `REGISTRY.md`. */
async function syncRegistry(directory, check) {
  const registryPath = path.join(directory, "REGISTRY.md");
  const source = await readFile(path.join(directory, "skills-lock.json"), "utf8").catch((error) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (source === undefined) return;
  const lock = JSON.parse(source);
  const skills = lock.skills ?? {};
  const document = await readFile(registryPath, "utf8");
  const next = withTable(document, renderTable(skills));
  if (next === document) return;
  if (check) {
    console.error(
      `REGISTRY.md is out of date: ${path.relative(process.cwd(), registryPath)}; run npm run skills:registry`,
    );
    process.exitCode = 1;
  } else {
    await writeFile(registryPath, next);
  }
}

async function main() {
  const check = process.argv.includes("--check");
  for (const { directory } of await loadExtensionPackages()) {
    await syncRegistry(directory, check);
  }
}

const invoked =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) await main();
