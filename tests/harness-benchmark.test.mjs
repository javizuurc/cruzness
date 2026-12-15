import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { benchmarkHarness } from "../scripts/metrics/harness-benchmark.mjs";

const cli = fileURLToPath(new URL("../scripts/metrics/harness-benchmark.mjs", import.meta.url));

test("measures the static harness without a model", async () => {
  const report = await benchmarkHarness();

  assert.equal(report.config.frontend, false);
  assert.ok(report.config.milliseconds >= 0);
  assert.equal(report.config.runs, 20);
  assert.deepEqual(report.baseSkills.ids, [
    "cognitive-doc-design",
    "efficient-exploration",
    "find-skills",
    "security-review",
    "skill-creator",
    "skill-improver",
    "skill-registry",
    "work-unit-commits",
  ]);
  assert.deepEqual(report.frontendAgents.ids, ["analytics", "seo", "ui"]);
  assert.deepEqual(report.frontendSkills.ids, [
    "design-taste-frontend",
    "frontend-design",
    "gsap-core",
    "gsap-frameworks",
    "gsap-performance",
    "gsap-plugins",
    "gsap-react",
    "gsap-scrolltrigger",
    "gsap-timeline",
    "gsap-utils",
    "impeccable",
    "make-interfaces-feel-better",
    "modern-web-guidance",
    "transitions-dev",
    "transitions-polish",
  ]);
  assert.ok(report.staticTextBytes > 1000);
  assert.equal(report.approximateTokens, Math.round(report.staticTextBytes / 4));
  assert.equal(report.externalSkills.locked, 0);
});

test("prints JSON and a readable table", () => {
  const json = spawnSync(process.execPath, [cli, "--json"], { encoding: "utf8" });
  assert.equal(json.status, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).baseSkills.count, 8);

  const table = spawnSync(process.execPath, [cli], { encoding: "utf8" });
  assert.equal(table.status, 0, table.stderr);
  assert.match(table.stdout, /harness benchmark/i);
  assert.match(table.stdout, /base skills\s+8,/);
});
