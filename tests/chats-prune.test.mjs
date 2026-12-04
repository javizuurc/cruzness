import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CHAT_LIST_LIMIT,
  DAY_MS,
  expiredSessionIds,
  listProjectSessions,
  pruneChats,
} from "../src/chats-prune.mjs";

const NOW = 1_796_404_246_966;

function session(id, ageDays, extra = {}) {
  return { id, updated: NOW - ageDays * DAY_MS, ...extra };
}

describe("chat retention", () => {
  it("is disabled without delete_days", () => {
    assert.deepEqual(expiredSessionIds([session("a", 90)], null, NOW), []);
    assert.deepEqual(expiredSessionIds([session("a", 90)], undefined, NOW), []);
  });

  it("expires sessions older than delete_days", () => {
    const sessions = [session("old", 31), session("edge", 30), session("new", 1)];
    assert.deepEqual(expiredSessionIds(sessions, 30, NOW), ["old"]);
  });

  it("always preserves pinned sessions", () => {
    const sessions = [session("pinned", 90, { pinned: true }), session("old", 90)];
    assert.deepEqual(expiredSessionIds(sessions, 30, NOW), ["old"]);
  });

  it("skips sessions without id or timestamp", () => {
    const sessions = [{ id: "no-time" }, { updated: NOW - 90 * DAY_MS }, session("old", 90)];
    assert.deepEqual(expiredSessionIds(sessions, 30, NOW), ["old"]);
  });

  it("prunes expired sessions and reports counts", async () => {
    const deleted = [];
    const warnings = [];
    const result = await pruneChats({
      directory: "C:/project",
      deleteDays: 30,
      now: NOW,
      listSessions: async () => [session("old", 31), session("new", 1)],
      deleteSession: async (id) => {
        deleted.push(id);
      },
      logger: { warn: (message) => warnings.push(message) },
    });
    assert.deepEqual(result, { disabled: false, examined: 2, pruned: 1 });
    assert.deepEqual(deleted, ["old"]);
    assert.deepEqual(warnings, []);
  });

  it("is a no-op without delete_days", async () => {
    let called = false;
    const result = await pruneChats({
      directory: "C:/project",
      deleteDays: null,
      listSessions: async () => {
        called = true;
        return [];
      },
      deleteSession: async () => {},
      logger: {},
    });
    assert.deepEqual(result, { disabled: true, examined: 0, pruned: 0 });
    assert.equal(called, false);
  });

  it("lists sessions through the opencode CLI with a bounded page", async () => {
    const sessions = [session("a", 1)];
    let seen;
    const result = await listProjectSessions("C:/project", async (...args) => {
      seen = args;
      return { stdout: JSON.stringify(sessions) };
    });
    assert.deepEqual(result, sessions);
    assert.deepEqual(seen, [
      "opencode",
      ["session", "list", "--format", "json", "--max-count", String(CHAT_LIST_LIMIT)],
      { cwd: "C:/project" },
    ]);
  });

  it("rejects non-array session listings", async () => {
    await assert.rejects(
      listProjectSessions("C:/project", async () => ({ stdout: "{}" })),
      /must return a JSON array/,
    );
  });

  it("keeps pruning when a single delete fails", async () => {
    const deleted = [];
    const warnings = [];
    const result = await pruneChats({
      directory: "C:/project",
      deleteDays: 30,
      now: NOW,
      listSessions: async () => [session("gone", 60), session("old", 31)],
      deleteSession: async (id) => {
        if (id === "gone") throw new Error("already deleted");
        deleted.push(id);
      },
      logger: { warn: (message) => warnings.push(String(message)) },
    });
    assert.deepEqual(result, { disabled: false, examined: 2, pruned: 1 });
    assert.deepEqual(deleted, ["old"]);
    assert.equal(warnings.length, 1);
  });
});
