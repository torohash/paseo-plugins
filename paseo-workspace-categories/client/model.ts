import {
  defineSettings,
  type PluginWorkspaceSnapshot,
  type WorkspaceIndicator,
} from "@getpaseo/plugin";
import type { PluginPaseoApi, WorkspaceRef } from "@getpaseo/plugin/client";
import { z } from "zod";

export const layoutSettings = defineSettings({
  id: "layout",
  scope: "device",
  version: 1,
  schema: z.object({ collapsed: z.array(z.string()).default([]) }),
});

export type Moves = ReadonlyMap<string, string | null>;

export function workspaceCategory(
  workspace: PluginWorkspaceSnapshot,
  ids: ReadonlySet<string>,
  moves?: Moves,
) {
  const id = moves?.has(workspace.ref.key)
    ? moves.get(workspace.ref.key)
    : workspace.metadata.workspaceCategory;
  return typeof id === "string" && ids.has(id) ? id : null;
}

export type WorkspaceAction =
  | { kind: "move"; id: string | null }
  | { kind: "rename"; title: string }
  | { kind: "pin"; pinned: boolean }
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
    case "archive": {
      const result = action.force ? await workspace.archive({ force: true }) : await workspace.archive();
      if (result.error) throw new Error(result.error);
      if (!result.archivedAt) {
        const warnings = result.warnings?.map((warning) => warning.message) ?? [];
        if (warnings.length > 0) throw new ArchiveWarningsError(warnings);
        throw new Error("ワークスペースをアーカイブできませんでした");
      }
      return result;
    }
  }
}

export function projectQuery(
  categoryId: string | null,
  categoryIds: ReadonlySet<string>,
  moves?: Moves,
) {
  return {
    where(workspace: PluginWorkspaceSnapshot) {
      return (
        !workspace.archivingAt && categoryId === workspaceCategory(workspace, categoryIds, moves)
      );
    },
    groupBy: (workspace: PluginWorkspaceSnapshot) => workspace.project?.key ?? "no-project",
    orderBy(a: PluginWorkspaceSnapshot, b: PluginWorkspaceSnapshot) {
      return (
        Number(!!b.pinnedAt) - Number(!!a.pinnedAt) ||
        (b.createdAt ?? "").localeCompare(a.createdAt ?? "") ||
        a.ref.key.localeCompare(b.ref.key)
      );
    },
  };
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

// A new turn on the same workspace must be able to request attention again.
export function reviewKey(workspace: PluginWorkspaceSnapshot) {
  return JSON.stringify([
    workspace.ref.key,
    workspace.indicator,
    workspace.statusEnteredAt,
    workspace.lastPromptAt,
  ]);
}

export function displayIndicator(
  workspace: PluginWorkspaceSnapshot,
  reviewed: ReadonlySet<string>,
) {
  return canReview(workspace) && reviewed.has(reviewKey(workspace)) ? "done" : workspace.indicator;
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
