import type { Platform, PointerEvent, View } from "react-native";

// React Native Web does not forward HTML drag events as View props.
interface DragEvent {
  preventDefault(): void;
  relatedTarget: unknown;
  dataTransfer: {
    effectAllowed: string;
    dropEffect: string;
    setData(type: string, data: string): void;
  };
}

export function prepareDrag(
  platform: typeof Platform.OS,
  event: PointerEvent,
  start: () => void,
  end: () => void,
) {
  if (platform !== "web") return;
  const row = event.currentTarget as unknown as {
    draggable: boolean;
    ondragstart: (event: DragEvent) => void;
    ondragend: () => void;
  };
  const { button, pointerType } = event.nativeEvent;
  row.draggable = button === 0 && pointerType !== "touch";
  if (!row.draggable) return;
  row.ondragstart = (event) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-paseo-workspace", "move");
    start();
  };
  row.ondragend = end;
}

export function bindDropTarget(
  platform: typeof Platform.OS,
  node: View | null,
  enabled: boolean,
  highlight: (active: boolean) => void,
  drop: () => void,
) {
  if (platform !== "web" || !node) return;
  const header = node as unknown as {
    contains(target: unknown): boolean;
    ondragenter: ((event: DragEvent) => void) | null;
    ondragover: ((event: DragEvent) => void) | null;
    ondragleave: ((event: DragEvent) => void) | null;
    ondrop: ((event: DragEvent) => void) | null;
  };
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
