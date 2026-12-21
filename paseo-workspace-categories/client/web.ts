import {
  MouseSensor,
  type CollisionDetection,
  type DataRef,
  type DroppableContainer,
  type SensorProps,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { AppState, Platform } from "react-native";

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

export type DropTarget =
  { kind: "category"; id: string | null } | { kind: "row"; id: UniqueIdentifier; index: number };

// A workspace update can move a header without resizing it. dnd-kit's cached
// rectangle then still covers the previous position. Hit-test the visible DOM.
function targetAt(
  containers: DroppableContainer[],
  active: DataRef,
  { x, y }: Point,
): DropTarget | undefined {
  const { document } = globalThis as unknown as BrowserWindow;
  const hit = document.elementFromPoint(x, y);
  const source = active.current?.sortable;
  for (const { node, data, id } of containers) {
    const slot = node.current as {
      contains(element: unknown): boolean;
      getBoundingClientRect(): { bottom: number };
    } | null;
    const sortable = data.current?.sortable;
    if (sortable && sortable.containerId !== source?.containerId) continue;
    if (!slot?.contains(hit)) continue;
    if (!sortable) return { kind: "category", id: data.current?.categoryId };
    // A slot includes its trailing gap. Moving upwards into that gap inserts
    // after this neighbour, whereas dropping on the neighbour inserts before it.
    if (
      sortable.index < source.index &&
      y >= slot.getBoundingClientRect().bottom - data.current?.gap
    ) {
      const index = sortable.index + 1;
      return { kind: "row", id: sortable.items[index], index };
    }
    return { kind: "row", id, index: sortable.index };
  }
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
