import type { Platform, View } from "react-native";

interface DragEvent {
  preventDefault(): void;
  relatedTarget: unknown;
  dataTransfer: {
    effectAllowed: string;
    dropEffect: string;
    setData(type: string, data: string): void;
  };
}

type DragNode = View & {
  draggable: boolean;
  addEventListener(type: string, listener: (event: DragEvent) => void): void;
  removeEventListener(type: string, listener: (event: DragEvent) => void): void;
  contains(target: unknown): boolean;
  ondragenter: ((event: DragEvent) => void) | null;
  ondragover: ((event: DragEvent) => void) | null;
  ondragleave: ((event: DragEvent) => void) | null;
  ondrop: ((event: DragEvent) => void) | null;
};

/**
 * Makes a row a native HTML5 drag source on web/Electron. `draggable` must be set
 * before the pointer goes down; setting it inside pointerdown is too late for
 * Chromium to begin a drag. Touch devices keep the long-press move dialog.
 */
export function bindDragSource(
  platform: typeof Platform.OS,
  node: View | null,
  start: () => void,
  end: () => void,
): () => void {
  if (platform !== "web" || !node) return () => {};
  const row = node as unknown as DragNode;
  const onDragStart = (event: DragEvent) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-paseo-workspace", "move");
    start();
  };
  row.draggable = true;
  row.addEventListener("dragstart", onDragStart);
  row.addEventListener("dragend", end);
  return () => {
    row.removeEventListener("dragstart", onDragStart);
    row.removeEventListener("dragend", end);
    row.draggable = false;
  };
}

export function bindDropTarget(
  platform: typeof Platform.OS,
  node: View | null,
  enabled: boolean,
  highlight: (active: boolean) => void,
  drop: () => void,
) {
  if (platform !== "web" || !node) return;
  const header = node as unknown as DragNode;
  header.ondragenter = header.ondragover = enabled
    ? (event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        highlight(true);
      }
    : null;
  header.ondragleave = enabled
    ? (event) => {
        if (!header.contains(event.relatedTarget)) highlight(false);
      }
    : null;
  header.ondrop = enabled
    ? (event) => {
        event.preventDefault();
        drop();
      }
    : null;
}
