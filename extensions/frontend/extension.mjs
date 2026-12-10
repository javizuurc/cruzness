import { createExtensionPackage } from "../../src/extension-package.mjs";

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
export default createExtensionPackage({
  name: "frontend",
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
