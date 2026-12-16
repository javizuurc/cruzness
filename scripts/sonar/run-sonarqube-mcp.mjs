import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { sonarqubeImage } from "../../extensions/security/sonarqube.mjs";

function readLocalEnv(workspace) {
  try {
    return parseEnv(readFileSync(resolve(workspace, ".env.local"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

export function dockerOptions(workspace, env) {
  let properties;
  try {
    properties = readFileSync(resolve(workspace, "sonar-project.properties"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error(
        `no hay sonar-project.properties en ${workspace}; pasa la ruta del proyecto como primer argumento.`,
      );
    }
    throw error;
  }

  const projectKey = properties.match(/^[ \t]*sonar\.projectKey[ \t]*=(.*)$/m)?.[1].trim();
  if (!projectKey) throw new Error("falta sonar.projectKey en sonar-project.properties.");

  const localEnv = readLocalEnv(workspace);
  // Prefer the workspace's fallback over a generic token inherited from another server.
  const token =
    env.SONARQUBE_MCP_TOKEN?.trim() ||
    localEnv.SONARQUBE_MCP_TOKEN?.trim() ||
    localEnv.SONARQUBE_TOKEN?.trim() ||
    env.SONARQUBE_TOKEN?.trim();

  if (!token) {
    throw new Error(
      "define SONARQUBE_MCP_TOKEN (o SONARQUBE_TOKEN) en el entorno o en .env.local antes de iniciar el cliente MCP.",
    );
  }

  // Same default as compose.sonar.local.yml; keep both in sync.
  const network =
    env.SONAR_NETWORK?.trim() || localEnv.SONAR_NETWORK?.trim() || "cruzness-sonarqube";
  const workspaceMount = `${workspace.replaceAll("\\", "/")}:/app/mcp-workspace:ro`;
  const args = [
    "run",
    "--init",
    "--rm",
    "-i",
    `--network=${network}`,
    "-e",
    "SONARQUBE_TOKEN",
    "-e",
    "SONARQUBE_URL",
    "-e",
    "SONARQUBE_PROJECT_KEY",
    "-e",
    "SONARQUBE_TOOLSETS",
    "-e",
    "SONARQUBE_READ_ONLY",
    "-v",
    workspaceMount,
    sonarqubeImage,
  ];

  const serverEnv = {
    ...env,
    SONARQUBE_TOKEN: token,
    SONARQUBE_URL: "http://sonarqube:9000",
    SONARQUBE_PROJECT_KEY: projectKey,
    SONARQUBE_TOOLSETS:
      "analysis,issues,quality-gates,measures,coverage,security-hotspots,duplications,rules",
    SONARQUBE_READ_ONLY: "true",
  };
  delete serverEnv.SONARQUBE_MCP_TOKEN;
  return { args, env: serverEnv };
}

if (import.meta.main) {
  try {
    const { args, env } = dockerOptions(resolve(process.argv[2] ?? "."), process.env);
    const server = spawn("docker", args, { stdio: "inherit", env });
    server.on("error", (error) => {
      console.error(`SonarQube MCP: no se pudo iniciar Docker: ${error.message}`);
      process.exitCode = 1;
    });
    server.on("exit", (code, signal) => {
      if (signal) {
        process.kill(process.pid, signal);
        return;
      }
      process.exitCode = code ?? 1;
    });
  } catch (error) {
    console.error(`SonarQube MCP: ${error.message}`);
    process.exitCode = 1;
  }
}
