import assert from "node:assert/strict";
import test from "node:test";
import { applyWorkspaceAction, projectQuery } from "../client/model.ts";
import { bindDragSource, bindDropTarget } from "../client/web.ts";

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

test("archiving workspaces disappear even during a category move", () => {
  const moves = new Map([[reference.key, "a"]]);
  const item = { ref: reference, archivingAt: "2026-01-01T00:00:00Z" };
  assert.equal(projectQuery("a", new Set(["a"]), moves).where(item), false);
});

test("pinned rows come first, then recent activity, then missing timestamps", () => {
  const pinned = { pinnedAt: "2026-01-01", statusEnteredAt: null };
  const older = { statusEnteredAt: "2026-01-02" };
  const newer = { statusEnteredAt: "2026-01-03" };
  const idle = { statusEnteredAt: null };
  const { orderBy } = projectQuery(null, new Set());
  assert.deepEqual([idle, older, newer, pinned].sort(orderBy), [pinned, newer, older, idle]);
});

test("a web row drags with pointer events and drops on a registered target", (t) => {
  const scope = globalThis;
  const previousWindow = scope.window;
  const previousDocument = scope.document;
  t.after(() => {
    scope.window = previousWindow;
    scope.document = previousDocument;
  });
  const rowListeners = new Map();
  const windowListeners = new Map();
  const row = {
    addEventListener(type, listener) {
      rowListeners.set(type, listener);
    },
    removeEventListener(type) {
      rowListeners.delete(type);
    },
  };
  const targetNode = { parentElement: null, __paseoDropTarget: null };
  scope.window = {
    addEventListener(type, listener) {
      windowListeners.set(type, listener);
    },
    removeEventListener(type) {
      windowListeners.delete(type);
    },
  };
  scope.document = { elementFromPoint: () => targetNode };
  const events = [];
  const cleanup = bindDragSource(
    "web",
    row,
    () => events.push("start"),
    () => events.push("end"),
  );
  bindDropTarget(
    "web",
    targetNode,
    true,
    (active) => events.push(active),
    () => events.push("drop"),
  );
  rowListeners.get("pointerdown")({ pointerType: "mouse", button: 0, clientX: 0, clientY: 0 });
  assert.equal(windowListeners.size, 3);
  windowListeners.get("pointermove")({ clientX: 10, clientY: 0, preventDefault() {} });
  windowListeners.get("pointerup")({
    clientX: 10,
    clientY: 0,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.deepEqual(events, ["start", true, false, "drop", "end"]);
  assert.equal(windowListeners.size, 1);
  cleanup();
  assert.equal(rowListeners.size, 0);
});

for (const [platform, pointerType, button] of [
  ["web", "touch", 0],
  ["web", "mouse", 2],
  ["ios", "touch", 0],
  ["android", "touch", 0],
]) {
  test(`${platform} ${pointerType} button ${button} leaves native dragging off`, (t) => {
    const scope = globalThis;
    const previousWindow = scope.window;
    const previousDocument = scope.document;
    t.after(() => {
      scope.window = previousWindow;
      scope.document = previousDocument;
    });
    const rowListeners = new Map();
    const windowListeners = new Map();
    scope.window = {
      addEventListener(type, listener) {
        windowListeners.set(type, listener);
      },
      removeEventListener(type) {
        windowListeners.delete(type);
      },
    };
    scope.document = { elementFromPoint: () => null };
    const row = {
      addEventListener(type, listener) {
        rowListeners.set(type, listener);
      },
      removeEventListener(type) {
        rowListeners.delete(type);
      },
    };
    const cleanup = bindDragSource(platform, row, assert.fail, assert.fail);
    rowListeners.get("pointerdown")?.({ pointerType, button, clientX: 0, clientY: 0 });
    assert.equal(windowListeners.size, 0);
    cleanup();
  });
}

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
