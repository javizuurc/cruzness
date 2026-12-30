import { open } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { loadExtensionPackages } from "./extensions.mjs";
import { codebaseMemoryVersion } from "./codebase-memory.mjs";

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
    command: ["npx", "-y", `codebase-memory-mcp@${codebaseMemoryVersion}`],
  },
  mermaid: {
    type: "local",
    command: ["npx", "-y", "@fay-i/mermaid-mcp", "./data/mermaid-artifacts"],
    environment: { STORAGE_TYPE: "local" },
  },
};

export function registerCruznessMcpServers(context, environment = process.env) {
  const githubAuth = environment.GITHUB_PERSONAL_ACCESS_TOKEN;
  const servers = {
    ...mcpServers,
    github: {
      ...mcpServers.github,
      ...(githubAuth ? { headers: { Authorization: `Bearer ${githubAuth}` } } : { disabled: true }),
    },
  };

  return context.mcp.transform((editor) => {
    for (const [name, config] of Object.entries(servers)) {
      if (editor.get?.(name)) continue;
      editor.set(name, config);
    }
  });
}

const maxConfigBytes = 1024 * 1024;
const maxConfigDepth = 64;
const maxConfigEntries = 100_000;
const dangerousKeys = new Set(["__proto__", "prototype", "constructor"]);

async function readConfigSource(directory) {
  const file = await open(path.join(directory, "cruzness.yml"), "r").catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!file) return "";
  try {
    const buffer = Buffer.alloc(maxConfigBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > maxConfigBytes) {
      throw new TypeError(`cruzness.yml must not exceed ${maxConfigBytes} bytes`);
    }
    return buffer.toString("utf8", 0, length);
  } finally {
    await file.close();
  }
}

function validateJson(
  value,
  key = "cruzness.yml",
  state = { ancestors: new WeakSet(), entries: 0 },
  depth = 0,
) {
  if (++state.entries > maxConfigEntries || depth > maxConfigDepth) {
    throw new TypeError(
      "cruzness.yml exceeds the maximum configuration depth or number of entries",
    );
  }
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (
    typeof value !== "object" ||
    (!Array.isArray(value) &&
      Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null)
  ) {
    throw new TypeError(`${key} must contain only JSON values (finite numbers and plain mappings)`);
  }
  if (state.ancestors.has(value)) throw new TypeError(`${key} must not contain cycles`);
  state.ancestors.add(value);
  for (const [name, entry] of Object.entries(value)) {
    if (dangerousKeys.has(name)) {
      throw new TypeError(`${key}.${name} is not a safe configuration key`);
    }
    validateJson(entry, `${key}.${name}`, state, depth + 1);
  }
  state.ancestors.delete(value);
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

function safeBranch(value, key) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    /\s|\.{2}|^-|@\{|\.lock$|^[/]|[/]$|[/]{2}/u.test(value)
  ) {
    throw new TypeError(`${key} must be a non-empty safe branch name`);
  }
  return value;
}

function normalizeMaintenance(maintenance) {
  mapping(maintenance, "maintenance");
  const allowed = [
    "enabled",
    "interval_minutes",
    "run_on_startup",
    "dry_run",
    "heartbeat_timeout_minutes",
    "closed_retention_days",
    "default_base",
    "protected_branches",
    "tasks_file",
    "closed_states",
  ];
  for (const key of Object.keys(maintenance)) {
    if (!allowed.includes(key)) throw new TypeError(`maintenance.${key} is not supported`);
  }
  const integer = (key, fallback, min, max) => {
    const value = maintenance[key] ?? fallback;
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new TypeError(`maintenance.${key} must be an integer between ${min} and ${max}`);
    }
    return value;
  };
  const protectedBranches = maintenance.protected_branches ?? ["main", "master", "develop"];
  if (!Array.isArray(protectedBranches)) {
    throw new TypeError("maintenance.protected_branches must be an array of safe branch names");
  }
  const closedStates = maintenance.closed_states ?? [
    "closed",
    "completed",
    "done",
    "failed",
    "cancelled",
    "canceled",
  ];
  if (
    !Array.isArray(closedStates) ||
    closedStates.some(
      (state) =>
        typeof state !== "string" ||
        state.trim() === "" ||
        [...state].some(
          (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
        ),
    )
  ) {
    throw new TypeError("maintenance.closed_states must be an array of non-empty safe strings");
  }
  const tasksFile = maintenance.tasks_file ?? null;
  if (tasksFile !== null && (typeof tasksFile !== "string" || tasksFile.trim() === "")) {
    throw new TypeError("maintenance.tasks_file must be a non-empty string or null");
  }
  return {
    enabled: boolean(maintenance.enabled ?? true, "maintenance.enabled"),
    interval_minutes: integer("interval_minutes", 60, 1, 1440),
    run_on_startup: boolean(maintenance.run_on_startup ?? true, "maintenance.run_on_startup"),
    dry_run: boolean(maintenance.dry_run ?? false, "maintenance.dry_run"),
    heartbeat_timeout_minutes: integer("heartbeat_timeout_minutes", 30, 1, 1440),
    closed_retention_days: integer("closed_retention_days", 7, 1, 365),
    default_base: safeBranch(maintenance.default_base ?? "main", "maintenance.default_base"),
    protected_branches: protectedBranches.map((branch, index) =>
      safeBranch(branch, `maintenance.protected_branches[${index}]`),
    ),
    tasks_file: tasksFile,
    closed_states: closedStates,
  };
}

function model(value, key) {
  if (typeof value !== "string" || !/^[^\s/]+\/[^\s]+$/.test(value)) {
    throw new TypeError(`${key} must be a 'provider/model' string`);
  }
}

const telemetryLevels = ["off", "basic", "advanced"];

function normalizeChats(chats) {
  mapping(chats, "chats");
  for (const key of Object.keys(chats)) {
    if (!["notifications", "delete_days", "telemetry", "telemetry_days"].includes(key)) {
      throw new TypeError(
        `chats.${key} is not supported (only notifications, delete_days, telemetry, telemetry_days)`,
      );
    }
  }

  // Keep the old field readable so existing project configs still load.
  const notifications = boolean(chats.notifications ?? false, "chats.notifications");
  const deleteDays = chats.delete_days ?? null;
  if (deleteDays !== null && (!Number.isInteger(deleteDays) || deleteDays < 1)) {
    throw new TypeError("chats.delete_days must be a positive integer or null");
  }

  // Absent telemetry means off: nothing is captured unless the project opts in.
  const telemetry = chats.telemetry ?? "off";
  if (!telemetryLevels.includes(telemetry)) {
    throw new TypeError("chats.telemetry must be one of off, basic, advanced");
  }
  const telemetryDays = chats.telemetry_days ?? 30;
  if (!Number.isInteger(telemetryDays) || telemetryDays < 1 || telemetryDays > 365) {
    throw new TypeError("chats.telemetry_days must be an integer between 1 and 365");
  }

  return {
    notifications,
    delete_days: deleteDays,
    telemetry,
    telemetry_days: telemetryDays,
  };
}

function normalizeRouter(router) {
  mapping(router, "router");
  for (const key of Object.keys(router)) {
    if (!["enabled", "overrides", "models", "tui"].includes(key)) {
      throw new TypeError(`router.${key} is not supported`);
    }
  }
  const overrides = { ...mapping(router.overrides ?? {}, "router.overrides") };
  if (Object.hasOwn(overrides, "activePreset")) {
    const preset = overrides.activePreset;
    if (typeof preset !== "string" || preset.trim() === "" || dangerousKeys.has(preset)) {
      throw new TypeError("router.overrides.activePreset must be a non-empty, safe preset name");
    }
  }
  const tiers = ["fast", "medium", "heavy"];
  if (overrides.subagentTiers !== undefined) {
    const key = "router.overrides.subagentTiers";
    for (const [agent, tier] of Object.entries(mapping(overrides.subagentTiers, key))) {
      if (!agent.trim() || typeof tier !== "string" || !tier.trim()) {
        throw new TypeError(`${key} must map agent names to non-empty tier names`);
      }
    }
  }
  if (overrides.presets !== undefined) {
    mapping(overrides.presets, "router.overrides.presets");
    for (const [name, preset] of Object.entries(overrides.presets)) {
      const key = `router.overrides.presets.${name}`;
      mapping(preset, key);
      for (const tier of tiers) {
        if (preset[tier] === undefined) continue;
        const entry = mapping(preset[tier], `${key}.${tier}`);
        if (entry.model !== undefined) model(entry.model, `${key}.${tier}.model`);
      }
    }
  }
  if (overrides.routing !== undefined) mapping(overrides.routing, "router.overrides.routing");
  for (const key of ["classifier", "executor", "outcomes"]) {
    if (overrides.routing?.[key] !== undefined) {
      mapping(overrides.routing[key], `router.overrides.routing.${key}`);
    }
  }
  if (overrides.routing?.classifier?.model !== undefined) {
    model(overrides.routing.classifier.model, "router.overrides.routing.classifier.model");
  }
  const models = mapping(router.models ?? {}, "router.models");
  for (const [key, value] of Object.entries(models)) {
    if (key !== "classifier" && !tiers.includes(key)) {
      throw new TypeError(
        `router.models.${key} is not supported (classifier, fast, medium, heavy)`,
      );
    }
    model(value, `router.models.${key}`);
  }
  const chosen = tiers.filter((tier) => models[tier]);
  if (chosen.length > 0) {
    if (!overrides.activePreset && chosen.length < tiers.length) {
      throw new TypeError(
        "router.models must define fast, medium and heavy, or set router.overrides.activePreset",
      );
    }
    const preset = (overrides.activePreset ??= "cruzness");
    // YAML aliases may share a preset. Only update the selected one.
    const entry = { ...overrides.presets?.[preset] };
    overrides.presets = { ...overrides.presets, [preset]: entry };
    for (const tier of chosen) {
      entry[tier] = { ...entry[tier], model: models[tier] };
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

async function normalizeExtensions(config, directory) {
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
      const servers = normalize(settings, reserved, directory);
      reserved.push(...servers.map(({ name }) => name));
      return [name, { enabled, servers }];
    }),
  );
}

const legacyKeys = Object.entries({
  notifications: "notifications are now controlled by OpenCode",
  frontend_mcp: "frontend_mcp was replaced by frontendTools (rol -> servidor/definicion)",
  frontendTools: "frontendTools moved to extensions.frontend.tools",
});

export async function readCruznessConfig(directory) {
  const source = await readConfigSource(directory);
  const parsed = parse(source);
  validateJson(parsed ?? {});
  const config = mapping(parsed ?? {}, "cruzness.yml");
  for (const [key, message] of legacyKeys) {
    if (Object.hasOwn(config, key)) throw new TypeError(message);
  }

  const chats = normalizeChats(config.chats ?? {});
  const router = normalizeRouter(config.router ?? {});
  const extensions = await normalizeExtensions(config, directory);
  const maintenance = normalizeMaintenance(config.maintenance ?? {});
  const development = config.development ?? null;
  if (development !== null) {
    mapping(development, "development");
    if (development.method !== "sdd" || development.tool !== "spec-kit") {
      throw new TypeError("development must select method sdd with tool spec-kit");
    }
  }

  return { chats, router, extensions, development, maintenance };
}
