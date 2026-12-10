const overlap = (a, b) => a === b || a.startsWith(`${b}_`) || b.startsWith(`${a}_`);
const toolNamespace = (name) => name.replace(/[^a-z0-9_-]/gi, "_").toLowerCase();
const allow = (action, resource = "*") => ({ action, resource, effect: "allow" });
const nativeActions = [
  "external_directory",
  "generate_image",
  "generate_video",
  "opencode_list_mcp_resources",
  "opencode_read_mcp_resource",
];

function validateDefinition(label, role, value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(`${label}.${role} must be a server definition, or an array of those`);
  }
  const { type, url, command } = value;
  if (type !== "remote" && type !== "local") {
    throw new TypeError(`${label}.${role} definition must have type "remote" or "local"`);
  }
  if (type === "remote" && (typeof url !== "string" || !url.trim())) {
    throw new TypeError(`${label}.${role} remote definition must have a url string`);
  }
  if (
    type === "local" &&
    (!Array.isArray(command) ||
      !command.length ||
      !command[0] ||
      command.some((arg) => typeof arg !== "string"))
  ) {
    throw new TypeError(
      `${label}.${role} local definition must have a non-empty command array of strings`,
    );
  }
}

/**
 * Shared mechanics for an optional extension package: tool validation, role
 * isolation, and MCP registration. Roles come from the agent tool policies.
 */
export function createExtensionPackage({
  name,
  agentTools,
  agentMcpTools = {},
  noAgentMcp = [],
  singleRoles = [],
  builtinServers = {},
  builtinRole,
  builtinRoles = {},
}) {
  const roles = Object.keys(agentTools);
  const builtinNames = Object.keys(builtinServers);
  const label = `extensions.${name}.tools`;

  function normalize(tools = {}, reserved = []) {
    if (typeof tools !== "object" || Array.isArray(tools) || tools === null) {
      throw new TypeError(`${label} must be a YAML mapping`);
    }
    const reservedNames = [...nativeActions, ...builtinNames, ...reserved];
    const servers = [];
    for (const [role, value] of Object.entries(tools)) {
      if (!roles.includes(role)) {
        throw new TypeError(`unknown ${label} role "${role}" (known: ${roles.join(", ")})`);
      }
      if (singleRoles.includes(role) && Array.isArray(value)) {
        throw new TypeError(`${label}.${role} must be a single server definition`);
      }
      if (Array.isArray(value) && !value.length) {
        throw new TypeError(`${label}.${role} must not be empty`);
      }
      for (const entry of Array.isArray(value) ? value : [value]) {
        validateDefinition(label, role, entry);
        const { name: configuredName, ...config } = entry;
        const name = configuredName ?? role;
        if (typeof name !== "string" || !/^[a-z0-9][a-z0-9_-]*$/.test(name)) {
          throw new TypeError(
            `${label}.${role} name must use lowercase letters, digits, hyphens or underscores`,
          );
        }
        if (reservedNames.some((other) => overlap(name, other))) {
          throw new TypeError(`${label}.${role} uses a reserved MCP name or tool prefix: ${name}`);
        }
        if (servers.some((other) => overlap(name, other.name))) {
          throw new TypeError(`${label}.${role} uses a duplicate or overlapping MCP name: ${name}`);
        }
        servers.push({ role, name, config });
      }
    }
    return servers;
  }

  function agentPermissions(customServers) {
    const servers = [
      ...customServers,
      ...builtinNames.map((name) => ({ name, role: builtinRoles[name] ?? builtinRole })),
    ];
    const permissions = {};
    for (const role of roles) {
      const rules = [
        { action: "*", resource: "*", effect: "deny" },
        ...agentTools[role].map((action) => allow(action)),
        // The broad read grant would otherwise override OpenCode's dotenv rules.
        { action: "read", resource: "*.env", effect: "deny" },
        { action: "read", resource: "*.env.*", effect: "deny" },
        allow("read", "*.env.example"),
      ];
      if (!noAgentMcp.includes(role)) {
        const grants = agentMcpTools[role] ?? {};
        for (const { role: owner, name } of servers) {
          if (owner !== role || Object.hasOwn(grants, name)) continue;
          rules.push(
            allow(`${name}_*`),
            allow("opencode_list_mcp_resources", name),
            allow("opencode_read_mcp_resource", `${name}:*`),
          );
        }
        for (const [name, exact] of Object.entries(grants)) {
          for (const tool of exact) rules.push(allow(`${name}_${tool}`));
        }
      }
      permissions[role] = rules;
    }
    return permissions;
  }

  function registerMcpServers(context, { servers, directory }) {
    if (!servers.length && !builtinNames.length) return;
    return context.mcp.transform((editor) => {
      const existing = editor.list().map(([name]) => ({ name, namespace: toolNamespace(name) }));
      // OpenCode matches flattened tool IDs case-insensitively.
      for (const name of [...servers.map((server) => server.name), ...builtinNames]) {
        const conflict = existing.find(({ namespace }) => overlap(name, namespace));
        if (conflict) {
          throw new TypeError(`MCP namespace collision: ${name} overlaps ${conflict.name}`);
        }
      }
      for (const { name, config } of servers) {
        editor.set(name, config);
      }
      for (const name of builtinNames) {
        const config = builtinServers[name];
        editor.set(name, typeof config === "function" ? config(directory) : config);
      }
    });
  }

  return { name, roles, builtinNames, normalize, agentPermissions, registerMcpServers };
}
