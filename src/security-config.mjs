import { createExtensionPackage } from "./extension-package.mjs";

const roles = ["appsec", "pentest"];
export const securityAgentRoles = [...roles];

// SonarQube is part of the package, not a yml option. The token and URL come
// from the OpenCode process environment (see .env.example); Docker inherits
// them through `-e NAME` without putting secrets in the config.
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

const builtinServers = { sonarqube: () => ({ ...sonarqube }) };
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
