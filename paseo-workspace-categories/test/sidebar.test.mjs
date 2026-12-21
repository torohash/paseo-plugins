import assert from "node:assert/strict";
import test from "node:test";
import {
  displayIndicator,
  projectBadge,
  projectQuery,
  relativeTime,
  reviewKey,
  selectedWorkspace,
  sidebarMetrics,
  workspaceCategory,
} from "../client/model.ts";

const workspace = {
  ref: { key: "first:w" },
  indicator: "attention",
  statusEnteredAt: "2026-01-01T12:00:00Z",
  metadata: { workspaceCategory: "a" },
};
const ids = new Set(["a", "b"]);

for (const [description, moves, expected] of [
  ["before the host publishes a move", new Map([["first:w", "b"]]), "b"],
  ["when returning to 未分類", new Map([["first:w", null]]), null],
  ["after the destination was deleted", new Map([["first:w", "deleted"]]), null],
  ["when another host moves the same local ID", new Map([["second:w", "b"]]), "a"],
  ["after rolling back a rejected move", new Map(), "a"],
]) {
  test(`the check and the only matching section agree ${description}`, () => {
    const matches = [...ids, null].filter((id) => projectQuery(id, ids, moves).where(workspace));
    assert.deepEqual([workspaceCategory(workspace, ids, moves), matches], [expected, [expected]]);
  });
}

const opening = { from: "first:w", target: "second:w" };
for (const [description, active, pending, expected] of [
  ["initial selection", "first:w", undefined, "first:w"],
  ["immediate highlight while opening", "first:w", opening, "second:w"],
  ["opening from no active workspace", undefined, { target: "first:w" }, "first:w"],
  ["host confirmed the switch", "second:w", opening, "second:w"],
  ["navigation elsewhere supersedes the click", "third:w", opening, "third:w"],
  ["leaving the workspace clears the highlight", undefined, opening, undefined],
]) {
  test(description, () => assert.equal(selectedWorkspace(active, pending), expected));
}

for (const indicator of ["attention", "failed", "running", "waiting", "needs_input", "done"]) {
  const item = { ...workspace, indicator };
  const expected = { attention: "done", failed: "done" }[indicator] ?? indicator;
  test(`opening ${indicator} shows ${expected}`, () => {
    assert.equal(displayIndicator(item, new Set([reviewKey(item)])), expected);
  });
}

for (const [description, update] of [
  ["another host", { ref: { key: "second:w" } }],
  ["a later event", { statusEnteredAt: "2026-01-01T12:01:00Z" }],
  ["another turn", { lastPromptAt: "2026-01-01T12:02:00Z" }],
  ["a new failure", { indicator: "failed" }],
]) {
  test(`reviewing a workspace does not hide ${description}`, () => {
    const item = { ...workspace, ...update };
    assert.equal(displayIndicator(item, new Set([reviewKey(workspace)])), item.indicator);
  });
}

for (const [states, expected] of [
  [["failed", "needs_input"], "needs_input"],
  [["running", "failed"], "failed"],
  [["attention", "waiting", "running"], "running"],
  [["attention", "waiting"], "waiting"],
  [["done", "attention"], "attention"],
  [["done"], null],
]) {
  test(`collapsed badge for ${states.join(", ")} is ${expected}`, () => {
    assert.equal(projectBadge(states), expected);
  });
}

for (const [description, base, compact, native, expected] of [
  ["desktop", 14, false, false, [36, 30, 16, 14, 20, 6, -2]],
  ["smaller text keeps default spacing", 12, false, false, [36, 30, 16, 14, 20, 6, -2]],
  ["larger text scales rows and lines", 21, false, false, [54, 45, 16, 14, 30, 5.5, -2]],
  ["compact browser", 14, true, false, [44, 44, 20, 18, 20, 0, -3]],
  ["native tablet", 15, false, true, [44, 44, 20, 18, 20, 0, -3]],
]) {
  test(`sidebar measurements for ${description}`, () => {
    const m = sidebarMetrics(base, compact, native);
    assert.deepEqual(
      [m.rowHeight, m.groupHeight, m.icon, m.chevron, m.titleLine, m.groupLead, m.timeMargin],
      expected,
    );
  });
}

test("a week-old timestamp shows a local calendar date", () => {
  const instant = new Date(2026, 0, 15, 12);
  assert.equal(relativeTime(instant.toISOString(), instant.getTime() + 7 * 86400000), "Jan 15");
});
