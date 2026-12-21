import {
  MouseSensor,
  type CollisionDetection,
  type DataRef,
  type DroppableContainer,
  type SensorProps,
} from "@dnd-kit/core";
import { useRef, type RefObject, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AppState, Platform, type GestureResponderEvent, type PointerEvent } from "react-native";
import { dropTarget, type DropTarget, type SortableSlot } from "./model";

interface BrowserWindow extends EventTarget {
  navigator: { userAgent: string };
  document: EventTarget & {
    visibilityState: string;
    body: Parameters<typeof createPortal>[1];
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
    window.document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
  }
  return () => {
    subscription.remove();
    if (Platform.OS === "web") {
      window.document.removeEventListener("visibilitychange", update);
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
  if (source.scope === "pins") {
    if (!row || row.slot.scope !== "pins") return;
    const { index, items } = row.slot.sortable;
    return { kind: "row", id: items[index], index };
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

// Mouse focus remains on a clicked row after the pointer leaves. Keep the
// actions open for keyboard focus, including Tab from the row onto its menu.
export function rowFocus(set: (focused: boolean) => void, selection = false) {
  if (Platform.OS !== "web") return {};
  return {
    onFocus(event: { target: unknown }) {
      set(
        selection ||
          (event.target as { matches(selector: string): boolean }).matches(":focus-visible"),
      );
    },
    onBlur(event: { currentTarget: unknown; relatedTarget?: unknown }) {
      if (!event.relatedTarget || !(event.currentTarget as SlotNode).contains(event.relatedTarget))
        set(false);
    },
  };
}

export function hasCoarsePointer() {
  const scope = globalThis as unknown as { matchMedia(query: string): { matches: boolean } };
  return Platform.OS !== "web" || scope.matchMedia("(pointer: coarse)").matches;
}

export function navigationModifier() {
  const browser = globalThis as unknown as BrowserWindow;
  return Platform.OS === "web" && !browser.navigator.userAgent.includes("Electron/")
    ? "Alt"
    : "Mod";
}

export function watchHints(show: (visible: boolean) => void) {
  if (Platform.OS !== "web") return;
  const browser = globalThis as unknown as BrowserWindow;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reset = () => {
    clearTimeout(timer);
    show(false);
  };
  function modifier(event: Event) {
    const { key, repeat } = event as Event & { key: string; repeat: boolean };
    const keyName =
      navigationModifier() === "Alt"
        ? "Alt"
        : browser.navigator.userAgent.includes("Macintosh")
          ? "Meta"
          : "Control";
    if (key !== keyName || repeat) return;
    reset();
    if (event.type === "keydown") timer = setTimeout(() => show(true), 150);
  }
  browser.addEventListener("keydown", modifier, true);
  browser.addEventListener("keyup", modifier, true);
  browser.addEventListener("blur", reset);
  return () => {
    clearTimeout(timer);
    browser.removeEventListener("keydown", modifier, true);
    browser.removeEventListener("keyup", modifier, true);
    browser.removeEventListener("blur", reset);
  };
}

export function watchCardDismiss(dismiss: () => void) {
  if (Platform.OS !== "web") return;
  const browser = globalThis as unknown as BrowserWindow;
  browser.addEventListener("scroll", dismiss, true);
  browser.addEventListener("blur", dismiss);
  return () => {
    browser.removeEventListener("scroll", dismiss, true);
    browser.removeEventListener("blur", dismiss);
  };
}

export function hoverCard(content: ReactNode) {
  if (Platform.OS !== "web") return null;
  return createPortal(content, (globalThis as unknown as BrowserWindow).document.body);
}

export type MenuAnchor = { x: number; y: number };

export function contextMenu(open: (anchor: MenuAnchor) => void) {
  if (Platform.OS !== "web") return {};
  return {
    onContextMenu(event: Event & { clientX: number; clientY: number }) {
      event.preventDefault();
      event.stopPropagation();
      if (!hasCoarsePointer()) open({ x: event.clientX, y: event.clientY });
    },
  };
}

// dnd-kit consumes the click following a drop, including another genuine click
// within 50ms. A primary mouse press belongs to its own down/up pair. Keep
// Pressable in charge of keyboard, assistive, touch and native activation.
export function useRowPress(
  dragged: RefObject<boolean>,
  activate: (event: GestureResponderEvent | PointerEvent) => void,
) {
  const mouse = useRef(false);
  const handled = useRef(false);
  return {
    onPointerDown(event: PointerEvent) {
      dragged.current = false;
      handled.current = false;
      mouse.current = event.nativeEvent.pointerType === "mouse" && event.nativeEvent.button === 0;
    },
    onPointerCancel() {
      mouse.current = false;
    },
    onPointerLeave() {
      mouse.current = false;
    },
    onPointerUp(event: PointerEvent) {
      if (!mouse.current || event.nativeEvent.button !== 0) return;
      mouse.current = false;
      handled.current = true;
      if (!dragged.current) activate(event);
    },
    onPress(event: GestureResponderEvent) {
      const { detail } = event.nativeEvent as { detail?: number };
      if (Platform.OS !== "web" || !detail || (!handled.current && !dragged.current))
        activate(event);
    },
  };
}
