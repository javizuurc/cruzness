import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { onTaskCompletion, taskCompletionPreferences } from "../plugin/gui-experimental.cjs";
import {
  onTaskCompletion as onTaskCompletionEsm,
  taskCompletionPreferences as taskCompletionPreferencesEsm,
} from "../src/task-completion.mjs";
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
      const { chats, router, extensions, development } = await readCruznessConfig(directory);
      assert.deepEqual(chats, { notifications: false, delete_days: null });
      assert.equal(router.enabled, false);
      assert.ok(Object.values(extensions).every(({ enabled }) => !enabled));
      assert.equal(development, null);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("reads task completion preferences from the local YAML file", async () => {
    const directory = await scratchDirectory();
    try {
      const example = await readFile(new URL("../cruzness.yml.example", import.meta.url), "utf8");
      await writeFile(path.join(directory, "cruzness.yml"), example);

      const { chats, development } = await readCruznessConfig(directory);
      assert.deepEqual(chats, { notifications: true, delete_days: 30 });
      assert.deepEqual(development, { method: "sdd", tool: "spec-kit" });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("expands router.models into upstream presets and classifier settings", async (t) => {
    const directory = await scratchDirectory();
    t.after(() => rm(directory, { recursive: true, force: true }));
    const router = {
      enabled: true,
      overrides: {
        activePreset: "openai",
        presets: { openai: { fast: { model: "local/small", steps: 9 } } },
        routing: { engine: "advise" },
      },
      tui: { runningRow: true },
    };
    const read = async (changes) => {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        JSON.stringify({ router: { ...router, ...changes } }),
      );
      return readCruznessConfig(directory);
    };
    assert.deepEqual((await read({})).router, router);
    const models = {
      classifier: "local/decision",
      fast: "local/fast",
      medium: "local/medium",
      heavy: "local/heavy",
    };
    assert.deepEqual((await read({ models })).router.overrides, {
      ...router.overrides,
      presets: {
        openai: {
          fast: { model: "local/fast", steps: 9 },
          medium: { model: "local/medium" },
          heavy: { model: "local/heavy" },
        },
      },
      routing: { engine: "advise", classifier: { model: "local/decision" } },
    });
    await assert.rejects(
      read({ models: { fast: "local/fast" }, overrides: {} }),
      /fast, medium and heavy/,
    );
    assert.equal(
      (await read({ overrides: {}, models: { fast: "a/f", medium: "a/m", heavy: "a/h" } })).router
        .overrides.activePreset,
      "cruzness",
    );
    await assert.rejects(read({ enabled: "yes" }), /router.enabled/);
    await assert.rejects(read({ overrides: [] }), /router.overrides/);
    await assert.rejects(
      read({ overrides: { routing: { classifier: "decision" } } }),
      /router.overrides.routing.classifier/,
    );
    await assert.rejects(read({ models: { other: "local/x" } }), /router.models.other/);
    await assert.rejects(read({ models: { fast: "" } }), /router.models.fast/);
    await assert.rejects(read({ tui: true }), /router.tui/);
    await assert.rejects(read({ fast: "small" }), /router.fast/);
  });

  it("reads the selected SDD development profile", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "development:\n  method: sdd\n  tool: spec-kit\n",
      );
      assert.deepEqual((await readCruznessConfig(directory)).development, {
        method: "sdd",
        tool: "spec-kit",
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

  it("rejects legacy extension keys and a non-mapping extension configuration", async () => {
    const directory = await scratchDirectory();
    try {
      await writeFile(
        path.join(directory, "cruzness.yml"),
        "chats:\n  notifications: true\nextensions:\n  frontend:\n    enabled: true\nfrontend_mcp:\n  openseo: false\n",
      );
      await assert.rejects(readCruznessConfig(directory), /replaced by frontendTools/);

      await writeFile(path.join(directory, "cruzness.yml"), "frontend:\n  enabled: true\n");
      await assert.rejects(readCruznessConfig(directory), /frontend moved under extensions/);
      await writeFile(path.join(directory, "cruzness.yml"), "extensions: [frontend]\n");
      await assert.rejects(readCruznessConfig(directory), /extensions must be a YAML mapping/);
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
