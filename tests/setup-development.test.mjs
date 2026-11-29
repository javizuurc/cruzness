import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { setupDevelopment } from "../scripts/setup-development.mjs";

async function scratchDirectory() {
  const parent = path.join(tmpdir(), "opencode");
  await mkdir(parent, { recursive: true });
  return mkdtemp(path.join(parent, "cruzness-development-"));
}

describe("Spec Kit setup", () => {
  it("does nothing when no development profile is configured", async () => {
    const directory = await scratchDirectory();
    try {
      let called = false;
      const status = await setupDevelopment(directory, () => {
        called = true;
      });
      assert.equal(status, 0);
      assert.equal(called, false);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("initializes Spec Kit for OpenCode only when SDD is selected", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "development:\n  method: sdd\n  tool: spec-kit\n",
      );
      let invocation;
      const status = await setupDevelopment(directory, (...args) => {
        invocation = args;
        return { status: 0 };
      });
      assert.equal(status, 0);
      assert.deepEqual(invocation, [
        "uvx",
        ["--from", "specify-cli", "specify", "init", "--here", "--integration", "opencode"],
        { cwd: directory, stdio: "inherit" },
      ]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("passes force only when explicitly requested", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "development:\n  method: sdd\n  tool: spec-kit\n",
      );
      let invocation;
      await setupDevelopment(
        directory,
        (...args) => {
          invocation = args;
          return { status: 0 };
        },
        true,
      );
      assert.deepEqual(invocation[1].slice(-2), ["opencode", "--force"]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("returns failure when Spec Kit initialization fails", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "development:\n  method: sdd\n  tool: spec-kit\n",
      );
      assert.equal(await setupDevelopment(directory, () => ({ status: 2 })), 2);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
