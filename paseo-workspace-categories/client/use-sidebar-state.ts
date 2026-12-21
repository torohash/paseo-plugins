import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  useActionHandler,
  useActionScope,
  useProjects,
  useAgents,
  type PluginHostSummary,
  usePaseo,
  useSettings,
  useWorkspaces,
  type PluginSidebarViewProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import {
  agentAttention,
  applyWorkspaceAction,
  canReview,
  defaultPreferences,
  displayIndicator,
  pinQuery,
  projectQuery,
  workspaceCategory,
  type CategoryIndex,
  layoutSettings,
  type Layout,
  reviewAttention,
  selectedWorkspace,
  workspaceEvent,
  type Moves,
  type Opening,
  type Reviews,
  type WorkspaceAction,
} from "./model";
import type { useHostDetails } from "./use-host-details";
import { normalizeFolds, projectSidebar, projectViews } from "./projection";
import { appFocused, subscribeFocus, watchHints } from "./web";

export function useSidebarState({ active, navigation }: PluginSidebarViewProps) {
  const paseo = usePaseo();
  const activeKey = active.workspace?.key;
  const [opening, setOpening] = useState<Opening>();
  const selected = selectedWorkspace(activeKey, opening);
  useEffect(() => setOpening(undefined), [activeKey]);

  // Only the app's internal DaemonClient exposes clearAgentAttention. Acknowledge
  // the events present at focus time, never every update to the active workspace.
  const unread = useWorkspaces({ where: canReview, groupBy: workspaceEvent });
  const agents = useAgents(agentAttention);
  const [reviewed, setReviewed] = useState<Reviews>(new Map());
  const visible = useSyncExternalStore(subscribeFocus, appFocused);
  // An active ref can arrive before its workspace on navigation or reconnect.
  const [current] = useWorkspaces({ where: (w) => w.ref.key === selected });
  const focused = visible ? current?.key : undefined;
  const [marked, setMarked] = useState(new Map<string, string>());
  function markRead(key: string) {
    setReviewed((previous) => reviewAttention(previous, unread, agents, key));
    setMarked((previous) => {
      if (!previous.has(key)) return previous;
      const next = new Map(previous);
      next.delete(key);
      return next;
    });
  }
  function markUnread(workspace: PluginWorkspaceSnapshot) {
    if (canReview(workspace)) {
      setReviewed((previous) => {
        const next = new Map(previous);
        next.delete(workspace.ref.key);
        return next;
      });
    } else {
      setMarked((previous) => new Map(previous).set(workspace.ref.key, workspaceEvent(workspace)));
    }
  }
  const lastFocus = useRef<string | undefined>(undefined);
  useEffect(() => {
    const entered = focused !== lastFocus.current;
    lastFocus.current = focused;
    if (entered && focused) markRead(focused);
    else setReviewed((previous) => reviewAttention(previous, unread, agents));
  }, [focused, unread, agents]);

  function open(reference: WorkspaceRef) {
    navigation.openWorkspace(reference);
    setOpening({ from: activeKey, target: reference.key });
    markRead(reference.key);
  }

  // setMetadata can resolve before the collection publishes the change.
  const [moves, setMoves] = useState<Moves>(new Map());
  const awaiting = useWorkspaces({
    where: (w) =>
      moves.has(w.ref.key) && moves.get(w.ref.key) !== (w.metadata.workspaceCategory ?? null),
  });
  useEffect(() => {
    if (awaiting.length === moves.size) return;
    const keys = new Set(awaiting.map((ref) => ref.key));
    setMoves(new Map([...moves].filter(([key]) => keys.has(key))));
  }, [awaiting, moves]);

  function previewMove(ref: WorkspaceRef, id: string | null | undefined) {
    setMoves((previous) => {
      const next = new Map(previous);
      if (id === undefined) next.delete(ref.key);
      else next.set(ref.key, id);
      return next;
    });
  }

  const pending = useRef(new Set<string>());
  async function perform(reference: WorkspaceRef, action: WorkspaceAction) {
    if (pending.current.has(reference.key)) {
      throw new Error("このワークスペースの操作が完了するまでお待ちください");
    }
    pending.current.add(reference.key);
    if (action.kind === "move") previewMove(reference, action.id);
    try {
      return await applyWorkspaceAction(paseo, reference, action);
    } catch (error) {
      if (action.kind === "move") previewMove(reference, moves.get(reference.key));
      throw error;
    } finally {
      pending.current.delete(reference.key);
    }
  }

  return { selected, open, reviewed, marked, markRead, markUnread, moves, perform };
}

// A second click can precede the SDK publishing the first save. Keep responding
// to clicks and write each new layout against the revision the SDK just returned.
export function useLayout() {
  const settings = useSettings(layoutSettings);
  const [draft, setDraft] = useState<Layout>();
  const sent = useRef<{ revision: string; values: Layout } | undefined>(undefined);
  const stored = settings.status === "ready" ? settings.values : undefined;
  // A host move may finish after a newer local fold has already been saved.
  const latest = useRef(stored);
  latest.current = stored;
  useEffect(() => {
    if (!draft || settings.status !== "ready" || settings.saving) return;
    if (sent.current?.revision === settings.revision) return;
    if (sent.current?.values === draft || JSON.stringify(stored) === JSON.stringify(draft)) {
      sent.current = undefined;
      setDraft(undefined);
      return;
    }
    sent.current = { revision: settings.revision, values: draft };
    void settings.save(draft, settings.revision).then((saved) => {
      if (!saved) {
        sent.current = undefined;
        setDraft(undefined);
      }
    });
  }, [draft, settings, stored]);
  function update(change: (values: Layout) => Layout) {
    const current = latest.current;
    if (!current) throw new Error("表示設定を読み込めませんでした");
    setDraft((values) => change(values ?? current));
  }
  return { settings, values: draft ?? stored, update };
}

type SidebarState = ReturnType<typeof useSidebarState>;

export function useProjection(
  index: CategoryIndex,
  state: SidebarState,
  layout: Layout,
  expanded: ReadonlySet<string>,
  hosts: readonly PluginHostSummary[],
  details: ReturnType<typeof useHostDetails>,
  activeHost?: string,
) {
  const allProjects = useProjects({ groupBy: (p) => p.displayName });
  const labels = useWorkspaces({
    groupBy: (w) =>
      w.labels.map((name) => ({
        key: name.toLowerCase(),
        title: name,
      })),
  });
  const stored = layout.display ?? defaultPreferences;
  const hostFilter = stored.hosts.filter((id) => hosts.some((h) => h.serverId === id));
  const projects = allProjects.flatMap((group) => group.items);
  const projectFilter = stored.projects.filter((key) => projects.some((ref) => ref.key === key));
  const display = {
    ...stored,
    sort:
      !layout.display && Object.keys(layout.order).some((key) => key.startsWith("workspaces:"))
        ? ("manual" as const)
        : stored.sort,
    hosts: hostFilter,
    projects: projectFilter,
  };
  const visibleProjects = allProjects.map((group) => ({
    ...group,
    items: group.items.filter(
      (ref) =>
        (!display.hosts.length || display.hosts.includes(ref.hostId)) &&
        (!display.projects.length || display.projects.includes(ref.key)),
    ),
  }));
  const views = projectViews(visibleProjects, index, details.project);
  const groups = useWorkspaces(projectQuery(display, state.reviewed, views, state.marked));
  const pins = useWorkspaces(pinQuery(display));
  const byCategory = useWorkspaces({
    where: (w) => !w.pinnedAt,
    groupBy: (w) => workspaceCategory(w, index, state.moves) ?? "",
  });
  const states = useWorkspaces({
    groupBy: (w) => displayIndicator(w, state.reviewed, state.marked),
  });
  const statuses = new Map<string, PluginWorkspaceSnapshot["indicator"]>();
  for (const group of states) {
    for (const ref of group.items)
      statuses.set(ref.key, group.key as PluginWorkspaceSnapshot["indicator"]);
  }
  const collapsed = normalizeFolds(layout.collapsed, index, allProjects);
  const list = projectSidebar({
    index,
    projects: visibleProjects,
    views,
    byCategory,
    groups,
    pins,
    statuses,
    activeHost,
    selected: state.selected,
    display,
    order: layout.order,
    collapsed,
    expanded,
  });
  return {
    ...list,
    allProjects,
    display,
    labels,
    collapsed,
    statuses,
    workspaces: states.flatMap((group) => group.items),
  };
}

export function useNavigationShortcuts(
  state: SidebarState,
  targets: WorkspaceRef[],
  active: boolean,
) {
  const [hints, setHints] = useState(false);
  useEffect(() => watchHints(setHints), []);
  const scope = useActionScope("categories", { active });
  const step = (delta: number) => {
    if (!targets.length) return;
    const current = targets.findIndex((item) => item.key === state.selected);
    const start = current === -1 && delta < 0 ? 0 : current;
    state.open(targets[(start + delta + targets.length) % targets.length]);
  };
  useActionHandler("next", () => step(1), { scope });
  useActionHandler("previous", () => step(-1), { scope });
  return { scope, hints: active && hints };
}
