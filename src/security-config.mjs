import { createExtensionPackage } from "./extension-package.mjs";

const roles = ["appsec", "pentest"];
export const securityAgentRoles = [...roles];

// REA and SonarQube are part of the package, not yml options. SonarQube's
// token and URL come from the OpenCode process environment (see .env.example).
const rea = {
  type: "local",
  command: ["npx", "-y", "rea-agents@6.9.0", "mcp"],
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
    "sonarsource/sonarqube-mcp",
  ],
  disabled: false,
};

const builtinServers = {
  rea: () => ({ ...rea }),
  sonarqube: () => ({ ...sonarqube }),
};
export const securityBuiltinMcpNames = Object.keys(builtinServers);

const securityPackage = createExtensionPackage({
  label: "extensions.security.tools",
  roles,
  agentTools: {
    appsec: ["read", "glob", "grep", "skill"],
    pentest: ["read"],
  },
  noAgentMcp: ["pentest"],
  singleRoles: ["pentest"],
  builtinServers,
  builtinRole: "appsec",
});

export const normalizeSecurityTools = securityPackage.normalize;
export const securityAgentPermissions = securityPackage.agentPermissions;
export const registerSecurityMcpServers = securityPackage.registerMcpServers;
export function securityCustomMcpNames(tools) {
  return Array.from(securityPackage.customServers(tools), ({ name }) => name);
}
