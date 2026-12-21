import assert from "node:assert/strict";
import test from "node:test";
import {
  categoryIndex,
  collapseKey,
  defaultPreferences,
  displayIndicator,
  matchesFilters,
  pinQuery,
  projectQuery,
  sectionProjects,
  workspaceEvent,
} from "../client/model.ts";
import {
  normalizeFolds,
  projectFold,
  projectSidebar,
  projectViews,
  selectRow,
  visibleRows,
} from "../client/projection.ts";

const project = { key: "a:p", hostId: "a" };
const second = { key: "b:p", hostId: "b" };
const projects = [{ key: "example", items: [project, second] }];
const items = Array.from({ length: 23 }, (_, n) => ({ key: String(n), hostId: "a" }));
const statuses = new Map(items.map((ref) => [ref.key, "done"]));
statuses.set("8", "running");
const categories = [{ id: "dev", name: "Development" }];
const index = categoryIndex({ categories, projectCategories: {} });
const assigned = categoryIndex({ categories, projectCategories: { [project.key]: "dev" } });
const input = {
  projects,
  index,
  groups: [{ key: project.key, items: items.slice(0, 10) }],
  byCategory: [{ key: "", items }],
  pins: [items[11], items[10]],
  views: new Map(),
  statuses,
  selected: "9",
  display: defaultPreferences,
  order: {},
  collapsed: new Set(),
  expanded: new Set(),
};

test("folds migrate by home, follow a moved project and keep a split independent", () => {
  const old = collapseKey(null, project.key);
  const group = { ref: project, key: project.key };
  const folds = normalizeFolds([old, collapseKey("dev", second.key)], index, projects);
  const home = projectFold("dev", group, assigned);
  assert.equal(home, projectFold(null, group, index));
  assert.equal(folds.has(home), true);
  assert.equal(folds.has(projectFold(null, group, assigned)), false);
  assert.equal(folds.has(collapseKey("dev", second.key)), true);
});
test("a collapsed project shows only its active row, has no shortcuts and keeps its empty neighbour", () => {
  const collapsed = normalizeFolds([collapseKey(null, project.key)], index, projects);
  const list = projectSidebar({ ...input, collapsed });
  const [folded, empty] = list.sections[1].groups;
  assert.deepEqual(list.visible, [...input.pins, items[9]]);
  assert.deepEqual(list.shortcuts, input.pins);
  assert.equal(folded.leading, items[9]);
  assert.equal(folded.items.length, 10);
  assert.deepEqual(empty.items, []);
  assert.equal(empty.collapsed, false);
});
for (const key of [collapseKey(null), "workspaces"]) {
  test("closing " + key + " keeps one selected row and drops hidden keyboard targets", () => {
    const list = projectSidebar({ ...input, collapsed: new Set([key]) });
    assert.deepEqual(list.visible, [...input.pins, items[9]]);
    assert.deepEqual(list.shortcuts, input.pins);
    assert.equal(list.peek ?? list.sections[1].peek, items[9]);
  });
}
test("the first seven, busy overflow and selected overflow appear once in a truncated group", () => {
  const { leading, rows, hidden } = visibleRows(items, statuses, "9", false, false);
  assert.equal(leading, items[9]);
  assert.deepEqual(rows, [...items.slice(0, 7), items[8]]);
  assert.equal(hidden, 14);
  const expanded = visibleRows(items, statuses, "9", false, true);
  assert.deepEqual(expanded, { rows: items, leading: undefined, hidden: 14 });
  assert.deepEqual(visibleRows(items.slice(0, 9), statuses, "7", false, false), {
    rows: items.slice(0, 9),
    leading: undefined,
    hidden: 0,
  });
});
test("pins use the twenty-row limit, have a distinct order and never leak into projects", () => {
  const pins = visibleRows(items, statuses, "22", false, false, true);
  assert.deepEqual(pins.rows, items.slice(0, 20));
  assert.equal(pins.leading, items[22]);
  assert.equal(pins.hidden, 2);
  const order = { pins: ["10", "11"], ["workspaces:" + project.key]: ["1", "0"] };
  const list = projectSidebar({
    ...input,
    order,
    display: { ...defaultPreferences, sort: "manual" },
  });
  assert.deepEqual(list.shortcuts.slice(0, 4), [items[10], items[11], items[1], items[0]]);
  const folded = projectSidebar({ ...input, order, selected: "10", collapsed: new Set(["pins"]) });
  assert.deepEqual(folded.visible.slice(0, 2), [items[10], items[0]]);
  assert.equal(folded.shortcuts[0], items[0]);
});
test("shared project merges across hosts, selects the active placement and survives a move", () => {
  const read = () => ({ projectKey: "repo" });
  const views = projectViews(projects, index, read);
  const merged = views.get(project.key);
  assert.ok(merged);
  assert.equal(merged, views.get(second.key));
  const other = categoryIndex({ categories, projectCategories: { "a:p": "dev", "b:p": "dev" } });
  assert.equal(projectViews(projects, other, read).get(project.key), merged);
  const result = sectionProjects(projects, [{ key: merged, items }], index, null, views, "b");
  assert.equal(result.length, 1);
  assert.equal(result[0].ref, second);
  assert.deepEqual(result[0].projects, [project, second]);
  assert.equal(projectViews(projects, assigned, read).size, 0);
  const duplicate = [...projects, { key: "clone", items: [{ key: "a:q", hostId: "a" }] }];
  assert.equal(projectViews(duplicate, index, read).size, 0);
});
test("row and pin filtering includes host, project, label and background visibility", () => {
  const w = { hostId: "a", labels: ["Urgent"], project, background: true, pinnedAt: "2026-12-12" };
  const filter = {
    ...defaultPreferences,
    hosts: ["a"],
    projects: [project.key],
    labelFilter: ["urgent"],
  };
  assert.equal(pinQuery(filter).where(w), false);
  const display = { ...filter, showBackground: true };
  assert.equal(pinQuery(display).where(w), true);
  assert.equal(projectQuery(display, new Map(), new Map()).where(w), false);
  for (const change of [{ hostId: "b" }, { labels: [] }, { project: second }, { project: null }]) {
    assert.ok(!matchesFilters({ ...w, ...change }, display));
  }
  assert.ok(matchesFilters({ ...w, labels: [] }, { ...display, labelFilter: [""] }));
});
test("status order and last prompt ordering with created time when never prompted", () => {
  const a = { ref: items[1], name: "first", indicator: "running", createdAt: "2026-02-04" };
  const b = {
    ref: items[0],
    name: "last",
    indicator: "needs_input",
    createdAt: "2026-01-01",
    lastPromptAt: "2026-02-05",
  };
  for (const [display, expected] of [
    [{}, [a, b]],
    [{ sort: "lastPrompt" }, [b, a]],
    [{ group: "none", sort: "status" }, [b, a]],
  ]) {
    const query = projectQuery({ ...defaultPreferences, ...display }, new Map(), new Map());
    assert.deepEqual([a, b].sort(query.orderBy), expected);
  }
});
test("a manual unread marker is specific to a workspace event", () => {
  const w = { ref: items[0], indicator: "done", statusEnteredAt: "2026-12-10" };
  const marked = new Map([[w.ref.key, workspaceEvent(w)]]);
  assert.equal(displayIndicator(w, new Map(), marked), "attention");
  assert.equal(
    displayIndicator({ ...w, statusEnteredAt: "2026-12-11" }, new Map(), marked),
    "done",
  );
  assert.equal(
    displayIndicator({ ...w, indicator: "needs_input" }, new Map(), marked),
    "needs_input",
  );
});
test("a shrinking Shift range preserves independently checked rows and ignores hidden rows", () => {
  const visible = [items[0], items[1], items[3], items[4]];
  const first = selectRow(undefined, "0", false, visible);
  const next = selectRow(first, "1", false, visible);
  const range = selectRow(next, "4", true, visible);
  assert.deepEqual([...range.keys], ["0", "1", "3", "4"]);
  assert.deepEqual([...selectRow(range, "3", true, visible).keys], ["0", "1", "3"]);
});
