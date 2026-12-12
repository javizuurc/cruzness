import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { loadExtensionPackages } from "./extensions.mjs";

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

function mapping(value, key) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${key} must be a YAML mapping`);
  }
  return value;
}

function boolean(value, key) {
  if (typeof value !== "boolean") {
    throw new TypeError(`${key} must be a boolean`);
  }
  return value;
}

function normalizeChats(chats) {
  mapping(chats, "chats");
  for (const key of Object.keys(chats)) {
    if (key !== "notifications" && key !== "delete_days") {
      throw new TypeError(`chats.${key} is not supported (only notifications, delete_days)`);
    }
  }

  const notifications = boolean(chats.notifications ?? false, "chats.notifications");
  const deleteDays = chats.delete_days ?? null;
  if (deleteDays !== null && (!Number.isInteger(deleteDays) || deleteDays < 1)) {
    throw new TypeError("chats.delete_days must be a positive integer or null");
  }

  return { notifications, delete_days: deleteDays };
}

function normalizeRouter(router) {
  mapping(router, "router");
  for (const key of Object.keys(router)) {
    if (!["enabled", "overrides", "models", "tui"].includes(key)) {
      throw new TypeError(`router.${key} is not supported`);
    }
  }
  const overrides = structuredClone(mapping(router.overrides ?? {}, "router.overrides"));
  if (overrides.routing !== undefined) mapping(overrides.routing, "router.overrides.routing");
  if (overrides.routing?.classifier !== undefined) {
    mapping(overrides.routing.classifier, "router.overrides.routing.classifier");
  }
  const models = mapping(router.models ?? {}, "router.models");
  const tiers = ["fast", "medium", "heavy"];
  for (const [key, value] of Object.entries(models)) {
    if (key !== "classifier" && !tiers.includes(key)) {
      throw new TypeError(
        `router.models.${key} is not supported (classifier, fast, medium, heavy)`,
      );
    }
    if (typeof value !== "string" || value.trim() === "") {
      throw new TypeError(`router.models.${key} must be a 'provider/model' string`);
    }
  }
  const chosen = tiers.filter((tier) => models[tier]);
  if (chosen.length > 0) {
    if (!overrides.activePreset && chosen.length < tiers.length) {
      throw new TypeError(
        "router.models must define fast, medium and heavy, or set router.overrides.activePreset",
      );
    }
    const preset = (overrides.activePreset ??= "cruzness");
    overrides.presets = mapping(overrides.presets ?? {}, "router.overrides.presets");
    const entry = (overrides.presets[preset] = mapping(
      overrides.presets[preset] ?? {},
      `router.overrides.presets.${preset}`,
    ));
    for (const tier of chosen) {
      entry[tier] = {
        ...mapping(entry[tier] ?? {}, `router.overrides.presets.${preset}.${tier}`),
        model: models[tier],
      };
    }
  }
  if (models.classifier) {
    overrides.routing = {
      ...overrides.routing,
      classifier: { ...overrides.routing?.classifier, model: models.classifier },
    };
  }
  return {
    enabled: boolean(router.enabled ?? false, "router.enabled"),
    overrides,
    tui: mapping(router.tui ?? {}, "router.tui"),
  };
}

async function normalizeExtensions(config) {
  const configuredExtensions = mapping(config.extensions ?? {}, "extensions");
  const packages = await loadExtensionPackages();
  const reserved = [
    ...Object.keys(mcpServers),
    ...packages.flatMap(({ builtinNames }) => builtinNames),
  ];
  return Object.fromEntries(
    packages.map(({ name, normalize }) => {
      if (Object.hasOwn(config, name)) throw new TypeError(`${name} moved under extensions`);
      const settings = mapping(configuredExtensions[name] ?? {}, `extensions.${name}`);
      const enabled = boolean(settings.enabled ?? false, `extensions.${name}.enabled`);
      const servers = normalize(settings.tools ?? {}, reserved);
      reserved.push(...servers.map(({ name }) => name));
      return [name, { enabled, servers }];
    }),
  );
}

const legacyKeys = Object.entries({
  notifications: "notifications moved under chats.notifications",
  frontend_mcp: "frontend_mcp was replaced by frontendTools (rol -> servidor/definicion)",
  frontendTools: "frontendTools moved to extensions.frontend.tools",
});

export async function readCruznessConfig(directory) {
  const source = await readFile(path.join(directory, "cruzness.yml"), "utf8").catch((error) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  const config = mapping(parse(source) ?? {}, "cruzness.yml");
  for (const [key, message] of legacyKeys) {
    if (Object.hasOwn(config, key)) throw new TypeError(message);
  }

  const chats = normalizeChats(config.chats ?? {});
  const router = normalizeRouter(config.router ?? {});
  const extensions = await normalizeExtensions(config);
  const development = config.development ?? null;
  if (development !== null) {
    mapping(development, "development");
    if (development.method !== "sdd" || development.tool !== "spec-kit") {
      throw new TypeError("development must select method sdd with tool spec-kit");
    }
  }

  return { chats, router, extensions, development };
}
