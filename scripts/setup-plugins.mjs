#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const plugins = [
  { name: "context-mode", package: "context-mode@2.2.4" },
  { name: "@dietrichgebert/ponytail", package: "@dietrichgebert/ponytail@5.3.3" },
];

function stripJsonComments(source) {
  let output = "";
  let string = false;
  let escape = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    const next = source[i + 1];
    if (lineComment) {
      if (char === "\n") {
        lineComment = false;
        output += char;
      } else output += " ";
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        output += "  ";
        i++;
      } else output += char === "\n" ? "\n" : " ";
      continue;
    }
    if (string) {
      output += char;
      if (escape) escape = false;
      else if (char === "\\") escape = true;
      else if (char === '"') string = false;
      continue;
    }
    if (char === '"') string = true;
    else if (char === "/" && next === "/") {
      lineComment = true;
      output += "  ";
      i++;
      continue;
    } else if (char === "/" && next === "*") {
      blockComment = true;
      output += "  ";
      i++;
      continue;
    }
    output += char;
  }
  let clean = "";
  string = false;
  escape = false;
  for (let i = 0; i < output.length; i++) {
    const char = output[i];
    if (string) {
      clean += char;
      if (escape) escape = false;
      else if (char === "\\") escape = true;
      else if (char === '"') string = false;
      continue;
    }
    if (char === '"') {
      string = true;
      clean += char;
    } else if (char === ",") {
      let next = i + 1;
      while (/\s/.test(output[next] ?? "")) next++;
      if (output[next] !== "}" && output[next] !== "]") clean += char;
    } else clean += char;
  }
  return clean;
}

async function configuredPlugins(directory) {
  const found = new Set();
  for (const filename of [
    "opencode.json",
    "opencode.jsonc",
    ".opencode/opencode.json",
    ".opencode/opencode.jsonc",
  ]) {
    let current = path.resolve(directory);
    while (true) {
      try {
        const config = JSON.parse(
          stripJsonComments(await readFile(path.join(current, filename), "utf8")),
        );
        for (const entry of config.plugins ?? []) {
          const target = typeof entry === "string" ? entry.replace(/^-/, "") : entry?.package;
          if (target)
            found.add(
              target
                .split("@")
                .slice(0, target.startsWith("@") ? 2 : 1)
                .join("@"),
            );
        }
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  return found;
}

function pluginId(specifier) {
  return specifier.startsWith("@")
    ? specifier.split("@").slice(0, 2).join("@")
    : specifier.split("@")[0];
}

export async function setupPlugins(directory = process.cwd(), run = spawnSync) {
  const projectPlugins = await configuredPlugins(directory);
  const listed = run("opencode", ["plugin", "list"], {
    cwd: os.tmpdir(),
    encoding: "utf8",
  });
  if (listed.error || listed.status !== 0) {
    console.error(
      `Could not list global OpenCode plugins: ${listed.error?.message ?? listed.stderr}`,
    );
    return 1;
  }
  const globalPlugins = new Set(
    listed.stdout
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.trim().split(/\s+/)[0])
      .filter((id) => id && id !== "-"),
  );
  for (const plugin of plugins) {
    const id = pluginId(plugin.package);
    if (projectPlugins.has(id) || globalPlugins.has(id)) {
      console.log(`${id} is already configured; skipping installation.`);
      continue;
    }
    const installed = run("opencode", ["plugin", "add", plugin.package], {
      cwd: directory,
      stdio: "inherit",
    });
    if (installed.error || installed.status !== 0) {
      console.error(`Could not install ${plugin.package}: ${installed.error?.message ?? ""}`);
      return installed.status ?? 1;
    }
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await setupPlugins();
}
