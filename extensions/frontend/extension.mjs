import { fileURLToPath } from "node:url";
import { createExtensionPackage, validateLocalCommand } from "../../src/extension-package.mjs";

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

function browserDisabled(settings, label, defaultDisabled, options = []) {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw new TypeError(`${label} must be a YAML mapping`);
  }
  const { enabled, disabled } = settings;
  for (const key of Object.keys(settings)) {
    if (key !== "enabled" && key !== "disabled" && !options.includes(key))
      throw new TypeError(`${label}.${key} is not supported`);
  }
  if (enabled !== undefined && disabled !== undefined)
    throw new TypeError(`${label}: choose enabled or disabled`);
  if (enabled !== undefined && typeof enabled !== "boolean")
    throw new TypeError(`${label}.enabled must be a boolean`);
  if (disabled !== undefined && typeof disabled !== "boolean")
    throw new TypeError(`${label}.disabled must be a boolean`);
  return enabled === undefined ? (disabled ?? defaultDisabled) : !enabled;
}

function bloodBrowser(settings = {}, playwrightSettings) {
  const label = "extensions.frontend.blood-browser";
  const disabled = browserDisabled(settings, label, false, [
    "backend",
    "version",
    "port",
    "command",
  ]);
  const {
    backend = "npx",
    version = "0.1.14",
    port,
    command = backend === "npx" ? ["npx"] : backend === "docker" ? ["docker"] : ["blood-browser"],
  } = settings;
  if (!["npx", "local", "docker"].includes(backend))
    throw new TypeError(`${label}.backend must be npx, local or docker`);
  if (typeof version !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new TypeError(`${label}.version must be an exact semver version`);
  }
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new TypeError(`${label}.port must be an integer from 1 to 65535`);
  }
  validateLocalCommand(command, `${label}.command`);
  const playwright = playwrightSettings !== undefined;
  const clientDisabled =
    playwright && browserDisabled(playwrightSettings, "extensions.frontend.playwright", false);
  return {
    type: "local",
    disabled: disabled || clientDisabled,
    command: [
      "node",
      fileURLToPath(new URL("./blood-browser.mjs", import.meta.url)),
      JSON.stringify({ backend, command, version, port: playwright ? undefined : port }),
      ...(playwright ? ["playwright"] : []),
    ],
  };
}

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
  "blood-browser": (settings) => bloodBrowser(settings),
  playwright: (settings = {}, _directory, frontend) =>
    bloodBrowser(frontend["blood-browser"], settings),
  "chrome-devtools": (settings = {}) => ({
    ...chromeDevtools,
    disabled: browserDisabled(settings, "extensions.frontend.chrome-devtools", true),
  }),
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
