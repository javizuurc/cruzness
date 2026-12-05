import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { setupPlugins } from "../scripts/setup-plugins.mjs";

async function scratchDirectory() {
  return mkdtemp(path.join(tmpdir(), "cruzness-plugin-setup-"));
}

describe("optional OpenCode plugin setup", () => {
  it("installs only packages missing from project and global config", async () => {
    const directory = await scratchDirectory();
    try {
      await mkdir(path.join(directory, ".opencode"), { recursive: true });
      await writeFile(
        path.join(directory, ".opencode", "opencode.jsonc"),
        `{
          // Project install
          "plugins": ["context-mode@2.2.4",],
        }`,
      );
      const installs = [];
      const status = await setupPlugins(directory, (command, args, options) => {
        if (args[1] === "list") {
          assert.equal(options.cwd, tmpdir());
          return {
            status: 0,
            stdout: "ID VERSION SOURCE\n@dietrichgebert/ponytail 5.3.3 global\n",
          };
        }
        installs.push(args);
        return { status: 0 };
      });
      assert.equal(status, 0);
      assert.deepEqual(installs, []);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("installs both plugins when neither is configured", async () => {
    const directory = await scratchDirectory();
    try {
      const installs = [];
      const status = await setupPlugins(directory, (command, args) => {
        if (args[1] === "list") return { status: 0, stdout: "ID VERSION SOURCE\n" };
        installs.push(args);
        return { status: 0 };
      });
      assert.equal(status, 0);
      assert.deepEqual(installs, [
        ["plugin", "add", "context-mode@2.2.4"],
        ["plugin", "add", "@dietrichgebert/ponytail@5.3.3"],
      ]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("stops if it cannot inspect global plugins", async () => {
    const directory = await scratchDirectory();
    try {
      const status = await setupPlugins(directory, () => ({
        status: 1,
        stderr: "CLI unavailable",
      }));
      assert.equal(status, 1);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
