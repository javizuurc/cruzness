import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { deployBuiltinMcpNames, normalizeDeployTools } from "./deploy-config.mjs";
import {
  frontendBuiltinMcpNames,
  frontendCustomMcpNames,
  normalizeFrontendTools,
} from "./frontend-config.mjs";
import {
  normalizeSecurityTools,
  securityBuiltinMcpNames,
  securityCustomMcpNames,
} from "./security-config.mjs";

export {
  deployAgentPermissions,
  deployAgentRoles,
  normalizeDeployTools,
  registerDeployMcpServers,
} from "./deploy-config.mjs";
export {
  frontendAgentRoles,
  frontendAgentPermissions,
  normalizeFrontendTools,
  registerFrontendMcpServers,
} from "./frontend-config.mjs";
export {
  normalizeSecurityTools,
  registerSecurityMcpServers,
  securityAgentPermissions,
  securityAgentRoles,
} from "./security-config.mjs";

const mcpServers = {
  context7: {
    type: "remote",
    url: "https://mcp.context7.com/mcp",
  },
  github: {
    type: "remote",
    url: "https://api.githubcopilot.com/mcp/",
    oauth: false,
  },
  "codebase-memory": {
    type: "local",
    command: ["npx", "-y", "codebase-memory-mcp"],
  },
  git: {
    type: "local",
    command: ["npx", "-y", "@cyanheads/git-mcp-server@latest"],
  },
  mermaid: {
    type: "local",
    command: ["npx", "-y", "@fay-i/mermaid-mcp", "./data/mermaid-artifacts"],
    environment: { STORAGE_TYPE: "local" },
  },
};

export function registerCruznessMcpServers(context, environment = process.env) {
  const githubAuth = environment.GITHUB_PERSONAL_ACCESS_TOKEN;
  const projectDirectory = context.location?.directory ?? process.cwd();
  const servers = {
    ...mcpServers,
    git: {
      ...mcpServers.git,
      environment: { GIT_BASE_DIR: projectDirectory },
    },
    github: {
      ...mcpServers.github,
      ...(githubAuth ? { headers: { Authorization: `Bearer ${githubAuth}` } } : { disabled: true }),
    },
  };

  return context.mcp.transform((editor) => {
    for (const [name, config] of Object.entries(servers)) {
      editor.set(name, config);
    }
  });
}

export async function readProjectGitHubToken(directory, environment) {
  const env = environment ?? process.env;
  if (directory) {
    try {
      const source = await readFile(path.join(directory, ".env.local"), "utf8");
      const assignment = source.match(
        /^\s*(?:export\s+)?GITHUB_PERSONAL_ACCESS_TOKEN\s*\x3d\s*(.*?)\s*$/m,
      );
      if (assignment) {
        let value = assignment[1];
        if (
          value.length >= 2 &&
          ((value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'")))
        ) {
          value = value.slice(1, -1);
        }
        if (value) return value;
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return env.GITHUB_PERSONAL_ACCESS_TOKEN;
}

export async function readCruznessConfig(directory) {
  let source;
  try {
    source = await readFile(path.join(directory, "cruzness.yml"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      return {
        chats: { notifications: false, delete_days: null },
        frontend: false,
        frontendTools: {},
        security: false,
        securityTools: {},
        deploy: false,
        deployTools: {},
        development: null,
      };
    }
    throw error;
  }

  const config = parse(source) ?? {};
  if (typeof config !== "object" || Array.isArray(config)) {
    throw new TypeError("cruzness.yml must contain a YAML mapping");
  }

  if (config.notifications !== undefined) {
    throw new TypeError("notifications moved under chats.notifications");
  }

  const chats = config.chats ?? {};
  if (typeof chats !== "object" || Array.isArray(chats)) {
    throw new TypeError("chats must be a YAML mapping");
  }

  for (const key of Object.keys(chats)) {
    if (key !== "notifications" && key !== "delete_days") {
      throw new TypeError(`chats.${key} is not supported (only notifications, delete_days)`);
    }
  }

  const chatNotifications = chats.notifications ?? false;
  if (typeof chatNotifications !== "boolean") {
    throw new TypeError("chats.notifications must be a boolean");
  }

  const deleteDays = chats.delete_days ?? null;
  if (deleteDays !== null && (!Number.isInteger(deleteDays) || deleteDays < 1)) {
    throw new TypeError("chats.delete_days must be a positive integer or null");
  }

  const extensions = config.extensions ?? {};
  if (typeof extensions !== "object" || Array.isArray(extensions)) {
    throw new TypeError("extensions must be a YAML mapping");
  }
  if (config.frontend !== undefined) {
    throw new TypeError("frontend moved under extensions");
  }
  if (config.security !== undefined) {
    throw new TypeError("security moved under extensions");
  }
  if (config.deploy !== undefined) {
    throw new TypeError("deploy moved under extensions");
  }

  const frontendConfig = extensions.frontend ?? {};
  if (typeof frontendConfig !== "object" || Array.isArray(frontendConfig)) {
    throw new TypeError("extensions.frontend must be a YAML mapping");
  }

  const frontend = frontendConfig.enabled ?? false;
  if (typeof frontend !== "boolean") {
    throw new TypeError("extensions.frontend.enabled must be a boolean");
  }

  if (config.frontend_mcp !== undefined) {
    throw new TypeError("frontend_mcp was replaced by frontendTools (rol -> servidor/definicion)");
  }
  if (config.frontendTools !== undefined) {
    throw new TypeError("frontendTools moved to extensions.frontend.tools");
  }
  const frontendTools = normalizeFrontendTools(frontendConfig.tools ?? {}, [
    ...Object.keys(mcpServers),
    ...securityBuiltinMcpNames,
    ...deployBuiltinMcpNames,
  ]);

  const securityConfig = extensions.security ?? {};
  if (typeof securityConfig !== "object" || Array.isArray(securityConfig)) {
    throw new TypeError("extensions.security must be a YAML mapping");
  }

  const security = securityConfig.enabled ?? false;
  if (typeof security !== "boolean") {
    throw new TypeError("extensions.security.enabled must be a boolean");
  }
  const securityTools = normalizeSecurityTools(securityConfig.tools ?? {}, [
    ...Object.keys(mcpServers),
    ...frontendBuiltinMcpNames,
    ...frontendCustomMcpNames(frontendTools),
    ...deployBuiltinMcpNames,
  ]);

  const deployConfig = extensions.deploy ?? {};
  if (typeof deployConfig !== "object" || Array.isArray(deployConfig)) {
    throw new TypeError("extensions.deploy must be a YAML mapping");
  }

  const deploy = deployConfig.enabled ?? false;
  if (typeof deploy !== "boolean") {
    throw new TypeError("extensions.deploy.enabled must be a boolean");
  }
  const deployTools = normalizeDeployTools(deployConfig.tools ?? {}, [
    ...Object.keys(mcpServers),
    ...frontendBuiltinMcpNames,
    ...frontendCustomMcpNames(frontendTools),
    ...securityBuiltinMcpNames,
    ...securityCustomMcpNames(securityTools),
  ]);

  const development = config.development ?? null;
  if (development !== null) {
    if (typeof development !== "object" || Array.isArray(development)) {
      throw new TypeError("development must be a YAML mapping");
    }
    if (development.method !== "sdd" || development.tool !== "spec-kit") {
      throw new TypeError("development must select method sdd with tool spec-kit");
    }
  }

  return {
    chats: { notifications: chatNotifications, delete_days: deleteDays },
    frontend,
    frontendTools,
    security,
    securityTools,
    deploy,
    deployTools,
    development,
  };
}
