import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { readSkills } from "../src/skill-files.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const plugins = fileURLToPath(new URL("../.opencode/plugins/", import.meta.url));

async function pluginFiles(directory = plugins) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await pluginFiles(full)));
    else if (entry.name.endsWith(".js")) files.push(full);
  }
  return files;
}

describe("baseline smoke", () => {
  it("every plugin parses and its relative imports resolve", async () => {
    const files = await pluginFiles();
    // Only third-party shims and the notifications adapter live here: the
    // CruzNess adapters were removed so the npm package keeps unique ids.
    assert.deepEqual(
      files.map((file) => path.relative(plugins, file).replaceAll("\\", "/")).sort(),
      [
        "context-mode.js",
        "cruzness-notifications/index.js",
        "cruzness-notifications/tui.js",
        "ponytail.js",
      ],
    );
    for (const file of files) {
      const check = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
      assert.equal(check.status, 0, `${file}: ${check.stderr}`);
      const source = await readFile(file, "utf8");
      for (const [, specifier] of source.matchAll(/from\s+"(\.[^"]+)"/g)) {
        assert.ok(
          existsSync(path.resolve(path.dirname(file), specifier)),
          `${file} imports missing ${specifier}`,
        );
      }
    }
  });

  it("cruzness.yml.example is valid and every base skill parses", async () => {
    const config = parse(await readFile(path.join(root, "cruzness.yml.example"), "utf8"));
    assert.equal(config.notifications.task_complete, true);
    assert.equal(config.extensions.frontend.enabled, false);
    assert.equal(config.development.method, "sdd");

    const skills = await readSkills(path.join(root, "skills"));
    assert.deepEqual(
      skills.map(({ id }) => id),
      [
        "cognitive-doc-design",
        "find-skills",
        "security-review",
        "skill-creator",
        "skill-improver",
        "skill-registry",
        "work-unit-commits",
      ],
    );
  });
});
