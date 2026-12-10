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
const securityScript = fileURLToPath(
  new URL("../extensions/security/scripts/skills-registry.mjs", import.meta.url),
);
const deployScript = fileURLToPath(
  new URL("../extensions/deploy/scripts/skills-registry.mjs", import.meta.url),
);

test("REGISTRY.md matches the lock and detects drift", async () => {
  const document = await readFile(registryFile, "utf8");
  const lock = JSON.parse(await readFile(lockFile, "utf8"));
  const skills = lock.skills ?? {};
  assert.equal(withTable(document, renderTable(skills)), document);
  assert.notEqual(
    withTable(document, renderTable({ ...skills, extra: { source: "owner/extra" } })),
    document,
  );

  const check = spawnSync(process.execPath, [script, "--check"], { encoding: "utf8" });
  assert.equal(check.status, 0, check.stderr);

  const securityCheck = spawnSync(process.execPath, [securityScript, "--check"], {
    encoding: "utf8",
  });
  assert.equal(securityCheck.status, 0, securityCheck.stderr);

  const deployCheck = spawnSync(process.execPath, [deployScript, "--check"], {
    encoding: "utf8",
  });
  assert.equal(deployCheck.status, 0, deployCheck.stderr);
});

test("security REGISTRY.md matches the lock", async () => {
  const { registryFile: securityRegistry, lockFile: securityLock } =
    await import("../extensions/security/scripts/skills-registry.mjs");
  const document = await readFile(securityRegistry, "utf8");
  const lock = JSON.parse(await readFile(securityLock, "utf8"));
  const skills = lock.skills ?? {};
  assert.equal(withTable(document, renderTable(skills)), document);
  assert.notEqual(
    withTable(document, renderTable({ ...skills, extra: { source: "owner/extra" } })),
    document,
  );
});
test("renders every lock entry sorted with commit and hash", () => {
  const table = renderTable({
    zebra: { source: "owner/zebra", commit: "0123456789abcdef", computedHash: "fedcba9876543210" },
    alpha: { source: "owner/alpha" },
  });
  const lines = table.split("\n");
  assert.match(lines[0], /^\| Skill\s+\| Origen\s+\| Commit\s+\| Hash\s+\|$/);
  assert.match(lines[1], /^\| -+ \| -+ \| -+ \| -+ \|$/);
  assert.match(lines[2], /`alpha`.*owner\/alpha.*—.*—/);
  assert.match(lines[3], /`zebra`.*01234567.*fedcba98/);
  assert.equal(lines.length, 4);
});

test("replaces only the generated block", () => {
  const document = `intro\n${START}\nold\n${END}\noutro\n`;
  assert.equal(withTable(document, "new"), `intro\n${START}\n\nnew\n\n${END}\noutro\n`);
  assert.throws(() => withTable("no markers", "new"), /missing/);
});
test("keeps the document line endings when it regenerates", () => {
  const document = `intro\r\n${START}\r\nold\r\n${END}\r\noutro\r\n`;
  assert.equal(
    withTable(document, "a\nb"),
    `intro\r\n${START}\r\n\r\na\r\nb\r\n\r\n${END}\r\noutro\r\n`,
  );
});
