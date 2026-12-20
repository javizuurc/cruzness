import { createExtensionPackage, validateLocalCommand } from "../../src/extension-package.mjs";

const playwrightBase = {
  type: "local",
  command: ["npx", "-y", "@playwright/mcp@latest"],
  disabled: false,
};

const chromeDevtools = {
  type: "local",
  command: [
    "npx",
    "-y",
    "chrome-devtools-mcp@latest",
    "--headless",
    "--isolated",
    "--no-usage-statistics",
  ],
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
    "ghcr.io/javizuurc/imagetooling:latest",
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

function normalizeImagetooling(settings) {
  const label = "extensions.frontend.imagetooling";
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw new TypeError(`${label} must be a YAML mapping`);
  }
  const {
    type,
    command,
    enabled = true,
    protocol = imagetoolingBase.protocol,
    ...options
  } = settings;
  for (const key of Object.keys(options)) {
    if (key !== "cwd" && key !== "environment")
      throw new TypeError(`${label}.${key} is not supported`);
  }
  if (typeof enabled !== "boolean") throw new TypeError(`${label}.enabled must be a boolean`);
  if (Object.hasOwn(settings, "enabled") && Object.keys(settings).length === 1) {
    return { ...imagetoolingBase, disabled: !enabled };
  }
  if (type !== "local") throw new TypeError(`${label} requires type "local"`);
  validateLocalCommand(command, label);
  if (!["legacy", "auto", imagetoolingBase.protocol].includes(protocol)) {
    throw new TypeError(`${label} protocol must be legacy, auto or ${imagetoolingBase.protocol}`);
  }
  const { environment, cwd } = options;
  if (cwd !== undefined && (typeof cwd !== "string" || !cwd.trim())) {
    throw new TypeError(`${label} cwd must be a non-empty string`);
  }
  if (
    environment !== undefined &&
    (!environment ||
      typeof environment !== "object" ||
      Array.isArray(environment) ||
      Object.values(environment).some((value) => typeof value !== "string"))
  ) {
    throw new TypeError(`${label} environment must be a mapping of strings`);
  }
  return { type, command, protocol, disabled: !enabled, ...options };
}

function imagetoolingConfig(settings, projectRoot) {
  const config = settings === undefined ? imagetoolingBase : normalizeImagetooling(settings);
  const marker = "__PROJECT_DIRECTORY__";
  if (!config.command.some((arg) => arg.includes(marker))) return config;
  if (!projectRoot) return { ...config, disabled: true };
  return {
    ...config,
    command: config.command.map((arg) => arg.replaceAll(marker, () => projectRoot)),
  };
}

const builtinServers = {
  playwright: playwrightBase,
  "chrome-devtools": chromeDevtools,
  imagetooling: imagetoolingConfig,
  storybook,
  "open-pencil": openPencil,
  "osp-marketing-tools": ospMarketingTools,
};
export default createExtensionPackage({
  name: "frontend",
  agentTools: {
    frontend: ["read", "glob", "grep", "edit", "skill"],
  },
  roleAliases: { ui: "frontend", seo: "frontend", analytics: "frontend" },
  singleRoles: ["seo"],
  builtinServers,
  builtinRole: "frontend",
});
