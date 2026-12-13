import { createExtensionPackage } from "../../src/extension-package.mjs";

// REA and SonarQube are part of the package, not yml options. SonarQube's
// token, URL and optional org come from the OpenCode process environment
// (see .env.example).
const rea = {
  type: "local",
  command: ["npx", "-y", "rea-agents@6.10.1", "mcp"],
  disabled: false,
};

const sonarqube = {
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
    "SONARQUBE_URL",
    "-e",
    "SONARQUBE_ORG",
    "sonarsource/sonarqube-mcp",
  ],
  disabled: false,
};

const builtinServers = {
  rea: () => ({ ...rea }),
  sonarqube: () => ({ ...sonarqube }),
};
export default createExtensionPackage({
  name: "security",
  agentTools: {
    appsec: ["read", "glob", "grep", "skill"],
    pentest: ["read"],
  },
  noAgentMcp: ["pentest"],
  singleRoles: ["pentest"],
  builtinServers,
  builtinRole: "appsec",
});
