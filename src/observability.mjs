import { appendFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Machine-wide on purpose: the JSONL records of every project belong together
// for analysis, and the OpenCode config directory is not part of any project.
export function observabilityDirectory(environment = process.env) {
  const configDirectory =
    environment.OPENCODE_CONFIG_DIR ||
    path.join(environment.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "opencode");
  return path.join(configDirectory, "cruzness", "observability");
}

export async function appendObservability(file, record, environment) {
  const directory = observabilityDirectory(environment);
  await mkdir(directory, { recursive: true });
  await appendFile(path.join(directory, file), `${JSON.stringify(record)}\n`, { mode: 0o600 });
}
