import assert from "node:assert/strict";
import test from "node:test";
import { applyWorkspaceAction, ArchiveWarningsError, projectQuery } from "../client/model.ts";
import { bindDropTarget, hitTestDropTarget } from "../client/web.ts";

const reference = { key: "second:w", id: "w", hostId: "second" };

for (const [action, method, args] of [
  [{ kind: "move", id: "a" }, "setMetadata", [{ workspaceCategory: "a" }]],
  [{ kind: "move", id: null }, "setMetadata", [{ workspaceCategory: null }]],
  [{ kind: "rename", title: "調査" }, "setTitle", ["調査"]],
  [{ kind: "pin", pinned: true }, "setPinned", [true]],
  [{ kind: "pin", pinned: false }, "setPinned", [false]],
  [{ kind: "archive" }, "archive", []],
]) {
  test(`${method}(${JSON.stringify(args)}) targets the selected host's workspace`, async (t) => {
    const call = t.mock.fn(async () => ({ archivedAt: "2026-01-01T00:00:00Z", error: null }));
    const ref = t.mock.fn(() => ({ [method]: call }));
    await applyWorkspaceAction({ workspaces: { ref } }, reference, action);
    assert.deepEqual(
      ref.mock.calls.map((c) => c.arguments),
      [[reference]],
    );
    assert.deepEqual(
      call.mock.calls.map((c) => c.arguments),
      [args],
    );
  });
}

for (const [result, message] of [
  [{ error: "host unavailable" }, "host unavailable"],
  [{ archivedAt: null, warnings: [{ message: "unsaved changes" }] }, "unsaved changes"],
  [{ archivedAt: null, error: null }, "ワークスペースをアーカイブできませんでした"],
]) {
  test(`an incomplete archive reports ${message}`, async () => {
    const ref = () => ({ archive: async () => result });
    await assert.rejects(
      applyWorkspaceAction({ workspaces: { ref } }, reference, { kind: "archive" }),
      { message },
    );
  });
}

test("forced archive asks the host to archive despite warnings", async (t) => {
  const call = t.mock.fn(async () => ({ archivedAt: "2026-01-01T00:00:00Z", error: null }));
  const ref = t.mock.fn(() => ({ archive: call }));
  await applyWorkspaceAction({ workspaces: { ref } }, reference, { kind: "archive", force: true });
  assert.deepEqual(call.mock.calls.map((c) => c.arguments), [[{ force: true }]]);
});

test("blocked archive surfaces the host warnings", async () => {
  const warnings = [{ message: "未コミットの変更があります" }];
  const ref = () => ({
    archive: async () => ({ archivedAt: null, error: null, warnings }),
  });
  await assert.rejects(
    applyWorkspaceAction({ workspaces: { ref } }, reference, { kind: "archive" }),
    (error) => error instanceof ArchiveWarningsError && error.warnings[0] === warnings[0].message,
  );
});

test("Paseo 0.22.1 returns the warning alongside its archive error", async () => {
  const message = "1 file has uncommitted changes that will be deleted.";
  const ref = () => ({
    archive: async () => ({
      requestId: "archive-request",
      workspaceId: reference.id,
      archivedAt: null,
      error: message,
      warnings: [{
        code: "worktree.uncommitted_changes",
        params: { files: 1, additions: 1, deletions: 0 },
        message,
      }],
    }),
  });
  await assert.rejects(
    applyWorkspaceAction({ workspaces: { ref } }, reference, { kind: "archive" }),
    { name: "ArchiveWarningsError", warnings: [message] },
  );
});

test("archiving workspaces disappear even during a category move", () => {
  const moves = new Map([[reference.key, "a"]]);
  const item = { ref: reference, archivingAt: "2026-01-01T00:00:00Z" };
  assert.equal(projectQuery("a", new Set(["a"]), moves).where(item), false);
});

test("pinned rows come first, then newest created, then missing timestamps", () => {
  const ref = (key) => ({ key });
  const pinned = { ref: ref("pinned"), pinnedAt: "2026-01-01", createdAt: "2026-01-01" };
  const older = { ref: ref("older"), createdAt: "2026-01-02" };
  const newer = { ref: ref("newer"), createdAt: "2026-01-03" };
  const idle = { ref: ref("idle"), createdAt: null };
  const { orderBy } = projectQuery(null, new Set());
  assert.deepEqual([idle, older, newer, pinned].sort(orderBy), [pinned, newer, older, idle]);
});

test("drop targets are hit-tested from the element under the pointer", (t) => {
  const scope = globalThis;
  const previousWindow = scope.window;
  const previousDocument = scope.document;
  t.after(() => {
    scope.window = previousWindow;
    scope.document = previousDocument;
  });
  scope.window = {};
  const header = { parentElement: null };
  const child = { parentElement: header };
  scope.document = { elementFromPoint: () => child };
  const events = [];
  bindDropTarget(
    "web",
    header,
    true,
    (active) => events.push(active),
    () => events.push("drop"),
  );
  const hit = hitTestDropTarget(10, 20);
  assert.equal(hit.node, header);
  hit.highlight(true);
  hit.drop();
  assert.deepEqual(events, [true, "drop"]);
  scope.document = { elementFromPoint: () => null };
  assert.equal(hitTestDropTarget(10, 20), null);
});

test("a drop target registers highlight and drop callbacks", () => {
  const header = {};
  const events = [];
  bindDropTarget(
    "web",
    header,
    true,
    (active) => events.push(active),
    () => events.push("drop"),
  );
  header.__paseoDropTarget.highlight(true);
  header.__paseoDropTarget.highlight(false);
  header.__paseoDropTarget.drop();
  assert.deepEqual(events, [true, false, "drop"]);
  bindDropTarget("web", header, false, assert.fail, assert.fail);
  assert.equal(header.__paseoDropTarget, null);
});
