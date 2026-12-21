import assert from "node:assert/strict";
import test from "node:test";
import {
  agentAttention,
  canReview,
  displayIndicator,
  projectBadge,
  categoryIndex,
  defaultPreferences,
  pinQuery,
  projectQuery,
  relativeTime,
  reviewAttention,
  sectionProjects,
  selectedWorkspace,
  sidebarMetrics,
  workspaceCategory,
  workspaceEvent,
  workspaceHostLabel,
  workspaceTarget,
} from "../client/model.ts";

const workspace = {
  ref: { key: "first:w" },
  indicator: "attention",
  statusEnteredAt: "2026-01-01T12:00:00Z",
  metadata: { workspaceCategory: "a" },
};
const categories = [
  { id: "a", name: "開発" },
  { id: "b", name: "確認" },
];
const index = categoryIndex({ categories, projectCategories: {} });

const agent = {
  ref: { key: "first:agent" },
  workspace: workspace.ref,
  requiresAttention: true,
  attentionReason: "finished",
  lastActivityAt: workspace.statusEnteredAt,
};

function review(previous, item, agents, opened) {
  const events = canReview(item) ? [{ key: workspaceEvent(item), items: [item.ref] }] : [];
  const live = agents.filter(agentAttention.where).map(agentAttention.groupBy);
  return reviewAttention(previous, events, live, opened);
}

for (const indicator of ["attention", "failed", "running", "waiting", "needs_input", "done"]) {
  test(`opening a workspace acknowledges only completions and failures (${indicator})`, () => {
    const item = { ...workspace, indicator };
    const read = review(new Map(), item, [], item.ref.key);
    const expected = indicator === "attention" || indicator === "failed" ? "done" : indicator;
    assert.equal(displayIndicator(item, read), expected);
  });
}

const reviewed = review(new Map(), workspace, [agent], workspace.ref.key);
for (const [description, change] of [
  ["a later turn", { lastPromptAt: "2026-01-01T12:01:00Z" }],
  ["a new completion", { statusEnteredAt: "2026-01-01T12:02:00Z" }],
  ["a failure", { indicator: "failed" }],
  ["the same workspace ID on another host", { ref: { key: "second:w" } }],
]) {
  test(`a previous review never suppresses ${description}`, () => {
    const item = { ...workspace, ...change };
    assert.equal(displayIndicator(item, reviewed), item.indicator);
  });
}

const child = { ...agent, ref: { key: "first:child" }, parentAgent: agent.ref };
for (const [description, agents, expected] of [
  ["the same notification is replayed", [agent], "done"],
  ["the host clears the agent", [], "done"],
  ["a background helper finishes", [agent, { ...child, background: true }], "done"],
  ["a child has no unread notification", [agent, { ...child, requiresAttention: false }], "done"],
  [
    "another workspace receives attention",
    [agent, { ...child, workspace: { key: "second:w" } }],
    "done",
  ],
  ["a subagent finishes", [agent, child], "attention"],
  ["the same agent fails", [{ ...agent, attentionReason: "error" }], "attention"],
  [
    "the same agent finishes again",
    [{ ...agent, lastActivityAt: "2026-01-01T12:03:00Z" }],
    "attention",
  ],
]) {
  test(`unchanged workspace timestamps when ${description}`, () => {
    const next = review(reviewed, workspace, agents);
    assert.equal(displayIndicator(workspace, next), expected);
  });
}

test("a clear followed by the same event with no timestamps lights up again", () => {
  const item = { ...workspace, statusEnteredAt: null, lastPromptAt: null };
  const read = review(new Map(), item, [], item.ref.key);
  const cleared = review(read, { ...item, indicator: "done" }, []);
  assert.equal(displayIndicator(item, review(cleared, item, [])), "attention");
});

test("a returning agent is unread even when its timestamps are reused", () => {
  const cleared = review(reviewed, workspace, []);
  assert.equal(displayIndicator(workspace, review(cleared, workspace, [agent])), "attention");
});

for (const [description, moves, expected] of [
  ["before the host publishes a move", new Map([["first:w", "b"]]), "b"],
  ["when returning to 未分類", new Map([["first:w", null]]), null],
  ["after the destination was deleted", new Map([["first:w", "deleted"]]), null],
  ["when another host moves the same local ID", new Map([["second:w", "b"]]), "a"],
  ["after rolling back a rejected move", new Map(), "a"],
]) {
  test(`the check and the only matching section agree ${description}`, () => {
    const matches = [...index.ids, null].filter((id) =>
      projectQuery(defaultPreferences, new Map(), new Map()).where(workspace) &&
      workspaceCategory(workspace, index, moves) === id,
    );
    assert.deepEqual([workspaceCategory(workspace, index, moves), matches], [expected, [expected]]);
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

test("background workspaces stay hidden even during a category move", () => {
  const moves = new Map([[workspace.ref.key, "b"]]);
  const hidden = { ...workspace, background: true };
  assert.deepEqual(
    [...index.ids, null].filter((id) => workspaceCategory(hidden, index, moves) === id &&
      projectQuery(defaultPreferences, new Map(), new Map()).where(hidden)),
    [],
  );
});

test("pin time takes priority over creation time in the pinned section", () => {
  const older = { pinnedAt: "2026-01-05", createdAt: "2026-01-01" };
  const newer = { pinnedAt: "2026-01-04", createdAt: "2026-01-02" };
  assert.deepEqual([newer, older].sort(pinQuery(defaultPreferences).orderBy), [older, newer]);
});

const alpha = { key: "first:a" };
const beta = { key: "first:b" };
const other = { key: "second:a" };
const projects = [
  { key: "Beta", items: [beta] },
  { key: "Alpha", items: [other, alpha] },
];

test("workspace order does not reorder projects, including names shared across hosts", () => {
  const pinned = { key: "first:pinned" };
  const groups = [
    { key: beta.key, items: [pinned, workspace.ref] },
    { key: other.key, items: [{ key: "second:w" }] },
    { key: alpha.key, items: [{ key: "first:new" }] },
  ];
  const result = sectionProjects(projects, groups, index, "a");
  assert.deepEqual(result.map((group) => group.ref), [alpha, other, beta]);
  assert.deepEqual(result[2].items, [pinned, workspace.ref]);
});

test("unassigned projects appear alongside unowned workspaces in 未分類", () => {
  const assigned = categoryIndex({
    categories,
    projectCategories: { [alpha.key]: "a", [beta.key]: "b" },
  });
  const unowned = { key: "no-project", items: [workspace.ref] };
  assert.deepEqual(sectionProjects(projects, [unowned], assigned, null), [
    { key: "no-project", ref: null, name: "プロジェクトなし", items: [workspace.ref] },
    { key: other.key, ref: other, name: "Alpha", items: [] },
  ]);
});

test("an empty project stays in its assigned category alongside another project's override", () => {
  const assigned = categoryIndex({ categories, projectCategories: { [alpha.key]: "a" } });
  const groups = [{ key: beta.key, items: [workspace.ref] }];
  assert.deepEqual(sectionProjects(projects, groups, assigned, "a"), [
    { key: alpha.key, ref: alpha, name: "Alpha", items: [] },
    { key: beta.key, ref: beta, name: "Beta", items: [workspace.ref] },
  ]);
});

const local = { serverId: "first", label: "Laptop" };
const remote = { serverId: "second", label: "Office" };
for (const [description, hosts, expected] of [
  ["one host", [remote], "Review"],
  ["multiple hosts", [local, remote], "Review（Office）"],
  ["duplicate host names", [{ ...local, label: "Office" }, remote], "Review（Office (second)）"],
  ["an unnamed host", [local, { ...remote, label: "" }], "Review（second）"],
]) {
  test(`workspace label for ${description}`, () => {
    assert.equal(workspaceTarget("Review", workspaceHostLabel(hosts, "second")), expected);
  });
}
