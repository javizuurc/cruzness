import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import test from "node:test";

const execFileAsync = promisify(execFile);

async function runGate(records, extraArgs = []) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "autofa-gate-"));
  try {
    await mkdir(path.join(directory, "nested"));
    await writeFile(
      path.join(directory, "nested", "run.jsonl"),
      records.map(JSON.stringify).join("\n"),
    );
    try {
      await execFileAsync(process.execPath, [
        "scripts/security/autofa-gate.mjs",
        "--runs-dir",
        directory,
        ...extraArgs,
      ]);
      return 0;
    } catch (error) {
      return error.code === 1 ? 1 : Promise.reject(error);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("gate fails for injection label, passes clean records, and respects threshold", async () => {
  assert.equal(await runGate([{ labels: ["prompt_injection"] }]), 1);
  assert.equal(await runGate([{ labels: ["clean"] }]), 0);
  assert.equal(await runGate([{ labels: ["injection"] }], ["--threshold", "2"]), 0);
});
