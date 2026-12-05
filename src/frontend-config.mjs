import { createExtensionPackage } from "./extension-package.mjs";

const roles = ["seo", "analytics", "ui"];
export const frontendAgentRoles = [...roles];

const playwrightBase = {
  type: "local",
  command: ["npx", "-y", "@playwright/mcp@latest"],
  disabled: false,
};

const imagetoolingBase = {
  type: "local",
  protocol: "2026-07-28",
  command: [
    "docker",
    "run",
    "-i",
    "--rm",
    "--workdir",
    "/workspace",
    "--mount",
    "type=bind,src=__PROJECT_DIRECTORY__,dst=/workspace",
    "imagetooling",
  ],
  disabled: false,
};

const storybook = {
  type: "local",
  command: ["npx", "-y", "storybook-mcp@0.5.1"],
  environment: { STORYBOOK_URL: "http://localhost:6006/index.json" },
  disabled: false,
};
const openPencil = {
  type: "local",
  command: ["npx", "-y", "-p", "@open-pencil/mcp", "openpencil-mcp"],
  disabled: false,
};
const ospMarketingTools = {
  type: "local",
  command: ["docker", "run", "-i", "--rm", "mcp/osp_marketing_tools"],
  disabled: false,
};

function imagetoolingConfig(projectRoot) {
  if (!projectRoot) return { ...imagetoolingBase, disabled: true };
  return {
    ...imagetoolingBase,
    command: imagetoolingBase.command.map((arg) =>
      arg === "type=bind,src=__PROJECT_DIRECTORY__,dst=/workspace"
        ? `type=bind,src=${projectRoot},dst=/workspace`
        : arg,
    ),
    disabled: false,
  };
}

const builtinServers = {
  playwright: () => ({ ...playwrightBase }),
  imagetooling: imagetoolingConfig,
  storybook: () => ({ ...storybook }),
  "open-pencil": () => ({ ...openPencil }),
  "osp-marketing-tools": () => ({ ...ospMarketingTools }),
};
export const frontendBuiltinMcpNames = Object.keys(builtinServers);

const frontendPackage = createExtensionPackage({
  label: "extensions.frontend.tools",
  roles,
  agentTools: {
    seo: ["read", "glob", "grep", "edit", "skill"],
    analytics: ["read"],
    ui: ["read", "glob", "grep", "edit", "skill"],
  },
  singleRoles: ["seo"],
  builtinServers,
  builtinRole: "ui",
  builtinRoles: { "osp-marketing-tools": "seo" },
});

export function normalizeFrontendTools(tools = {}, reserved = []) {
  return frontendPackage.normalize(tools, reserved);
}
export function frontendCustomMcpNames(tools) {
  return Array.from(frontendPackage.customServers(tools), ({ name }) => name);
}

export function frontendAgentPermissions(tools = {}) {
  return frontendPackage.agentPermissions(tools);
}

export function registerFrontendMcpServers(context, options = {}) {
  const { enabled = false } = options;
  if (!enabled) return;
  if (options.servers !== undefined) {
    throw new TypeError("frontend_mcp was replaced by frontendTools (rol -> servidor/definicion)");
  }
  return frontendPackage.registerMcpServers(context, options);
}
