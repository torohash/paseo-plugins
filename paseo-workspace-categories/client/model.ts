import type { UniqueIdentifier } from "@dnd-kit/core";
import { arrayMove, type SortableData } from "@dnd-kit/sortable";
import {
  defineSettings,
  type PluginAgentSnapshot,
  type PluginWorkspaceSnapshot,
  type WorkspaceIndicator,
} from "@getpaseo/plugin";
import type {
  Group,
  PluginHostSummary,
  PluginPaseoApi,
  ProjectRef,
  WorkspaceRef,
} from "@getpaseo/plugin/client";
import { z } from "zod";
import type { CategoryValues } from "../shared/categories";

const preferences = z.object({
  group: z.enum(["project", "status", "none"]).default("project"),
  sort: z.enum(["manual", "created", "lastPrompt", "status", "statusChange"]).default("created"),
  title: z.enum(["title", "branch"]).default("title"),
  trailing: z.enum(["timestamp", "diff", "none"]).default("timestamp"),
  checks: z.enum(["iconAndText", "icon", "none"]).default("iconAndText"),
  branch: z.boolean().default(false),
  project: z.boolean().default(false),
  host: z.boolean().default(true),
  changeRequest: z.boolean().default(true),
  services: z.boolean().default(true),
  labels: z.boolean().default(true),
  waitingCount: z.boolean().default(true),
  heartbeats: z.boolean().default(true),
  showBackground: z.boolean().default(false),
  hosts: z.array(z.string()).default([]),
  projects: z.array(z.string()).default([]),
  labelFilter: z.array(z.string()).default([]),
});

export type Preferences = z.infer<typeof preferences>;
export const defaultPreferences = preferences.parse({});

export const layoutSettings = defineSettings({
  id: "layout",
  scope: "device",
  version: 1,
  schema: z.object({
    display: preferences.optional(),
    collapsed: z.array(z.string()).default([]),
    order: z.record(z.string(), z.array(z.string())).default({}),
  }),
});

export type Layout = z.infer<typeof layoutSettings.schema>;

// Keep new entries in their default slots (e.g. a new pin goes to the top).
// A workspace belongs to just one project, even if overrides split its rows
// across categories. Moving the whole project therefore keeps its row order.
export function orderedRows<T extends { key: string }>(rows: readonly T[], order?: string[]) {
  if (!order?.length) return rows;
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const saved = new Set(order);
  const present = [...saved].flatMap((key) => byKey.get(key) ?? []);
  let index = 0;
  return rows.map((row) => (saved.has(row.key) ? present[index++] : row));
}

export function saveOrder(layout: Layout, scope: string, keys: string[]): Layout {
  // Preserve keys hidden by workspace overrides or a disconnected host.
  const visible = new Set(keys);
  const hidden = layout.order[scope]?.filter((key) => !visible.has(key)) ?? [];
  return { ...layout, order: { ...layout.order, [scope]: [...keys, ...hidden] } };
}

export interface RowData {
  reference: ProjectRef | WorkspaceRef | null;
  categoryId: string | null;
  projectKey?: string;
  groupKey?: string;
  scope: string;
  keys: string[];
  gap: number;
  reorder?: boolean;
  projects?: readonly ProjectRef[];
}

export type SortableSlot = RowData & SortableData;

export type DropTarget =
  | { kind: "row"; id: UniqueIdentifier; index: number }
  | {
      kind: "category";
      id: string | null;
      insert?: { scope: string; keys: string[]; key: string; index: number; top: number };
    };

function insertionKey(source: SortableSlot, slot: SortableSlot) {
  if (source.projectKey === slot.projectKey) return source.keys[source.sortable.index];

  // A workspace can position a newly visible group, never an existing one.
  const group = source.projectKey;
  if (!group || slot.projectKey || slot.keys.includes(group)) return;
  // Clearing an override restores inheritance. An assigned project stays out of 未分類.
  if (slot.categoryId === null && group !== "no-project") return;
  return group;
}

export function dropTarget(
  source: SortableSlot,
  categoryId: string | null,
  header: boolean,
  row?: { slot: SortableSlot; top: number; bottom: number; y: number },
): DropTarget | undefined {
  if (source.scope === "pins" || row?.slot.scope === "pins") {
    if (source.scope !== row?.slot.scope) return;
    return {
      kind: "row",
      id: row.slot.sortable.items[row.slot.sortable.index],
      index: row.slot.sortable.index,
    };
  }
  const category = { kind: "category", id: categoryId } as const;
  if (header) return category;
  if (source.categoryId === categoryId) {
    if (source.reorder === false || row?.slot.sortable.containerId !== source.sortable.containerId)
      return;
    const { slot, bottom, y } = row;
    const { index, items } = slot.sortable;
    // A slot includes its trailing gap. Moving upwards into it inserts after
    // this neighbour, whereas dropping on the neighbour inserts before it.
    const to = index < source.sortable.index && y >= bottom - slot.gap ? index + 1 : index;
    return { kind: "row", id: items[to], index: to };
  }
  if (!row || row.slot.reorder === false) return category;
  const { slot, top, bottom, y } = row;
  const key = insertionKey(source, slot);
  if (key === undefined) return category;
  const after = y >= (top + bottom - slot.gap) / 2;
  const index = slot.sortable.index + (after ? 1 : 0);
  return {
    ...category,
    insert: {
      scope: slot.scope,
      keys: slot.keys,
      key,
      index,
      top: (after ? bottom : top) - (index ? slot.gap / 2 : 0),
    },
  };
}

export function orderForDrop(layout: Layout, source: SortableSlot, target: DropTarget) {
  if (target.kind === "row") {
    if (source.sortable.index === target.index) return;
    const keys = arrayMove(source.keys, source.sortable.index, target.index);
    return saveOrder(layout, source.scope, keys);
  }
  if (!target.insert) return;
  const { scope, keys, key, index } = target.insert;
  // An override may already show the project at the destination.
  const next = keys.filter((item) => item !== key);
  const previous = keys.indexOf(key);
  next.splice(previous >= 0 && previous < index ? index - 1 : index, 0, key);
  return saveOrder(layout, scope, next);
}

export type Moves = ReadonlyMap<string, string | null>;

export function categoryIndex({ categories, projectCategories }: CategoryValues) {
  const ids = new Set(categories.map((category) => category.id));
  return {
    ids,
    projectCategory(project: ProjectRef | null) {
      const id = project && projectCategories[project.key];
      return id && ids.has(id) ? id : null;
    },
  };
}

export type CategoryIndex = ReturnType<typeof categoryIndex>;

export function assignProject(values: CategoryValues, key: string, id: string | null) {
  const projectCategories = { ...values.projectCategories };
  if (id === null) delete projectCategories[key];
  else projectCategories[key] = id;
  return { ...values, projectCategories };
}

export function deleteCategory(values: CategoryValues, id: string) {
  return {
    ...values,
    categories: values.categories.filter((category) => category.id !== id),
    projectCategories: Object.fromEntries(
      Object.entries(values.projectCategories).filter(([, assigned]) => assigned !== id),
    ),
  };
}

export function workspaceCategory(
  workspace: PluginWorkspaceSnapshot,
  index: CategoryIndex,
  moves?: Moves,
) {
  const id = moves?.has(workspace.ref.key)
    ? moves.get(workspace.ref.key)
    : workspace.metadata.workspaceCategory;
  return typeof id === "string" && index.ids.has(id)
    ? id
    : index.projectCategory(workspace.project);
}

export type WorkspaceAction =
  | { kind: "move"; id: string | null }
  | { kind: "rename"; title: string }
  | { kind: "pin"; pinned: boolean }
  | { kind: "label"; name: string; assigned: boolean }
  | { kind: "archive"; force?: boolean };

export class ArchiveWarningsError extends Error {
  readonly warnings: string[];
  constructor(warnings: string[]) {
    super(warnings.join("\n"));
    this.name = "ArchiveWarningsError";
    this.warnings = warnings;
  }
}

export async function applyWorkspaceAction(
  paseo: PluginPaseoApi,
  reference: WorkspaceRef,
  action: WorkspaceAction,
) {
  const workspace = paseo.workspaces.ref(reference);
  switch (action.kind) {
    case "move":
      return workspace.setMetadata({ workspaceCategory: action.id });
    case "rename":
      return workspace.setTitle(action.title);
    case "pin":
      return workspace.setPinned(action.pinned);
    case "label":
      return workspace.setLabel(action.name, { assigned: action.assigned });
    case "archive": {
      const result = action.force
        ? await workspace.archive({ force: true })
        : await workspace.archive();
      if ("canceled" in result && result.canceled) return result;
      if (result.warnings?.length) {
        throw new ArchiveWarningsError(result.warnings.map((warning) => warning.message));
      }
      if (result.error) throw new Error(result.error);
      if (!result.archivedAt) {
        throw new Error("ワークスペースをアーカイブできませんでした");
      }
      return result;
    }
  }
}

export function workspaceHostLabel(hosts: readonly PluginHostSummary[], hostId: string) {
  if (hosts.length < 2) return null;
  const host = hosts.find((item) => item.serverId === hostId);
  if (!host?.label) return hostId;
  return hosts.some((item) => item !== host && item.label === host.label)
    ? `${host.label} (${hostId})`
    : host.label;
}

export function workspaceTarget(name: string, hostLabel: string | null) {
  return hostLabel ? `${name}（${hostLabel}）` : name;
}

export const statusOrder: WorkspaceIndicator[] = [
  "needs_input",
  "failed",
  "attention",
  "running",
  "waiting",
  "done",
];

export function workspaceOrder(
  display: Preferences,
  reviewed: Reviews,
  marked?: ReadonlyMap<string, string>,
) {
  const { group, sort } = display;
  return (a: PluginWorkspaceSnapshot, b: PluginWorkspaceSnapshot) => {
    if (
      group === "status" ||
      (group === "none" && (sort === "status" || sort === "statusChange"))
    ) {
      const rank = (w: PluginWorkspaceSnapshot) =>
        statusOrder.indexOf(displayIndicator(w, reviewed, marked));
      return (
        (sort === "statusChange" && group === "none" ? 0 : rank(a) - rank(b)) ||
        (b.statusEnteredAt ?? "").localeCompare(a.statusEnteredAt ?? "") ||
        (a.projectDisplayName ?? "").localeCompare(b.projectDisplayName ?? "") ||
        a.name.localeCompare(b.name) ||
        a.ref.key.localeCompare(b.ref.key)
      );
    }
    const time = (w: PluginWorkspaceSnapshot) =>
      Date.parse((sort === "lastPrompt" && w.lastPromptAt) || w.createdAt || "") || 0;
    return time(b) - time(a) || a.ref.key.localeCompare(b.ref.key);
  };
}

export function matchesFilters(w: PluginWorkspaceSnapshot, display: Preferences) {
  return (
    (!w.background || display.showBackground) &&
    (!display.hosts.length || display.hosts.includes(w.hostId)) &&
    (!display.projects.length || (w.project && display.projects.includes(w.project.key))) &&
    (!display.labelFilter.length ||
      (w.labels.length ? w.labels : [""]).some((name) =>
        display.labelFilter.includes(name.toLowerCase()),
      ))
  );
}

export function pinQuery(display: Preferences) {
  return {
    where: (w: PluginWorkspaceSnapshot) => !!w.pinnedAt && !!matchesFilters(w, display),
    orderBy: (a: PluginWorkspaceSnapshot, b: PluginWorkspaceSnapshot) =>
      (b.pinnedAt ?? "").localeCompare(a.pinnedAt ?? "") || a.ref.key.localeCompare(b.ref.key),
  };
}

export function projectQuery(
  display: Preferences,
  reviewed: Reviews,
  projects: ReadonlyMap<string, string>,
  marked?: ReadonlyMap<string, string>,
) {
  return {
    where: (w: PluginWorkspaceSnapshot) => !w.pinnedAt && !!matchesFilters(w, display),
    groupBy(w: PluginWorkspaceSnapshot) {
      if (display.group === "none") return "all";
      if (display.group === "status") return displayIndicator(w, reviewed, marked);
      return w.project ? (projects.get(w.project.key) ?? w.project.key) : "no-project";
    },
    orderBy: workspaceOrder(display, reviewed, marked),
  };
}

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export interface ProjectGroup {
  key: string;
  ref: ProjectRef | null;
  name: string;
  projects?: readonly ProjectRef[];
  items: readonly WorkspaceRef[];
}

export function sectionProjects(
  projects: readonly Group<ProjectRef>[],
  groups: readonly Group<WorkspaceRef>[],
  index: CategoryIndex,
  categoryId: string | null,
  views: ReadonlyMap<string, string> = new Map(),
  activeHost?: string,
) {
  const rows = new Map(groups.map((group) => [group.key, group.items]));
  const result: ProjectGroup[] = [];
  for (const { key: name, items } of projects) {
    for (const ref of items) {
      const key = views.get(ref.key) ?? ref.key;
      const workspaces = rows.get(key);
      // Keep the home row even when every workspace has an override elsewhere.
      if (!workspaces && index.projectCategory(ref) !== categoryId) continue;
      const shared = views.has(ref.key) && result.find((group) => group.key === key);
      if (shared) {
        shared.projects = [...(shared.projects ?? [shared.ref!]), ref];
        if (ref.hostId === activeHost) shared.ref = ref;
      } else {
        result.push({ key, ref, name, items: workspaces ?? [] });
      }
    }
  }
  result.sort((a, b) => names.compare(a.name, b.name) || a.key.localeCompare(b.key));
  const unowned = rows.get("no-project");
  if (unowned) {
    result.unshift({ key: "no-project", ref: null, name: "プロジェクトなし", items: unowned });
  }
  return result;
}

export function collapseKey(categoryId: string | null, projectKey?: string) {
  return JSON.stringify([categoryId, projectKey]);
}

export function toggleCollapsed(collapsed: string[], key: string) {
  return collapsed.includes(key) ? collapsed.filter((item) => item !== key) : [...collapsed, key];
}

export function relativeTime(date: string, now: number) {
  const minutes = Math.floor((now - Date.parse(date)) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 7 * 1440) return `${Math.floor(minutes / 1440)}d`;
  const day = new Date(date);
  return `${day.toLocaleDateString("en-US", { month: "short" })} ${day.getDate()}`;
}

export interface Opening {
  from: string | undefined;
  target: string;
}

export function selectedWorkspace(active: string | undefined, opening?: Opening) {
  return opening && active === opening.from ? opening.target : active;
}

export function canReview(workspace: PluginWorkspaceSnapshot) {
  return workspace.indicator === "attention" || workspace.indicator === "failed";
}

export function workspaceEvent(workspace: PluginWorkspaceSnapshot) {
  return JSON.stringify([
    workspace.ref.key,
    workspace.indicator,
    workspace.statusEnteredAt,
    workspace.lastPromptAt,
  ]);
}

// Query results contain stable refs. Group by the event so another completion
// is observable even when the workspace's aggregate status has not changed.
export const agentAttention = {
  where: (agent: PluginAgentSnapshot) =>
    !agent.background && agent.requiresAttention && agent.attentionReason !== "permission",
  groupBy: (agent: PluginAgentSnapshot) => ({
    key: JSON.stringify([agent.ref.key, agent.attentionReason, agent.lastActivityAt]),
    title: agent.workspace.key,
  }),
};

interface Review {
  event: string;
  agents: Set<string>;
}

export type Reviews = ReadonlyMap<string, Review>;

export function reviewAttention(
  previous: Reviews,
  workspaces: readonly Group<WorkspaceRef>[],
  agents: readonly { key: string; title: string | null }[],
  opened?: string,
): Reviews {
  const next = new Map<string, Review>();
  for (const {
    key: event,
    items: [workspace],
  } of workspaces) {
    if (workspace.key === opened || previous.get(workspace.key)?.event === event) {
      next.set(workspace.key, { event, agents: new Set() });
    }
  }
  // A cleared agent must not light up an old event. A newly requesting agent
  // invalidates the review, even if the workspace is still selected.
  for (const { key, title: workspace } of agents) {
    if (!workspace) continue;
    if (workspace === opened || previous.get(workspace)?.agents.has(key)) {
      next.get(workspace)?.agents.add(key);
    } else {
      next.delete(workspace);
    }
  }
  return next;
}

export function displayIndicator(
  workspace: PluginWorkspaceSnapshot,
  reviewed: Reviews,
  marked?: ReadonlyMap<string, string>,
): WorkspaceIndicator {
  if (
    workspace.indicator === "done" &&
    marked?.get(workspace.ref.key) === workspaceEvent(workspace)
  )
    return "attention";
  return canReview(workspace) &&
    reviewed.get(workspace.ref.key)?.event === workspaceEvent(workspace)
    ? "done"
    : workspace.indicator;
}

const priority: WorkspaceIndicator[] = ["needs_input", "failed", "running", "waiting", "attention"];

export function projectBadge(indicators: readonly string[]) {
  return priority.find((indicator) => indicators.includes(indicator)) ?? null;
}

export function sidebarMetrics(base: number, compact: boolean, native: boolean) {
  const touch = compact || native;
  const scale = Math.max(1, base / (native ? 15 : 14));
  const px = (value: number) => Math.round(value * scale);
  const icon = touch ? 20 : 16;
  const chevron = touch ? 18 : 14;
  const groupHeight = px(touch ? 44 : 30);
  const sectionBottom = px(touch ? 4 : 8);
  return {
    touch,
    icon,
    chevron,
    actionSize: touch ? 44 : 24,
    chevronMargin: 2 - chevron / 2,
    timeMargin: 2 - chevron / 4 - 0.5,
    rowHeight: px(touch ? 44 : 36),
    linkHeight: px(touch ? 36 : 24),
    rowPadding: px(8),
    titleLine: px(20),
    itemGap: px(2),
    textLine: px(16),
    groupFont: px(13),
    groupHeight,
    groupPadding: px(14),
    sectionTop: px(touch ? 16 : 8),
    sectionBottom,
    foldedTail: touch ? px(12) : 0,
    // Measure from title ink to the first project icon, including its inset.
    groupLead: px(touch ? 16 : 21) - sectionBottom - (groupHeight - icon) / 2,
  };
}
