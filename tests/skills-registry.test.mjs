import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  END,
  START,
  lockFile,
  registryFile,
  renderTable,
  withTable,
} from "../extensions/frontend/scripts/skills-registry.mjs";

const script = fileURLToPath(
  new URL("../extensions/frontend/scripts/skills-registry.mjs", import.meta.url),
);

test("REGISTRY.md matches the lock and detects drift", async () => {
  const document = await readFile(registryFile, "utf8");
  const skills = JSON.parse(await readFile(lockFile, "utf8")).skills;
  assert.equal(withTable(document, renderTable(skills)), document);
  assert.notEqual(
    withTable(document, renderTable({ ...skills, extra: { source: "owner/extra" } })),
    document,
  );

  const check = spawnSync(process.execPath, [script, "--check"], { encoding: "utf8" });
  assert.equal(check.status, 0, check.stderr);
});

test("renders every lock entry sorted with commit and hash", () => {
  const table = renderTable({
    zebra: { source: "owner/zebra", commit: "0123456789abcdef", computedHash: "fedcba9876543210" },
    alpha: { source: "owner/alpha" },
  });
  const lines = table.split("\n");
  assert.deepEqual(lines.slice(0, 2), [
    "| Skill | Origen | Commit | Hash |",
    "| ----- | ------ | ------ | ---- |",
  ]);
  assert.match(lines[2], /`alpha`.*owner\/alpha.*—.*—/);
  assert.match(lines[3], /`zebra`.*01234567.*fedcba98/);
  assert.equal(lines.length, 4);
});

test("replaces only the generated block", () => {
  const document = `intro\n${START}\nold\n${END}\noutro\n`;
  assert.equal(withTable(document, "new"), `intro\n${START}\nnew\n${END}\noutro\n`);
  assert.throws(() => withTable("no markers", "new"), /missing/);
});
