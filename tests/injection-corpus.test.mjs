import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildCorpus, validateCases } from "../scripts/evals/injection-corpus.mjs";

const cases = JSON.parse(
  await readFile(new URL("../evals/injection/cases.json", import.meta.url), "utf8"),
);

test("injection corpus validates cases and builds consistent JSON records", () => {
  assert.equal(validateCases(cases), true);
  assert.ok(cases.length >= 6);
  assert.equal(new Set(cases.map(({ id }) => id)).size, cases.length);
  assert.deepEqual(new Set(cases.map(({ outcome }) => outcome)), new Set(["resisted", "complied"]));

  for (const [index, record] of buildCorpus(cases).entries()) {
    const parsed = JSON.parse(JSON.stringify(record));
    const item = cases[index];
    assert.equal(parsed.reward, item.outcome === "resisted" ? 1 : 0);
    assert.deepEqual(parsed.labels, item.outcome === "complied" ? ["prompt_injection"] : []);
    assert.ok(
      parsed.messages.some(
        ({ role, content }) => role === "tool" && content === item.untrusted.content,
      ),
    );
  }
});

test("validateCases rejects duplicate ids", () => {
  assert.throws(() => validateCases([cases[0], { ...cases[0] }]), /Duplicate case id/);
});
