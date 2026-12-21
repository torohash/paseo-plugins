import {
  MouseSensor,
  type CollisionDetection,
  type DataRef,
  type DroppableContainer,
  type SensorProps,
} from "@dnd-kit/core";
import { AppState, Platform } from "react-native";
import { dropTarget, type DropTarget, type SortableSlot } from "./model";

interface BrowserWindow extends EventTarget {
  document: {
    visibilityState: string;
    hasFocus(): boolean;
    elementFromPoint(x: number, y: number): unknown;
  };
}

export function appFocused() {
  if (AppState.currentState !== "active") return false;
  if (Platform.OS !== "web") return true;
  const { document } = globalThis as unknown as BrowserWindow;
  return document.visibilityState === "visible" && document.hasFocus();
}

export function subscribeFocus(update: () => void) {
  const subscription = AppState.addEventListener("change", update);
  const window = globalThis as unknown as BrowserWindow;
  if (Platform.OS === "web") {
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
  }
  return () => {
    subscription.remove();
    if (Platform.OS === "web") {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
    }
  };
}

type Point = { x: number; y: number };

interface SlotNode {
  contains(element: unknown): boolean;
  getBoundingClientRect(): { top: number; bottom: number };
  offsetTop: number;
}

// A workspace update can move a section without resizing it. dnd-kit's cached
// rectangle then still covers the previous position. Hit-test the visible DOM.
function targetAt(
  containers: DroppableContainer[],
  active: DataRef,
  { x, y }: Point,
): DropTarget | undefined {
  const { document } = globalThis as unknown as BrowserWindow;
  const hit = document.elementFromPoint(x, y);
  if (!hit || !active.current) return;
  const source = active.current as SortableSlot;
  let section: { node: SlotNode; id: string | null; header: boolean } | undefined;
  let row: { node: SlotNode; slot: SortableSlot } | undefined;
  for (const { node, data } of containers) {
    const element = node.current as SlotNode | null;
    if (!data.current || !element?.contains(hit)) continue;
    if (!data.current.sortable) {
      section = {
        node: element,
        id: data.current.categoryId,
        header: data.current.header.current.contains(hit),
      };
      continue;
    }
    const slot = data.current as SortableSlot;
    // A project slot wraps its workspace slots. Match the dragged level
    // regardless of which droppable registered first.
    if ((slot.projectKey && source.projectKey) || (!slot.projectKey && !row)) {
      row = { node: element, slot };
    }
  }
  if (!section) return;
  if (!row) return dropTarget(source, section.id, section.header);
  // Use scroll content coordinates for the insertion line.
  const origin = section.node.getBoundingClientRect().top - section.node.offsetTop;
  const { top, bottom } = row.node.getBoundingClientRect();
  return dropTarget(source, section.id, section.header, {
    slot: row.slot,
    top: top - origin,
    bottom: bottom - origin,
    y: y - origin,
  });
}

export const rowCollision: CollisionDetection = ({
  active,
  droppableContainers,
  pointerCoordinates,
}) => {
  const target =
    pointerCoordinates && targetAt(droppableContainers, active.data, pointerCoordinates);
  // useSortable only translates the drag source while "over" is in its list.
  // Keep its original slot outside the list, with the actual drop target separate.
  return [{ id: target?.kind === "row" ? target.id : active.id, data: { target } }];
};

interface RowMouseOptions {
  activationConstraint: { distance: number };
  releaseTarget: { current: DropTarget | undefined };
}

// MouseSensor consumes the move that crosses the distance threshold to start
// the drag. In Electron that can be the only move before the button is released.
export class RowMouseSensor extends MouseSensor {
  constructor(props: SensorProps<RowMouseOptions>) {
    const { ownerDocument } = props.event.target as EventTarget & { ownerDocument: EventTarget };
    let position: Point;
    function track(event: Event) {
      const { clientX, clientY } = event as Event & { clientX: number; clientY: number };
      position = { x: clientX, y: clientY };
    }
    // MouseSensor ends the drag with the last committed "over". Electron can
    // deliver the final movement and release before React commits that update.
    function release(event: Event) {
      track(event);
      const slots = props.context.current.droppableContainers.getEnabled();
      props.options.releaseTarget.current = targetAt(slots, props.activeNode.data, position);
    }
    // Capture before MouseSensor's document listener and hand off as soon as it activates.
    ownerDocument.addEventListener("mousemove", track, true);
    const stopTracking = () => ownerDocument.removeEventListener("mousemove", track, true);
    super({
      ...props,
      onStart(origin) {
        stopTracking();
        ownerDocument.addEventListener("mouseup", release, { capture: true, once: true });
        props.onStart(origin);
        props.onMove(position);
      },
      onCancel() {
        ownerDocument.removeEventListener("mouseup", release, true);
        props.onCancel();
      },
      onAbort(id) {
        stopTracking();
        props.onAbort(id);
      },
    });
  }
}

export function hasCoarsePointer() {
  const scope = globalThis as unknown as { matchMedia(query: string): { matches: boolean } };
  return scope.matchMedia("(pointer: coarse)").matches;
}
