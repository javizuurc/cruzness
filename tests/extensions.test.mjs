import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensions = path.join(root, "extensions");

test("the extension package contract lives in ARCHITECTURE.md", async () => {
  const contract = await readFile(path.join(root, "ARCHITECTURE.md"), "utf8");
  for (const section of [
    "## 04 Extension Packages",
    "### Activation and tools",
    "### Package layout",
    "### Registration and configuration",
    "### Agents and permissions",
    "### Skills",
    "### Shared code and tests",
  ]) {
    assert.ok(contract.includes(section), `the contract must keep ${section}`);
  }
  assert.ok(
    !contract.includes("extensions/README.md"),
    "ARCHITECTURE.md must not link the removed extensions/README.md",
  );
});

test("shared extension mechanics live in src", async () => {
  for (const file of ["extension-package.mjs", "extension-plugin.mjs"]) {
    const source = await readFile(path.join(root, "src", file), "utf8");
    assert.ok(source.length > 0, `${file} must exist`);
  }
});

test("every extension package links the shared contract", async () => {
  const entries = await readdir(extensions, { withFileTypes: true });
  const packages = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  assert.ok(packages.length >= 2, "expected frontend and security packages");
  for (const name of packages) {
    const readme = await readFile(path.join(extensions, name, "README.md"), "utf8");
    assert.ok(
      readme.includes("ARCHITECTURE.md#04-extension-packages"),
      `${name}/README.md must link the shared contract`,
    );
    assert.ok(
      !readme.includes("](../README.md)"),
      `${name}/README.md must not link the removed extensions/README.md`,
    );
  }
});
