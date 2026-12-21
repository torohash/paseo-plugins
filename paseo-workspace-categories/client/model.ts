import { defineSettings, type PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import { z } from "zod";

export const layoutSettings = defineSettings({
  id: "layout",
  scope: "device",
  version: 1,
  schema: z.object({ collapsed: z.array(z.string()).default([]) }),
});

export function projectQuery(categoryId: string | null, categoryIds: ReadonlySet<string>) {
  return {
    where(workspace: PluginWorkspaceSnapshot) {
      const id = workspace.metadata.workspaceCategory;
      return categoryId === (typeof id === "string" && categoryIds.has(id) ? id : null);
    },
    groupBy: (workspace: PluginWorkspaceSnapshot) => workspace.project?.key ?? "no-project",
    orderBy: ["statusEnteredAt", "desc"] as const,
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
  return `${Math.floor(minutes / 1440)}d`;
}
