import { fileURLToPath } from "node:url";
import { createExtensionPackage } from "../../src/extension-package.mjs";
import { sonarqubeImage } from "./sonarqube.mjs";

// REA is always available; SonarQube is an explicit project opt-in.
const rea = {
  type: "local",
  command: ["npx", "-y", "rea-agents@6.10.1", "mcp"],
  disabled: false,
};

function sonarqube(settings, directory) {
  if (settings === undefined) return null;
  if (
    typeof settings?.enabled !== "boolean" ||
    Object.keys(settings).some((key) => !["enabled", "local"].includes(key)) ||
    (Object.hasOwn(settings, "local") && typeof settings.local !== "boolean")
  ) {
    throw new TypeError(
      "extensions.security.sonarqube only accepts enabled and optional local booleans",
    );
  }
  if (!settings.enabled) return null;
  if (settings.local) {
    return {
      type: "local",
      command: [
        "node",
        fileURLToPath(new URL("../../scripts/sonar/run-sonarqube-mcp.mjs", import.meta.url)),
        directory ?? ".",
      ],
    };
  }
  return {
    type: "local",
    command: [
      "docker",
      "run",
      "-i",
      "--rm",
      "--init",
      "-e",
      "SONARQUBE_TOKEN",
      "-e",
      process.env.SONARQUBE_URL?.trim()
        ? "SONARQUBE_URL"
        : "SONARQUBE_URL=http://host.docker.internal:9000",
      "-e",
      "SONARQUBE_ORG",
      sonarqubeImage,
    ],
  };
}

export default createExtensionPackage({
  name: "security",
  agentTools: {
    appsec: ["read", "glob", "grep", "skill"],
    pentest: ["read"],
  },
  noAgentMcp: ["pentest"],
  singleRoles: ["pentest"],
  builtinServers: { rea, sonarqube },
  builtinRole: "appsec",
});
