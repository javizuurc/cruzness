#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readCruznessConfig } from "../src/cruzness-config.mjs";

export async function setupDevelopment(directory = process.cwd(), run = spawnSync, force = false) {
  const { development } = await readCruznessConfig(directory);
  if (!development) {
    console.log("No development profile configured; skipping Spec Kit setup.");
    return 0;
  }

  const args = ["--from", "specify-cli", "specify", "init", "--here", "--integration", "opencode"];
  if (force) args.push("--force");
  const result = run("uvx", args, { cwd: directory, stdio: "inherit" });
  if (result.error) {
    console.error(`Could not run uvx: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await setupDevelopment(
    process.cwd(),
    spawnSync,
    process.argv.includes("--force"),
  );
}
