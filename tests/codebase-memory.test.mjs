import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  codebaseMemoryProjectName,
  coverageGaps,
  graphMutations,
  graphQueries,
  indexState,
  lifecyclePrompt,
  registerCodebaseMemoryLifecycle,
  resolveProjectRoot,
} from "../src/codebase-memory.mjs";

async function scratch(t) {
  const parent = path.join(tmpdir(), "opencode");
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(path.join(parent, "cruzness-cbm-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function git(directory, ...args) {
  return execFileSync("git", args, { cwd: directory, encoding: "utf8" }).trim();
}

async function initRepo(directory) {
  git(directory, "init", "--quiet");
  git(directory, "config", "user.email", "test@example.test");
  git(directory, "config", "user.name", "CruzNess test");
  await writeFile(path.join(directory, "package.json"), '{"name":"fixture"}\n');
  git(directory, "add", ".");
  git(directory, "commit", "--quiet", "-m", "fixture");
}

function mockContext(directory, tools = {}) {
  const hooks = {};
  return {
    hooks,
    context: {
      session: { hook: (name, fn) => (hooks[name] = fn) },
      tool: {
        hook: (name, fn) => (hooks[name] = fn),
        list: async () => Object.entries(tools).map(([id, execute]) => ({ id, name: id, execute })),
      },
    },
  };
}

const ok = (value) => async () => ({ content: [{ type: "text", text: JSON.stringify(value) }] });

test("partitions all 17 Codebase Memory tools into read-only queries and mutations", () => {
  assert.equal(graphQueries.length + graphMutations.length, 17);
  assert.equal(new Set([...graphQueries, ...graphMutations]).size, 17);
  for (const action of [
    "codebase-memory_list_projects",
    "codebase-memory_index_status",
    "codebase-memory_check_index_coverage",
    "codebase-memory_get_graph_schema",
    "codebase-memory_get_architecture",
    "codebase-memory_search_graph",
    "codebase-memory_search_code",
    "codebase-memory_get_file_outline",
    "codebase-memory_get_code_snippet",
    "codebase-memory_trace_path",
    "codebase-memory_detect_changes",
    "codebase-memory_query_graph",
    "codebase-memory_compare_graphs",
  ]) {
    assert.ok(graphQueries.includes(action), action);
  }
  for (const action of graphMutations) {
    assert.equal(graphQueries.includes(action), false, action);
    assert.match(
      action,
      /^codebase-memory_(index_repository|delete_project|ingest_traces|manage_adr)$/,
    );
  }
});

test("resolves git toplevel from monorepo subdirectories and refuses broad roots", async (t) => {
  const root = await scratch(t);
  await initRepo(root);
  const nested = path.join(root, "packages", "app");
  await mkdir(nested, { recursive: true });
  assert.equal(await resolveProjectRoot(nested), root);
  assert.equal(codebaseMemoryProjectName(root), codebaseMemoryProjectName(root));

  const home = path.join(root, "home");
  const broad = path.join(root, "container");
  const broadNested = path.join(broad, "nested");
  const homeNested = path.join(home, "nested");
  await mkdir(broadNested, { recursive: true });
  await mkdir(homeNested, { recursive: true });
  assert.equal(
    await resolveProjectRoot(broadNested, {
      home: broad,
      git: async () => ({ stdout: broad + "\n" }),
    }),
    null,
  );
  assert.equal(
    await resolveProjectRoot(homeNested, {
      home,
      git: async () => ({ stdout: home + "\n" }),
    }),
    null,
  );
  const plainNested = path.join(await scratch(t), "nested");
  await mkdir(plainNested, { recursive: true });
  assert.equal(
    await resolveProjectRoot(plainNested, {
      home,
      git: async () => ({ stdout: path.parse(root).root + "\n" }),
    }),
    null,
  );
  assert.equal(await resolveProjectRoot(""), null);
});

test("refuses a non-git container holding several checkouts", async (t) => {
  const root = await scratch(t);
  await mkdir(path.join(root, "one", ".git"), { recursive: true });
  await mkdir(path.join(root, "two", ".git"), { recursive: true });
  await writeFile(path.join(root, "package.json"), "{}");
  assert.equal(await resolveProjectRoot(root), null);
});

test("gives linked worktrees distinct roots and project names", async (t) => {
  const root = await scratch(t);
  await initRepo(root);
  const worktree = path.join(root, "linked-worktree");
  git(root, "worktree", "add", "--quiet", "-b", "linked", worktree);
  t.after(() => {
    try {
      git(root, "worktree", "remove", "--force", worktree);
    } catch {
      // cleanup best effort
    }
  });
  const nested = path.join(worktree, "packages");
  await mkdir(nested, { recursive: true });
  const mainRoot = await resolveProjectRoot(root);
  const linkedRoot = await resolveProjectRoot(nested);
  assert.notEqual(mainRoot, linkedRoot);
  assert.equal(linkedRoot, worktree);
  assert.notEqual(codebaseMemoryProjectName(mainRoot), codebaseMemoryProjectName(linkedRoot));
});

test("interprets CBM index states and structured coverage gaps", () => {
  for (const state of ["queued", "running", "succeeded", "failed"]) {
    assert.equal(indexState({ state }), state);
  }
  assert.equal(indexState({ state: "succeeded" }), "succeeded");
  assert.equal(coverageGaps({ missing: 0, unresolved_calls: 0 }), 0);
  assert.equal(coverageGaps({ missing: 0, unresolved_calls: 3 }), 3);
  assert.equal(coverageGaps({ gaps: ["a", "b"] }), 2);
  assert.equal(coverageGaps({ clean: true }), 0);
  assert.equal(coverageGaps({ clean: false }), 1);
  assert.equal(coverageGaps("unresolved_calls: 0"), 0);
  assert.equal(coverageGaps("unresolved_calls: 2"), 1);
});

test("creates the index automatically and reuses it for subsequent sessions", async (t) => {
  const root = await scratch(t);
  await initRepo(root);
  const calls = [];
  const tools = {
    "codebase-memory_list_projects": ok({ projects: [] }),
    "codebase-memory_index_repository": async (input) => {
      calls.push(input);
      return { content: [{ type: "text", text: '{"state":"succeeded"}' }] };
    },
  };
  const { hooks, context } = mockContext(root, tools);
  const { stats } = registerCodebaseMemoryLifecycle(context, { directory: root });
  const first = { sessionID: "s1", session: { directory: root }, system: [] };
  await hooks.context(first);
  await hooks.context(first);
  assert.equal(first.system.length, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].repo_path, root);
  assert.equal(calls[0].name, codebaseMemoryProjectName(root));
  assert.deepEqual([calls[0].index_worktree, calls[0].async, calls[0].mode], [true, true, "full"]);
  assert.equal(stats.indexStarted, 1);
  assert.equal(stats.indexSucceeded, 1);
  assert.match(first.system[0].text, /already created or verified/);
  const second = { sessionID: "s2", session: { directory: root }, system: [] };
  await hooks.context(second);
  assert.equal(calls.length, 1);
  assert.equal(stats.indexReused, 2);
});

test("reuses a matching canonical root_path instead of re-indexing", async (t) => {
  const root = await scratch(t);
  await initRepo(root);
  const calls = [];
  const tools = {
    "codebase-memory_list_projects": ok({
      projects: [{ name: "another-name", root_path: root }],
    }),
    "codebase-memory_index_status": ok({ state: "ready" }),
    "codebase-memory_index_repository": async () => {
      calls.push("index");
      return { content: [{ type: "text", text: '{"state":"succeeded"}' }] };
    },
  };
  const { hooks, context } = mockContext(root, tools);
  const { stats } = registerCodebaseMemoryLifecycle(context, { directory: root });
  const event = { sessionID: "s1", session: { directory: root }, system: [] };
  await hooks.context(event);
  assert.deepEqual(calls, []);
  assert.equal(stats.indexReused, 1);
  assert.equal(stats.indexStarted, 0);
  assert.match(event.system[0].text, /project name another-name/);
  const later = { sessionID: "s2", session: { directory: root }, system: [] };
  await hooks.context(later);
  assert.match(later.system[0].text, /project name another-name/);
});

test("does not treat running, queued, cancelled or invalid status as a ready index", async (t) => {
  for (const status of [{ status: "running" }, { status: "queued" }, { status: "cancelled" }, {}]) {
    const root = await scratch(t);
    await initRepo(root);
    let indexed = 0;
    const tools = {
      "codebase-memory_list_projects": ok({
        projects: [{ name: "existing", root_path: root }],
      }),
      "codebase-memory_index_status": ok(status),
      "codebase-memory_index_repository": async () => {
        indexed++;
        return { content: [{ type: "text", text: '{"state":"failed"}' }] };
      },
    };
    const { hooks, context } = mockContext(root, tools);
    const { stats } = registerCodebaseMemoryLifecycle(context, { directory: root });
    const event = { sessionID: "s1", session: { directory: root }, system: [] };
    await hooks.context(event);
    assert.ok(indexed >= 1, JSON.stringify(status));
    assert.equal(stats.indexReused, 0);
    assert.match(event.system[0].text, /do not retry indexing/);
  }
});

test("degrades without retry loops when indexing fails", async (t) => {
  const root = await scratch(t);
  await initRepo(root);
  let attempts = 0;
  const tools = {
    "codebase-memory_list_projects": ok({ projects: [] }),
    "codebase-memory_index_repository": async () => {
      attempts++;
      return {
        content: [{ type: "text", text: '{"state":"failed","error":"Request timed out"}' }],
      };
    },
  };
  const { hooks, context } = mockContext(root, tools);
  const { stats } = registerCodebaseMemoryLifecycle(context, { directory: root });
  const event = { sessionID: "s1", session: { directory: root }, system: [] };
  await hooks.context(event);
  assert.equal(attempts, 1);
  assert.equal(stats.indexFailed, 1);
  assert.equal(stats.connectionErrors, 1);
  assert.equal(stats.fallbacks, 1);
  assert.equal(event.system.length, 1);
  assert.match(event.system[0].text, /do not retry indexing/);
  assert.equal(lifecyclePrompt(root, "fixture", true), event.system[0].text);
  const retry = { sessionID: "s1", session: { directory: root }, system: [] };
  await hooks.context(retry);
  assert.equal(attempts, 1);
  assert.equal(retry.system.length, 1);
  assert.match(retry.system[0].text, /do not retry indexing/);
  assert.equal(JSON.stringify(stats).includes(root), false);
});

test("blocks mutating tool hook failures from re-enabling retry loops and counts real gaps", async (t) => {
  const root = await scratch(t);
  await initRepo(root);
  const tools = {
    "codebase-memory_list_projects": ok({ projects: [] }),
    "codebase-memory_index_repository": ok({ state: "succeeded" }),
  };
  const { hooks, context } = mockContext(root, tools);
  const { stats } = registerCodebaseMemoryLifecycle(context, { directory: root });
  await hooks.context({ sessionID: "s1", session: { directory: root }, system: [] });
  assert.equal(stats.indexSucceeded, 1);
  hooks["execute.after"]({
    sessionID: "s1",
    tool: "codebase-memory_index_repository",
    status: "error",
    error: "Request timed out",
  });
  assert.equal(stats.indexFailed, 1);
  assert.equal(stats.connectionErrors, 1);
  const degraded = { sessionID: "s1", session: { directory: root }, system: [] };
  await hooks.context(degraded);
  assert.match(degraded.system[0].text, /do not retry indexing/);
  hooks["execute.before"]({
    sessionID: "s1",
    tool: "codebase-memory_index_repository",
    input: { repo_path: root },
  });
  assert.equal(stats.tools["codebase-memory_index_repository"], 1);
  hooks["execute.after"]({
    sessionID: "s1",
    tool: "codebase-memory_check_index_coverage",
    status: "completed",
    result: JSON.stringify({ missing: 0, unresolved_calls: 0 }),
  });
  assert.equal(stats.coverageChecks, 1);
  assert.equal(stats.coverageGaps, 0);
  hooks["execute.after"]({
    sessionID: "s1",
    tool: "codebase-memory_check_index_coverage",
    status: "completed",
    result: JSON.stringify({ missing: 2, unresolved_calls: 0 }),
  });
  assert.equal(stats.coverageGaps, 2);
  assert.equal(JSON.stringify(stats).includes(root), false);
});

test("resolves session directory from the host when the context event omits it", async (t) => {
  const root = await scratch(t);
  await initRepo(root);
  const tools = {
    "codebase-memory_list_projects": ok({ projects: [] }),
    "codebase-memory_index_repository": ok({ state: "succeeded" }),
  };
  const { hooks, context } = mockContext(root, tools);
  context.session.get = async () => ({ location: { directory: root } });
  const { stats } = registerCodebaseMemoryLifecycle(context, { directory: path.dirname(root) });
  await hooks.context({ sessionID: "s5", system: [] });
  assert.equal(stats.indexSucceeded, 1);
});

test("fails cleanly when CBM tools are unavailable", async (t) => {
  const root = await scratch(t);
  await initRepo(root);
  const { hooks, context } = mockContext(root, {});
  const { stats } = registerCodebaseMemoryLifecycle(context, { directory: root });
  await hooks.context({ sessionID: "s6", session: { directory: root }, system: [] });
  assert.equal(stats.indexFailed, 1);
  assert.equal(stats.fallbacks, 1);
});
