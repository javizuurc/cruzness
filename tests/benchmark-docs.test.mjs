import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (file) => readFile(new URL(`../${file}`, import.meta.url), "utf8");

test("the Task 1 rubric states the export shapes the importer actually accepts", async () => {
  const [tasks, benchmark, importer] = await Promise.all([
    read("metrics/tasks.md"),
    read("metrics/benchmark.md"),
    read("scripts/metrics/metrics-import.mjs"),
  ]);

  assert.match(importer, /message\.info\?\.role \?\? message\.type/);
  assert.match(importer, /message\.parts \?\? message\.content/);
  assert.match(tasks, /accepts both export shapes/);
  assert.match(benchmark, /accepts both the legacy and the current sanitized export shapes/);
  assert.doesNotMatch(tasks, /importer expects the legacy/);
});

test("every suite pins the baseline its tasks need", async () => {
  const [benchmark, followUp, reliability] = await Promise.all([
    read("metrics/benchmark.md"),
    read("metrics/benchmark-follow-up.md"),
    read("metrics/benchmark-reliability.md"),
  ]);

  assert.match(benchmark, /## Required baseline per task/);
  assert.match(benchmark, /before\*\* dual-format import and `--setups`/);
  assert.match(followUp, /Confirm that `npm test` passes/);
  assert.match(followUp, /`--task` is not implemented/);
  assert.match(reliability, /Verify the failure first/);
});
