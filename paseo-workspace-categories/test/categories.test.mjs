import assert from "node:assert/strict";
import test from "node:test";
import { categorySettings } from "../shared/categories.ts";
import {
  assignProject,
  collapseKey,
  deleteCategory,
  dropTarget,
  layoutSettings,
  categoryIndex,
  orderedRows,
  orderForDrop,
  defaultPreferences,
  workspaceCategory,
  projectQuery,
  relativeTime,
  saveOrder,
  toggleCollapsed,
} from "../client/model.ts";

test("new installations start with no categories and all sections expanded", () => {
  assert.deepEqual(categorySettings.schema.parse({}), {
    categories: [],
    projectCategories: {},
    uncategorizedName: "未分類",
  });
  assert.deepEqual(layoutSettings.schema.parse({}), { collapsed: [], order: {} });
});

test("existing host settings keep assignments and gain the default 未分類 name", () => {
  const categories = [{ id: "a", name: "開発" }];
  assert.deepEqual(categorySettings.schema.parse({ categories }), {
    categories,
    projectCategories: {},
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

const categories = [
  { id: "a", name: "開発" },
  { id: "b", name: "確認" },
];
const index = categoryIndex({ categories, projectCategories: {} });
for (const [description, metadata, expected] of [
  ["an assigned workspace appears only in its category", { workspaceCategory: "b" }, "b"],
  ["an unassigned workspace appears under 未分類", {}, null],
  ["deleting a category returns its workspaces to 未分類", { workspaceCategory: "gone" }, null],
  ["a non-string assignment appears under 未分類", { workspaceCategory: ["a"] }, null],
]) {
  test(description, () => {
    const matches = [...index.ids, null].filter((id) =>
      workspaceCategory({ metadata }, index) === id,
    );
    assert.deepEqual(matches, [expected]);
  });
}

const assigned = categoryIndex({
  categories,
  projectCategories: { "first:p": "a", "second:p": "b" },
});
for (const [description, metadata, moves, expected] of [
  ["workspaces inherit their project's category by host and key", {}, undefined, "a"],
  ["an individual override takes precedence", { workspaceCategory: "b" }, undefined, "b"],
  ["a deleted override restores inheritance", { workspaceCategory: "gone" }, undefined, "a"],
  [
    "resetting an override previews inheritance",
    { workspaceCategory: "b" },
    new Map([["w", null]]),
    "a",
  ],
]) {
  test(description, () => {
    const workspace = { ref: { key: "w" }, project: { key: "first:p" }, metadata };
    const matches = [...assigned.ids, null].filter((id) =>
      workspaceCategory(workspace, assigned, moves) === id,
    );
    assert.deepEqual(matches, [expected]);
  });
}

const values = categorySettings.schema.parse({
  categories,
  uncategorizedName: "Inbox",
  projectCategories: { "first:p": "a", "first:q": "a", "second:p": "b" },
});

test("assigning a project changes only its own host key", () => {
  assert.deepEqual(assignProject(values, "first:p", "b"), {
    ...values,
    projectCategories: { "first:p": "b", "first:q": "a", "second:p": "b" },
  });
});

test("dropping a project on 未分類 removes its key", () => {
  assert.deepEqual(assignProject(values, "first:p", null), {
    ...values,
    projectCategories: { "first:q": "a", "second:p": "b" },
  });
});

test("category deletion removes all and only its project assignments", () => {
  assert.deepEqual(deleteCategory(values, "a"), {
    categories: [categories[1]],
    uncategorizedName: "Inbox",
    projectCategories: { "second:p": "b" },
  });
});

test("projects with the same local ID on different hosts remain separate", () => {
  const { groupBy } = projectQuery(defaultPreferences, new Map(), new Map());
  const project = { id: "p", key: "first:p" };
  assert.notEqual(groupBy({ project }), groupBy({ project: { ...project, key: "second:p" } }));
});

test("workspaces without a project share their own group", () => {
  const { groupBy } = projectQuery(defaultPreferences, new Map(), new Map());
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

test("a device with saved folds but no order keeps the default project order", () => {
  const collapsed = [collapseKey("a", "host:p")];
  const layout = layoutSettings.schema.parse({ collapsed });
  const projects = [{ key: "host:p" }, { key: "host:q" }];
  assert.deepEqual(
    [layout.collapsed, orderedRows(projects, layout.order["projects:a"])],
    [collapsed, projects],
  );
});

test("saving two scoped orders retains folds and both sequences after reload", () => {
  const collapsed = [collapseKey("a")];
  const initial = layoutSettings.schema.parse({ collapsed });
  const projects = saveOrder(initial, "projects:", ["host:q", "host:p"]);
  const layout = saveOrder(projects, "workspaces:host:p", ["host:w", "host:v"]);
  assert.deepEqual(layoutSettings.schema.parse(JSON.parse(JSON.stringify(layout))), {
    collapsed,
    order: { "projects:": ["host:q", "host:p"], "workspaces:host:p": ["host:w", "host:v"] },
  });
});

test("a project moved into an ordered category keeps the other projects' relative order", () => {
  const projects = ["a", "b", "c"].map((key) => ({ key }));
  assert.deepEqual(
    orderedRows(projects, ["c", "a"]).map((p) => p.key),
    ["c", "b", "a"],
  );
});

test("a new pin leads reordered rows, ignoring stale or duplicated keys", () => {
  const rows = ["pin", "first:w", "second:w"].map((key) => ({ key }));
  const order = ["second:w", "archived", "second:w", "first:w"];
  assert.deepEqual(
    orderedRows(rows, order).map((w) => w.key),
    ["pin", "second:w", "first:w"],
  );
});

test("sorting one project's visible rows keeps the order of overrides in a different category", () => {
  const scope = "workspaces:host:p";
  const layout = layoutSettings.schema.parse({ order: { [scope]: ["d", "a", "c", "b"] } });
  const { order } = saveOrder(layout, scope, ["b", "a"]);
  assert.deepEqual(orderedRows([{ key: "c" }, { key: "d" }], order[scope]), [
    { key: "d" },
    { key: "c" },
  ]);
});

function slot(categoryId, keys, index, projectKey) {
  const scope = projectKey ? `workspaces:${projectKey}` : `projects:${categoryId ?? ""}`;
  return {
    categoryId,
    projectKey,
    scope,
    keys,
    gap: projectKey ? 2 : 14,
    sortable: { containerId: `${categoryId}:${scope}`, items: keys, index },
  };
}

const project = slot("a", ["p"], 0);
const workspace = slot("a", ["first", "second", "last"], 2, "p");
const layout = layoutSettings.schema.parse({ order: { "projects:a": ["p"] } });

test("an empty destination or its padding moves the row without prescribing an order", () => {
  const target = dropTarget(project, "b", false);
  assert.deepEqual(target, { kind: "category", id: "b" });
  assert.equal(orderForDrop(layout, project, target), undefined);
});

test("dropping on the current header can explicitly override an inherited category", () => {
  assert.deepEqual(dropTarget(workspace, "a", true), { kind: "category", id: "a" });
});

test("padding in the source section does not set a workspace override", () => {
  assert.equal(dropTarget(workspace, "a", false), undefined);
});

test("another project in the same section cannot take a workspace", () => {
  const row = { slot: slot("a", ["p", "q"], 1), top: 50, bottom: 130, y: 70 };
  assert.equal(dropTarget(workspace, "a", false, row), undefined);
});

test("the gap directly above the source requires no save", () => {
  const row = { slot: slot("a", workspace.keys, 1, "p"), top: 38, bottom: 76, y: 75 };
  const target = dropTarget(workspace, "a", false, row);
  assert.equal(orderForDrop(layout, workspace, target), undefined);
});

test("dragging down to a gap inserts after the row above it", () => {
  const first = slot("a", workspace.keys, 0, "p");
  const row = { slot: slot("a", workspace.keys, 1, "p"), top: 38, bottom: 76, y: 75 };
  const target = dropTarget(first, "a", false, row);
  assert.deepEqual(orderForDrop(layout, first, target).order["workspaces:p"], [
    "second", "first", "last",
  ]);
});

for (const [y, index, order] of [
  [35, 0, ["last", "first", "second"]],
  [36, 1, ["first", "last", "second"]],
]) {
  test(`an upward drag at y=${y} in the same list reorders at index ${index}`, () => {
    const row = { slot: slot("a", workspace.keys, 0, "p"), top: 0, bottom: 38, y };
    const target = dropTarget(workspace, "a", false, row);
    assert.deepEqual(target, { kind: "row", id: workspace.keys[index], index });
    assert.deepEqual(orderForDrop(layout, workspace, target).order["workspaces:p"], order);
  });
}

test("a project enters the destination gap without overwriting its previous category order", () => {
  const row = { slot: slot("b", ["q", "r"], 0), top: 0, bottom: 90, y: 86 };
  const target = dropTarget(project, "b", false, row);
  assert.equal(target.id, "b");
  assert.deepEqual(orderForDrop(layout, project, target).order, {
    "projects:a": ["p"],
    "projects:b": ["q", "p", "r"],
  });
});

test("an already visible project moves to the requested slot without duplicating its override group", () => {
  const row = { slot: slot("b", ["p", "q", "r"], 2), top: 160, bottom: 240, y: 162 };
  const target = dropTarget(project, "b", false, row);
  assert.deepEqual(orderForDrop(layout, project, target).order["projects:b"], ["q", "p", "r"]);
});

test("a workspace joins its own project's overrides while keeping hidden siblings in order", () => {
  const initial = saveOrder(layout, "workspaces:p", ["second", "last", "first"]);
  const row = { slot: slot("b", ["x", "y"], 0, "p"), top: 0, bottom: 38, y: 37 };
  const target = dropTarget(workspace, "b", false, row);
  assert.equal(target.id, "b");
  assert.deepEqual(orderForDrop(initial, workspace, target).order["workspaces:p"], [
    "x", "last", "y", "second", "first",
  ]);
});

test("a workspace can position its newly visible project group in a destination gap", () => {
  const row = { slot: slot("b", ["q", "r"], 0), top: 0, bottom: 80, y: 72 };
  const target = dropTarget(workspace, "b", false, row);
  assert.deepEqual(orderForDrop(layout, workspace, target).order["projects:b"], ["q", "p", "r"]);
});

test("a workspace move never reorders an existing destination project group", () => {
  const row = { slot: slot("b", ["p", "q"], 1), top: 80, bottom: 160, y: 159 };
  assert.deepEqual(dropTarget(workspace, "b", false, row), { kind: "category", id: "b" });
});

test("a different project's workspace accepts a category move only", () => {
  const row = { slot: slot("b", ["x", "y"], 0, "q"), top: 0, bottom: 38, y: 18 };
  assert.deepEqual(dropTarget(workspace, "b", false, row), { kind: "category", id: "b" });
});

test("resetting an override does not insert the assigned project into 未分類", () => {
  const row = { slot: slot(null, ["q"], 0), top: 0, bottom: 80, y: 70 };
  assert.deepEqual(dropTarget(workspace, null, false, row), { kind: "category", id: null });
});

test("a workspace without a project can place its group when returning to 未分類", () => {
  const unowned = slot("a", ["w"], 0, "no-project");
  const row = { slot: slot(null, ["q"], 0), top: 0, bottom: 80, y: 5 };
  const target = dropTarget(unowned, null, false, row);
  assert.deepEqual(orderForDrop(layout, unowned, target).order["projects:"], ["no-project", "q"]);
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
