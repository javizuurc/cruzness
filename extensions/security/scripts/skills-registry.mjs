#!/usr/bin/env node
/**
 * Generate the skills table in `extensions/security/skills/REGISTRY.md` from the lock,
 * so the registry is a view instead of a second source of truth.
 *
 * Usage:
 *   node extensions/security/scripts/skills-registry.mjs           # rewrite the table
 *   node extensions/security/scripts/skills-registry.mjs --check   # exit 1 when stale
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { syncPair } from "../../frontend/scripts/skills-registry.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const registryFile = path.join(root, "extensions", "security", "skills", "REGISTRY.md");
export const lockFile = path.join(root, "extensions", "security", "skills-lock.json");

async function main() {
  const check = process.argv.includes("--check");
  await syncPair(registryFile, lockFile, check);
}

const invoked =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) await main();
