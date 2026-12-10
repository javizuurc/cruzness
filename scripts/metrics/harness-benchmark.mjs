#!/usr/bin/env node
/**
 * Deterministic harness-overhead benchmark.
 *
 * Measures what CruzNess adds before a model runs: reading `cruzness.yml`,
 * loading base and frontend skills, and the static text the harness injects.
 * It never calls a model or a network service, so it runs in CI and in `npm test`.
 *
 * Usage:
 *   node scripts/metrics/harness-benchmark.mjs          # human-readable
 *   node scripts/metrics/harness-benchmark.mjs --json   # machine-readable
 */
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readCruznessConfig } from "../../src/cruzness-config.mjs";
import { listSkillIds, readSkills, splitFrontmatter } from "../../src/skill-files.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CONFIG_RUNS = 20;

const clock = () => performance.now();
const median = (values) =>
  [...values].sort((left, right) => left - right)[Math.floor(values.length / 2)];
const bytes = (texts) => texts.reduce((total, text) => total + Buffer.byteLength(text), 0);
const kilobytes = (value) => Number((value / 1024).toFixed(1));

async function readExternalSkills(base) {
  const installed = await listSkillIds(path.join(base, ".agents", "skills"))
    .then((ids) => ids.length)
    .catch(() => 0);
  const lock = JSON.parse(
    await readFile(path.join(base, "extensions", "frontend", "skills-lock.json"), "utf8"),
  );
  return { installed, locked: Object.keys(lock.external ?? {}).length };
}

export async function benchmarkHarness(base = root) {
  const skillStart = clock();
  const baseSkills = await readSkills(path.join(base, "skills"));
  const baseSkillsMs = clock() - skillStart;

  const frontendSkills = Object.keys(
    JSON.parse(
      await readFile(path.join(base, "extensions", "frontend", "skills-lock.json"), "utf8"),
    ).skills ?? {},
  ).sort();
  const agentsDirectory = path.join(base, "extensions", "frontend", "agents");
  const agentFiles = (await readdir(agentsDirectory)).filter((file) => file.endsWith(".md"));
  const frontendAgents = await Promise.all(
    agentFiles.map(async (file) => ({
      role: path.basename(file, ".md"),
      ...splitFrontmatter(await readFile(path.join(agentsDirectory, file), "utf8")),
    })),
  );

  const project = await mkdtemp(path.join(tmpdir(), "cruzness-harness-"));
  let config;
  const configTimes = [];
  try {
    await writeFile(
      path.join(project, "cruzness.yml"),
      await readFile(path.join(base, "cruzness.yml.example"), "utf8"),
    );
    for (let run = 0; run < CONFIG_RUNS; run += 1) {
      const start = clock();
      config = await readCruznessConfig(project);
      configTimes.push(clock() - start);
    }
  } finally {
    await rm(project, { recursive: true, force: true });
  }

  const staticText = [
    ...baseSkills.map((skill) => skill.content),
    ...frontendAgents.map((agent) => agent.content),
  ];
  const staticTextBytes = bytes(staticText);

  return {
    config: {
      milliseconds: Number(median(configTimes).toFixed(3)),
      runs: CONFIG_RUNS,
      frontend: config.extensions.frontend.enabled,
      development: config.development,
    },
    baseSkills: {
      count: baseSkills.length,
      ids: baseSkills.map(({ id }) => id),
      bytes: bytes(baseSkills.map((skill) => skill.content)),
      milliseconds: Number(baseSkillsMs.toFixed(3)),
    },
    frontendAgents: {
      count: frontendAgents.length,
      ids: frontendAgents.map(({ role }) => role).sort(),
      bytes: bytes(frontendAgents.map((agent) => agent.content)),
    },
    frontendSkills: {
      count: frontendSkills.length,
      ids: frontendSkills,
      bytes: 0,
      downloadedOnActivation: true,
    },
    externalSkills: await readExternalSkills(base),
    staticTextBytes,
    approximateTokens: Math.round(staticTextBytes / 4),
  };
}

function print(report) {
  const line = (label, value) => console.log(`${label.padEnd(28)} ${value}`);
  console.log("CruzNess harness benchmark (no model, no network)");
  line("config read (median)", `${report.config.milliseconds} ms`);
  line("base skills", `${report.baseSkills.count}, ${kilobytes(report.baseSkills.bytes)} KB`);
  line(
    "frontend agents",
    `${report.frontendAgents.count}, ${kilobytes(report.frontendAgents.bytes)} KB`,
  );
  line("frontend skills", `${report.frontendSkills.count}, downloaded when enabled`);
  line(
    "external skills",
    `${report.externalSkills.installed} installed / ${report.externalSkills.locked} locked`,
  );
  line(
    "static content",
    `${kilobytes(report.staticTextBytes)} KB (~${report.approximateTokens} tokens at 4 chars/token)`,
  );
}

const invoked =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const report = await benchmarkHarness();
  if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
  else print(report);
}
