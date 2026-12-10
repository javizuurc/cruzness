import { createExtensionPackage } from "../../src/extension-package.mjs";

// Dokploy ships with the package, like SonarQube in security: the URL and API
// key come from the OpenCode process environment (see .env.example). Tags keep
// the 500+ upstream tools to the read surface the release agent needs.
const dokploy = {
  type: "local",
  command: ["npx", "-y", "@dokploy/mcp@0.30.7"],
  environment: {
    DOKPLOY_URL: "{env:DOKPLOY_URL}",
    DOKPLOY_API_KEY: "{env:DOKPLOY_API_KEY}",
    DOKPLOY_ENABLED_TAGS: "project,application,deployment",
    DOKPLOY_REDACT_ENV: "true",
  },
  disabled: false,
};

const builtinServers = {
  dokploy: () => ({ ...dokploy }),
};
export default createExtensionPackage({
  name: "deploy",
  agentTools: {
    ci: ["read", "glob", "grep", "edit", "skill"],
    release: ["read", "glob", "grep", "skill"],
  },
  // The API key inherits its Dokploy user's permissions, so the agent gets
  // named read tools instead of the whole server namespace.
  agentMcpTools: {
    ci: { github: ["actions_list", "actions_get", "get_job_logs"] },
    release: {
      dokploy: [
        "project-all",
        "application-one",
        "application-readLogs",
        "deployment-all",
        "deployment-readLogs",
      ],
    },
  },
  builtinServers,
  builtinRole: "release",
});
