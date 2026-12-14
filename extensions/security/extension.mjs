import { createExtensionPackage } from "../../src/extension-package.mjs";

// REA is always available; SonarQube is an explicit project opt-in.
const rea = {
  type: "local",
  command: ["npx", "-y", "rea-agents@6.10.1", "mcp"],
  disabled: false,
};

function sonarqube(settings) {
  if (settings === undefined) return null;
  if (typeof settings?.enabled !== "boolean" || Object.keys(settings).length !== 1) {
    throw new TypeError("extensions.security.sonarqube only accepts enabled: true or false");
  }
  if (!settings.enabled) return null;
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
      "sonarsource/sonarqube-mcp:1.34.0.5518",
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
