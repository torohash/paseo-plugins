import assert from "node:assert/strict";
import test from "node:test";
import { applyWorkspaceAction, projectQuery } from "../client/model.ts";
import { bindDropTarget, prepareDrag } from "../client/web.ts";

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

test("pressing a row only arms dragging until the browser starts a drag", () => {
  const row = {};
  const events = [];
  prepareDrag(
    "web",
    { currentTarget: row, nativeEvent: { pointerType: "mouse", button: 0 } },
    () => events.push("start"),
    () => events.push("end"),
  );
  assert.equal(row.draggable, true);
  assert.deepEqual(events, []);
  const dataTransfer = { setData() {} };
  row.ondragstart({ dataTransfer });
  assert.equal(dataTransfer.effectAllowed, "move");
  row.ondragend();
  assert.deepEqual(events, ["start", "end"]);
});

for (const [platform, pointerType, button] of [
  ["web", "touch", 0],
  ["web", "mouse", 2],
  ["ios", "touch", 0],
  ["android", "touch", 0],
]) {
  test(`${platform} ${pointerType} button ${button} leaves native dragging off`, () => {
    const row = {};
    prepareDrag(
      platform,
      { currentTarget: row, nativeEvent: { pointerType, button } },
      assert.fail,
      assert.fail,
    );
    assert.ok(!row.draggable);
  });
}

test("a drop target highlights across child elements, clears on leave and accepts one drop", () => {
  const child = {};
  const header = { contains: (element) => element === child };
  const events = [];
  const drag = { dataTransfer: {}, preventDefault() {} };
  bindDropTarget(
    "web",
    header,
    true,
    (active) => events.push(active),
    () => events.push("drop"),
  );
  header.ondragenter(drag);
  header.ondragleave({ relatedTarget: child });
  header.ondragleave({ relatedTarget: null });
  header.ondragover(drag);
  assert.equal(drag.dataTransfer.dropEffect, "move");
  header.ondrop(drag);
  assert.deepEqual(events, [true, false, true, "drop"]);
  bindDropTarget("web", header, false, assert.fail, assert.fail);
  assert.equal(header.ondrop, null);
});
