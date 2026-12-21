import type { Group, ProjectRef, WorkspaceRef } from "@getpaseo/plugin/client";
import type { WorkspaceIndicator } from "@getpaseo/plugin";
import {
  collapseKey,
  orderedRows,
  sectionProjects,
  statusOrder,
  type CategoryIndex,
  type Layout,
  type Preferences,
  type ProjectGroup,
} from "./model.ts";

export const statusNames: Record<WorkspaceIndicator, string> = {
  needs_input: "入力待ち",
  failed: "失敗",
  attention: "確認待ち",
  running: "作業中",
  waiting: "待機中",
  done: "完了",
};

// Equivalent repositories share one header unless there are several checkouts
// on one host or the user assigned them to different categories.
export function projectViews(
  projects: readonly Group<ProjectRef>[],
  index: CategoryIndex,
  read: (ref: ProjectRef) => { projectKey?: string | null } | undefined,
) {
  const views = new Map<string, string>();
  const equivalents = new Map<string, ProjectRef[]>();
  for (const { items } of projects) {
    for (const ref of items) {
      const key = read(ref)?.projectKey;
      if (!key) continue;
      const matches = equivalents.get(key) ?? [];
      matches.push(ref);
      equivalents.set(key, matches);
    }
  }
  for (const [key, refs] of equivalents) {
    const hosts = new Map<string, number>();
    for (const ref of refs) hosts.set(ref.hostId, (hosts.get(ref.hostId) ?? 0) + 1);
    const placements = new Map<string | null, ProjectRef[]>();
    for (const ref of refs) {
      if (hosts.get(ref.hostId) !== 1) continue;
      const id = index.projectCategory(ref);
      const members = placements.get(id) ?? [];
      members.push(ref);
      placements.set(id, members);
    }
    for (const members of placements.values()) {
      if (members.length < 2) continue;
      const group = JSON.stringify(["shared", key, ...members.map((r) => r.key).sort()]);
      for (const member of members) views.set(member.key, group);
    }
  }
  return views;
}

export function visibleRows(
  items: readonly WorkspaceRef[],
  statuses: ReadonlyMap<string, WorkspaceIndicator>,
  selected: string | undefined,
  collapsed: boolean,
  expanded: boolean,
  pinned = false,
) {
  if (collapsed) {
    return { leading: items.find((w) => w.key === selected), rows: [], hidden: 0 };
  }
  const baseline: WorkspaceRef[] = [];
  const overflow: WorkspaceRef[] = [];
  items.forEach((ref, index) => {
    const visible = pinned ? index < 20 : index < 7 || (statuses.get(ref.key) ?? "done") !== "done";
    (visible ? baseline : overflow).push(ref);
  });
  const promoted = overflow.find((ref) => ref.key === selected);
  const hidden = overflow.length - Number(!!promoted);
  if (expanded || !hidden) return { leading: undefined, rows: items, hidden };
  return { leading: promoted, rows: baseline, hidden };
}

export type RowGroup = ProjectGroup &
  ReturnType<typeof visibleRows> & {
    fold: string;
    collapsed: boolean;
    more: boolean;
    scope: string;
  };

export interface CategorySection {
  id: string | null;
  groups: RowGroup[];
  collapsed: boolean;
  peek?: WorkspaceRef;
}

// The home group follows the project. A split caused by an individual override
// has its own disclosure in the other category.
export function projectFold(id: string | null, group: ProjectGroup, index: CategoryIndex) {
  return group.ref && index.projectCategory(group.ref) === id
    ? "project:" + group.key
    : collapseKey(id, group.key);
}

export function normalizeFolds(
  keys: string[],
  index: CategoryIndex,
  projects: readonly Group<ProjectRef>[],
) {
  const homes = new Map<string, string>();
  for (const group of projects) {
    for (const ref of group.items) {
      homes.set(collapseKey(index.projectCategory(ref), ref.key), "project:" + ref.key);
    }
  }
  return new Set(keys.map((key) => homes.get(key) ?? key));
}

interface ListInput {
  index: CategoryIndex;
  projects: readonly Group<ProjectRef>[];
  views: ReadonlyMap<string, string>;
  byCategory: readonly Group<WorkspaceRef>[];
  groups: readonly Group<WorkspaceRef>[];
  pins: readonly WorkspaceRef[];
  statuses: ReadonlyMap<string, WorkspaceIndicator>;
  activeHost?: string;
  selected?: string;
  display: Preferences;
  order: Layout["order"];
  collapsed: ReadonlySet<string>;
  expanded: ReadonlySet<string>;
}

export function projectSidebar(input: ListInput) {
  const { index, display, order, collapsed, expanded, selected, statuses } = input;
  const shortcuts: WorkspaceRef[] = [];
  const visible: WorkspaceRef[] = [];
  const folded = collapsed.has("workspaces");
  const manual = display.group === "project" && display.sort === "manual";
  const record = (group: RowGroup) => {
    if (!group.collapsed) shortcuts.push(...group.items);
    if (group.leading) visible.push(group.leading);
    visible.push(...group.rows);
  };
  function resolve(group: ProjectGroup, fold: string, pins = false): RowGroup {
    const scope = pins ? "pins" : "workspaces:" + group.key;
    const items =
      pins || (manual && group.ref) ? orderedRows(group.items, order[scope]) : group.items;
    const more = expanded.has(fold);
    const closed = collapsed.has(fold);
    return {
      ...group,
      items,
      fold,
      scope,
      more,
      collapsed: closed,
      ...visibleRows(items, statuses, selected, closed, more, pins),
    };
  }
  const pinned = resolve(
    { key: "pins", ref: null, name: "ピン留め", items: input.pins },
    "pins",
    true,
  );
  record(pinned);

  const sections: CategorySection[] = [];
  let peek: WorkspaceRef | undefined;
  const projectMode = display.group === "project";
  const categories = new Map(
    input.byCategory.map((c) => [c.key, new Set(c.items.map((w) => w.key))]),
  );
  const hosts = new Set<string>();
  for (const pin of input.pins) hosts.add(pin.hostId);
  for (const id of [...index.ids, null]) {
    const keys = categories.get(id ?? "");
    const placements = keys
      ? input.groups.flatMap((group) => {
          const items = group.items.filter((w) => keys.has(w.key));
          return items.length ? [{ ...group, items }] : [];
        })
      : [];
    let groups: readonly ProjectGroup[];
    if (projectMode) {
      const projects = sectionProjects(
        input.projects,
        placements,
        index,
        id,
        input.views,
        input.activeHost,
      );
      const unowned = projects[0]?.ref === null ? projects.shift() : undefined;
      const ordered = orderedRows(projects, order["projects:" + (id ?? "")]);
      groups = unowned ? [unowned, ...ordered] : ordered;
      if (display.labelFilter.length) groups = groups.filter((g) => g.items.length);
    } else {
      groups = placements.map(({ key, items }) => ({
        key,
        name: key === "all" ? "ワークスペース" : statusNames[key as WorkspaceIndicator],
        items,
        ref: null,
      }));
      if (display.group === "status") {
        groups = [...groups].sort(
          (a, b) =>
            statusOrder.indexOf(a.key as WorkspaceIndicator) -
            statusOrder.indexOf(b.key as WorkspaceIndicator),
        );
      }
    }
    const section: CategorySection = { id, collapsed: collapsed.has(collapseKey(id)), groups: [] };
    for (const group of groups) {
      if (group.ref) hosts.add(group.ref.hostId);
      for (const ref of group.projects ?? []) hosts.add(ref.hostId);
      for (const item of group.items) {
        hosts.add(item.hostId);
        if (item.key === selected) {
          if (folded) peek = item;
          else if (section.collapsed) section.peek = item;
        }
      }
      const resolved = resolve(group, projectFold(id, group, index));
      if (!folded && !section.collapsed) record(resolved);
      section.groups.push(resolved);
    }
    if (section.peek) visible.push(section.peek);
    sections.push(section);
  }
  if (peek) visible.push(peek);
  return { sections, pinned, visible, shortcuts, peek, folded, hosts };
}

export interface Selection {
  keys: Set<string>;
  anchor: string;
  base?: Set<string>;
}

export function selectRow(
  current: Selection | undefined,
  key: string,
  range: boolean,
  visible: readonly WorkspaceRef[],
): Selection {
  if (!current) return { keys: new Set([key]), anchor: key };
  const keys = new Set(current.keys);
  if (range) {
    const start = visible.findIndex((w) => w.key === current.anchor);
    const end = visible.findIndex((w) => w.key === key);
    if (start !== -1 && end !== -1) {
      const base = current.base ?? current.keys;
      const rows = visible.slice(Math.min(start, end), Math.max(start, end) + 1);
      return { anchor: current.anchor, base, keys: new Set([...base, ...rows.map((w) => w.key)]) };
    }
  }
  if (range || !keys.delete(key)) keys.add(key);
  return { keys, anchor: key };
}
