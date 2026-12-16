import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { dockerOptions } from "../scripts/sonar/run-sonarqube-mcp.mjs";

const launcher = fileURLToPath(new URL("../scripts/sonar/run-sonarqube-mcp.mjs", import.meta.url));
const env = { ...process.env };
delete env.SONARQUBE_MCP_TOKEN;
delete env.SONARQUBE_TOKEN;

function project(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sonar local-"));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return dir;
}

function run(dir) {
  return spawnSync(process.execPath, [launcher, dir], { encoding: "utf8", env });
}

for (const [name, properties, message] of [
  ["missing properties", null, /sonar-project\.properties/],
  ["missing key", "sonar.sources=src\n", /sonar\.projectKey/],
  ["blank key", "sonar.projectKey= \r\nsonar.sources=src\r\n", /sonar\.projectKey/],
  ["missing user token", "sonar.projectKey=test\n", /SONARQUBE_MCP_TOKEN/],
]) {
  test(`SonarQube MCP fails before launching Docker: ${name}`, (t) => {
    const dir = project(properties === null ? {} : { "sonar-project.properties": properties });
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const result = run(dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  });
}

test("local MCP mounts the requested project read-only and passes credentials by name", (t) => {
  const dir = project({
    "sonar-project.properties": "  sonar.projectKey \t= demo   \r\nsonar.sources=src\r\n",
    ".env.local":
      "SONAR_NETWORK=project-net\nSONARQUBE_TOKEN=project-token\nSONAR_TOKEN=scan-only\n",
  });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const local = dockerOptions(dir, { SONARQUBE_TOKEN: "other-server" });
  assert.ok(local.args.includes("--network=project-net"));
  assert.ok(local.args.includes(`${dir.replaceAll("\\", "/")}:/app/mcp-workspace:ro`));
  assert.equal(local.env.SONARQUBE_PROJECT_KEY, "demo");
  assert.equal(local.env.SONARQUBE_TOKEN, "project-token");
  assert.equal(local.env.SONARQUBE_READ_ONLY, "true");
  for (const name of ["SONARQUBE_TOKEN", "SONARQUBE_PROJECT_KEY", "SONARQUBE_READ_ONLY"]) {
    assert.equal(local.args[local.args.indexOf(name) - 1], "-e");
  }
  assert.doesNotMatch(local.args.join(" "), /project-token|scan-only|other-server/);
  const override = dockerOptions(dir, {
    SONAR_NETWORK: "session-net",
    SONARQUBE_MCP_TOKEN: "session-token",
  });
  assert.ok(override.args.includes("--network=session-net"));
  assert.equal(override.env.SONARQUBE_TOKEN, "session-token");
  assert.equal(override.env.SONARQUBE_MCP_TOKEN, undefined);
});
