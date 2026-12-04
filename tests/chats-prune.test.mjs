import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DAY_MS,
  SESSION_LIST_PAGE_SIZE,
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

  it("follows cursor pages until the history is exhausted", async () => {
    const calls = [];
    const apiSession = (id, ageDays) => ({
      id,
      time: { created: NOW - ageDays * DAY_MS, updated: NOW - ageDays * DAY_MS },
    });
    const result = await listProjectSessions("C:/project", async (...args) => {
      calls.push(args);
      if (calls.length === 1) {
        return {
          stdout: JSON.stringify({
            data: [apiSession("a", 1)],
            cursor: { next: "cursor-2" },
          }),
        };
      }
      return { stdout: JSON.stringify({ data: [apiSession("b", 40)], cursor: {} }) };
    });
    assert.deepEqual(result, [
      { id: "a", updated: NOW - DAY_MS, pinned: false },
      { id: "b", updated: NOW - 40 * DAY_MS, pinned: false },
    ]);
    assert.deepEqual(calls[0], [
      "opencode",
      [
        "api",
        "session.list",
        "--param",
        "directory=C:/project",
        "--param",
        `limit=${SESSION_LIST_PAGE_SIZE}`,
      ],
      { cwd: "C:/project" },
    ]);
    assert.deepEqual(calls[1][1].slice(-2), ["--param", "cursor=cursor-2"]);
  });

  it("keeps the pinned flag when the API surfaces it", async () => {
    const result = await listProjectSessions("C:/project", async () => ({
      stdout: JSON.stringify({
        data: [{ id: "a", time: { updated: NOW }, pinned: true }],
        cursor: {},
      }),
    }));
    assert.deepEqual(result, [{ id: "a", updated: NOW, pinned: true }]);
  });

  it("rejects non-array session listings", async () => {
    await assert.rejects(
      listProjectSessions("C:/project", async () => ({ stdout: "{}" })),
      /must return a data array/,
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
