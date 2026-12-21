import assert from "node:assert/strict";
import test from "node:test";
import { categorySettings } from "../shared/categories.ts";
import {
  collapseKey,
  layoutSettings,
  projectQuery,
  relativeTime,
  toggleCollapsed,
} from "../client/model.ts";

test("new installations start with no categories and all sections expanded", () => {
  assert.deepEqual(categorySettings.schema.parse({}), {
    categories: [],
    uncategorizedName: "未分類",
  });
  assert.deepEqual(layoutSettings.schema.parse({}), { collapsed: [] });
});

test("existing host settings keep assignments and gain the default 未分類 name", () => {
  const categories = [{ id: "a", name: "開発" }];
  assert.deepEqual(categorySettings.schema.parse({ categories }), {
    categories,
    uncategorizedName: "未分類",
  });
});

test("a renamed 未分類 survives saving and loading with its whitespace trimmed", () => {
  const values = categorySettings.schema.parse({ uncategorizedName: "  受信箱　" });
  assert.equal(categorySettings.schema.parse(values).uncategorizedName, "受信箱");
});

test("blank 未分類 names cannot be saved", () => {
  assert.equal(categorySettings.schema.safeParse({ uncategorizedName: "　 " }).success, false);
});

test("blank category names cannot be saved", () => {
  const values = { categories: [{ id: "a", name: "　 " }] };
  assert.equal(categorySettings.schema.safeParse(values).success, false);
});

const ids = new Set(["a", "b"]);
for (const [description, metadata, expected] of [
  ["an assigned workspace appears only in its category", { workspaceCategory: "b" }, "b"],
  ["an unassigned workspace appears under 未分類", {}, null],
  ["deleting a category returns its workspaces to 未分類", { workspaceCategory: "gone" }, null],
  ["a non-string assignment appears under 未分類", { workspaceCategory: ["a"] }, null],
]) {
  test(description, () => {
    const matches = [...ids, null].filter((id) => projectQuery(id, ids).where({ metadata }));
    assert.deepEqual(matches, [expected]);
  });
}

test("projects with the same local ID on different hosts remain separate", () => {
  const { groupBy } = projectQuery("a", ids);
  const project = { id: "p", key: "first:p" };
  assert.notEqual(groupBy({ project }), groupBy({ project: { ...project, key: "second:p" } }));
});

test("workspaces without a project share their own group", () => {
  const { groupBy } = projectQuery(null, ids);
  assert.equal(groupBy({ project: null }), "no-project");
});

test("reopening a category preserves each project's independent collapse state", () => {
  const project = collapseKey("a", "host:p");
  const category = collapseKey("a");
  const collapsed = toggleCollapsed(toggleCollapsed([], project), category);
  assert.equal(collapsed.includes(collapseKey("b", "host:p")), false);
  assert.deepEqual(toggleCollapsed(collapsed, category), [project]);
  assert.deepEqual(toggleCollapsed([project], project), []);
});

for (const [minutes, label] of [
  [0, "now"],
  [1, "1m"],
  [60, "1h"],
  [1440, "1d"],
]) {
  test(`relative time after ${minutes} minutes is ${label}`, () => {
    const time = "2026-01-01T00:00:00Z";
    assert.equal(relativeTime(time, Date.parse(time) + minutes * 60_000), label);
  });
}
