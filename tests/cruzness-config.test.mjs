import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { onTaskCompletion, taskCompletionPreferences } from "../plugin/gui-experimental.cjs";
import {
  onTaskCompletion as onTaskCompletionEsm,
  taskCompletionPreferences as taskCompletionPreferencesEsm,
} from "../plugin/task-completion.mjs";
import {
  readCruznessConfig,
  readProjectGitHubToken,
  registerCruznessMcpServers,
} from "../src/cruzness-config.mjs";

async function scratchDirectory() {
  const parent = path.join(tmpdir(), "opencode");
  await mkdir(parent, { recursive: true });
  return mkdtemp(path.join(parent, "cruzness-config-"));
}

describe("CruzNess project configuration", () => {
  it("registers its MCP servers through the harness plugin", async () => {
    let transform;
    const context = {
      mcp: {
        transform: async (callback) => {
          transform = callback;
        },
      },
      location: { directory: path.join(tmpdir(), "cruzness-git-project") },
    };

    await registerCruznessMcpServers(context, {
      GITHUB_PERSONAL_ACCESS_TOKEN: "test-token",
    });

    const servers = new Map();
    transform({
      set: (name, config) => servers.set(name, config),
    });
    assert.deepEqual(
      [...servers.keys()],
      ["context7", "github", "codebase-memory", "git", "mermaid"],
    );
    assert.equal(servers.has("context-mode"), false);
    assert.deepEqual(servers.get("git"), {
      type: "local",
      command: ["npx", "-y", "@cyanheads/git-mcp-server@latest"],
      environment: { GIT_BASE_DIR: path.join(tmpdir(), "cruzness-git-project") },
    });
    assert.deepEqual(servers.get("github"), {
      type: "remote",
      url: "https://api.githubcopilot.com/mcp/",
      oauth: false,
      headers: { Authorization: "Bearer test-token" },
    });
  });

  it("disables GitHub MCP when its token is unavailable", async () => {
    let transform;
    await registerCruznessMcpServers(
      { mcp: { transform: async (callback) => (transform = callback) } },
      {},
    );

    const servers = new Map();
    transform({ set: (name, config) => servers.set(name, config) });
    assert.equal(servers.get("github").disabled, true);
    assert.equal(servers.get("github").headers, undefined);
  });

  it("uses the repository-local GitHub token before the process token", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, ".env.local"),
        "GITHUB_PERSONAL_ACCESS_TOKEN='repo-token'\n",
      );
      const token = await readProjectGitHubToken(directory, {
        GITHUB_PERSONAL_ACCESS_TOKEN: "global-token",
      });
      let transform;
      await registerCruznessMcpServers(
        { mcp: { transform: async (callback) => (transform = callback) } },
        { GITHUB_PERSONAL_ACCESS_TOKEN: token },
      );
      const servers = new Map();
      transform({ set: (name, value) => servers.set(name, value) });
      assert.deepEqual(servers.get("github").headers, { Authorization: "Bearer repo-token" });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("falls back to the process token when .env.local is absent", async () => {
    const directory = await scratchDirectory();
    try {
      assert.equal(
        await readProjectGitHubToken(directory, { GITHUB_PERSONAL_ACCESS_TOKEN: "process-token" }),
        "process-token",
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("defaults task-completion notifications to disabled when the local file is absent", async () => {
    const directory = await scratchDirectory();
    try {
      assert.deepEqual(await readCruznessConfig(directory), {
        chats: { notifications: false, delete_days: null },
        frontend: false,
        frontendTools: {},
        security: false,
        securityTools: {},
        deploy: false,
        deployTools: {},
        development: null,
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("reads task completion preferences from the local YAML file", async () => {
    const directory = await scratchDirectory();
    try {
      const example = await readFile(new URL("../cruzness.yml.example", import.meta.url), "utf8");
      await writeFile(path.join(directory, "cruzness.yml"), example);

      assert.deepEqual(await readCruznessConfig(directory), {
        chats: { notifications: true, delete_days: 30 },
        frontend: false,
        frontendTools: {
          seo: { name: "my-seo", type: "remote", url: "https://example.test/mcp" },
          analytics: [
            { name: "my-analytics", type: "remote", url: "https://example.test/mcp" },
            { name: "my-traffic", type: "remote", url: "https://example.test/mcp" },
          ],
        },
        security: false,
        securityTools: {
          appsec: [{ name: "my-security", type: "remote", url: "https://example.test/mcp" }],
        },
        deploy: false,
        deployTools: {},
        development: { method: "sdd", tool: "spec-kit" },
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("reads the frontend toggle independently of the core", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "chats:\n  notifications: false\nextensions:\n  frontend:\n    enabled: true\n",
      );

      assert.deepEqual(await readCruznessConfig(directory), {
        chats: { notifications: false, delete_days: null },
        frontend: true,
        frontendTools: {},
        security: false,
        securityTools: {},
        deploy: false,
        deployTools: {},
        development: null,
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("reads the security toggle and tools independently of frontend", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "extensions:\n  security:\n    enabled: true\n    tools:\n      appsec:\n        name: semgrep\n        type: local\n        command: [semgrep, mcp]\n",
      );

      assert.deepEqual(await readCruznessConfig(directory), {
        chats: { notifications: false, delete_days: null },
        frontend: false,
        frontendTools: {},
        security: true,
        securityTools: {
          appsec: {
            name: "semgrep",
            type: "local",
            command: ["semgrep", "mcp"],
          },
        },
        deploy: false,
        deployTools: {},
        development: null,
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("reads the deploy toggle and tools independently of the other packages", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "extensions:\n  deploy:\n    enabled: true\n    tools:\n      ci:\n        name: build-logs\n        type: remote\n        url: https://example.test/mcp\n",
      );

      assert.deepEqual(await readCruznessConfig(directory), {
        chats: { notifications: false, delete_days: null },
        frontend: false,
        frontendTools: {},
        security: false,
        securityTools: {},
        deploy: true,
        deployTools: {
          ci: { name: "build-logs", type: "remote", url: "https://example.test/mcp" },
        },
        development: null,
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects a non-boolean deploy toggle", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "extensions:\n  deploy:\n    enabled: yes\n",
      );
      await assert.rejects(
        readCruznessConfig(directory),
        /extensions\.deploy\.enabled must be a boolean/,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("reads the selected SDD development profile", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "development:\n  method: sdd\n  tool: spec-kit\n",
      );
      assert.deepEqual(await readCruznessConfig(directory), {
        chats: { notifications: false, delete_days: null },
        frontend: false,
        frontendTools: {},
        security: false,
        securityTools: {},
        deploy: false,
        deployTools: {},
        development: { method: "sdd", tool: "spec-kit" },
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects unsupported development profiles", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "development:\n  method: tdd\n  tool: spec-kit\n",
      );
      await assert.rejects(
        readCruznessConfig(directory),
        /development must select method sdd with tool spec-kit/,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects a non-boolean chat notification preference", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(path.join(directory, "cruzness.yml"), "chats:\n  notifications: yes\n");
      await assert.rejects(readCruznessConfig(directory), /chats\.notifications must be a boolean/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects unsupported chat keys and the legacy notifications mapping", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "chats:\n  notifications: true\n  sound: custom\n",
      );
      await assert.rejects(
        readCruznessConfig(directory),
        /chats\.sound is not supported \(only notifications, delete_days\)/,
      );
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "notifications:\n  task_complete: true\n",
      );
      await assert.rejects(
        readCruznessConfig(directory),
        /notifications moved under chats\.notifications/,
      );
      await writeFile(path.join(directory, "cruzness.yml"), "chats: true\n");
      await assert.rejects(readCruznessConfig(directory), /chats must be a YAML mapping/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("reads and validates chats.delete_days retention", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "chats:\n  notifications: false\n  delete_days: 30\n",
      );
      assert.deepEqual((await readCruznessConfig(directory)).chats, {
        notifications: false,
        delete_days: 30,
      });

      for (const [source, message] of [
        ["chats:\n  delete_days: 0\n", /chats\.delete_days must be a positive integer or null/],
        ["chats:\n  delete_days: -5\n", /chats\.delete_days must be a positive integer or null/],
        ["chats:\n  delete_days: 1.5\n", /chats\.delete_days must be a positive integer or null/],
        ["chats:\n  delete_days: soon\n", /chats\.delete_days must be a positive integer or null/],
      ]) {
        await writeFile(path.join(directory, "cruzness.yml"), source);
        await assert.rejects(readCruznessConfig(directory), message);
      }

      await writeFile(path.join(directory, "cruzness.yml"), "chats:\n  delete_days: null\n");
      assert.equal((await readCruznessConfig(directory)).chats.delete_days, null);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects a non-boolean frontend toggle", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "chats:\n  notifications: true\nextensions:\n  frontend:\n    enabled: yes\n",
      );
      await assert.rejects(
        readCruznessConfig(directory),
        /extensions\.frontend\.enabled must be a boolean/,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("reads frontendTools roles from cruzness.yml", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "chats:\n  notifications: true\nextensions:\n  frontend:\n    enabled: true\n    tools:\n      seo:\n        name: my-seo\n        type: remote\n        url: https://example.test/mcp\n",
      );

      assert.deepEqual(await readCruznessConfig(directory), {
        chats: { notifications: true, delete_days: null },
        frontend: true,
        frontendTools: { seo: { name: "my-seo", type: "remote", url: "https://example.test/mcp" } },
        security: false,
        securityTools: {},
        deploy: false,
        deployTools: {},
        development: null,
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects frontend_mcp and invalid frontendTools", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "chats:\n  notifications: true\nextensions:\n  frontend:\n    enabled: true\nfrontend_mcp:\n  openseo: false\n",
      );
      await assert.rejects(readCruznessConfig(directory), /replaced by frontendTools/);

      await writeFile(
        path.join(directory, "cruzness.yml"),
        "chats:\n  notifications: true\nextensions:\n  frontend:\n    enabled: true\n    tools:\n      unknown-role: openseo\n",
      );
      await assert.rejects(
        readCruznessConfig(directory),
        /unknown extensions\.frontend\.tools role "unknown-role"/,
      );

      await writeFile(
        path.join(directory, "cruzness.yml"),
        "chats:\n  notifications: true\nextensions:\n  frontend:\n    enabled: true\n    tools:\n      seo: 42\n",
      );
      await assert.rejects(
        readCruznessConfig(directory),
        /extensions\.frontend\.tools\.seo must be/,
      );

      await writeFile(
        path.join(directory, "cruzness.yml"),
        "chats:\n  notifications: true\nextensions:\n  frontend:\n    enabled: true\n    tools:\n      - seo\n",
      );
      await assert.rejects(
        readCruznessConfig(directory),
        /extensions\.frontend\.tools must be a YAML mapping/,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects extension blocks outside the extensions mapping", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(path.join(directory, "cruzness.yml"), "frontend:\n  enabled: true\n");
      await assert.rejects(readCruznessConfig(directory), /frontend moved under extensions/);
      await writeFile(path.join(directory, "cruzness.yml"), "extensions: [frontend]\n");
      await assert.rejects(readCruznessConfig(directory), /extensions must be a YAML mapping/);
      await writeFile(path.join(directory, "cruzness.yml"), "extensions:\n  security: true\n");
      await assert.rejects(
        readCruznessConfig(directory),
        /extensions\.security must be a YAML mapping/,
      );
      await writeFile(path.join(directory, "cruzness.yml"), "deploy:\n  enabled: true\n");
      await assert.rejects(readCruznessConfig(directory), /deploy moved under extensions/);
      await writeFile(path.join(directory, "cruzness.yml"), "extensions:\n  deploy: true\n");
      await assert.rejects(
        readCruznessConfig(directory),
        /extensions\.deploy must be a YAML mapping/,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects role cardinality and MCP name collisions before registering servers", async () => {
    const directory = await scratchDirectory();
    const definition = { type: "remote", url: "https://example.test/mcp" };
    try {
      for (const [tools, message] of [
        [{ seo: [definition, definition] }, /single.*seo|seo.*single/i],
        [{ analytics: [definition, definition] }, /duplicate.*analytics/i],
        [{ analytics: [[definition]] }, /server definition/i],
        [{ seo: { ...definition, name: "storybook" } }, /reserved.*storybook/i],
        [{ seo: { ...definition, name: "dokploy" } }, /reserved.*dokploy/i],
        [{ seo: { ...definition, name: "context7" } }, /reserved.*context7/i],
        [{ seo: { ...definition, name: "opencode" } }, /reserved.*opencode/i],
      ]) {
        await writeFile(
          path.join(directory, "cruzness.yml"),
          JSON.stringify({ extensions: { frontend: { enabled: true, tools } } }),
        );
        await assert.rejects(readCruznessConfig(directory), message);
      }
      await writeFile(
        path.join(directory, "cruzness.yml"),
        JSON.stringify({
          extensions: {
            frontend: { enabled: true, tools: { seo: { ...definition, name: "shared" } } },
            security: {
              enabled: true,
              tools: { appsec: { ...definition, name: "shared_scan" } },
            },
          },
        }),
      );
      await assert.rejects(readCruznessConfig(directory), /reserved.*shared_scan/i);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("uses the completed task's project preference and stops notifying on unload", async () => {
    const enabled = { directory: path.resolve("enabled") };
    const disabled = { directory: path.resolve("disabled") };
    const events = new Map();
    const notifications = [];
    const lookedUpLocations = [];
    const data = {
      on(event, callback) {
        events.set(event, callback);
        return () => events.delete(event);
      },
    };
    let finishLookup;
    const client = {
      rpc(definition) {
        assert.equal(definition, taskCompletionPreferences);
        return {
          taskComplete: (_, { location }) => {
            lookedUpLocations.push(location);
            return new Promise((resolve) => {
              finishLookup = (enabled) => resolve({ enabled });
            });
          },
        };
      },
    };

    const stop = onTaskCompletion(
      data,
      () => client,
      (notification) => notifications.push(notification),
    );
    const completed = events.get("session.execution.succeeded");
    const quietTask = completed({ location: disabled });
    finishLookup(false);
    await quietTask;
    assert.deepEqual(notifications, []);

    const loudTask = completed({ location: enabled });
    finishLookup(true);
    await loudTask;
    assert.deepEqual(notifications, [{ title: "CruzNess", message: "Task completed" }]);

    const pendingTask = completed({ location: enabled });
    stop();
    finishLookup(true);
    await pendingTask;
    assert.equal(notifications.length, 1);
    assert.equal(events.size, 0);
    assert.deepEqual(lookedUpLocations, [disabled, enabled, enabled]);
  });

  it("runs the ESM task-completion handler without the GUI CommonJS adapter", async () => {
    let completed;
    let stopped = false;
    const notifications = [];
    const data = {
      on(event, callback) {
        assert.equal(event, "session.execution.succeeded");
        completed = callback;
        return () => {
          stopped = true;
        };
      },
    };
    const client = {
      rpc(definition) {
        assert.equal(definition, taskCompletionPreferencesEsm);
        return { taskComplete: async () => ({ enabled: true }) };
      },
    };

    const stop = onTaskCompletionEsm(
      data,
      () => client,
      (notification) => {
        notifications.push(notification);
      },
    );
    await completed({ location: { directory: path.resolve("project") } });

    assert.deepEqual(notifications, [{ title: "CruzNess", message: "Task completed" }]);
    stop();
    assert.equal(stopped, true);
  });
});
