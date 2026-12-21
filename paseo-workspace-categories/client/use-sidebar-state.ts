import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  useAgents,
  usePaseo,
  useWorkspaces,
  type PluginSidebarViewProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import {
  agentAttention,
  applyWorkspaceAction,
  canReview,
  reviewAttention,
  selectedWorkspace,
  workspaceEvent,
  type Moves,
  type Opening,
  type Reviews,
  type WorkspaceAction,
} from "./model";
import { appFocused, subscribeFocus } from "./web";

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
  const lastFocus = useRef<string | undefined>(undefined);
  useEffect(() => {
    const entered = focused !== lastFocus.current;
    lastFocus.current = focused;
    setReviewed((previous) =>
      reviewAttention(previous, unread, agents, entered ? focused : undefined),
    );
  }, [focused, unread, agents]);

  function open(workspace: PluginWorkspaceSnapshot) {
    navigation.openWorkspace(workspace.ref);
    setOpening({ from: activeKey, target: workspace.ref.key });
    setReviewed((previous) => reviewAttention(previous, unread, agents, workspace.ref.key));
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
      await applyWorkspaceAction(paseo, reference, action);
    } catch (error) {
      if (action.kind === "move") previewMove(reference, moves.get(reference.key));
      throw error;
    } finally {
      pending.current.delete(reference.key);
    }
  }

  return { selected, open, reviewed, moves, perform };
}
