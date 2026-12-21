import type { Platform, View } from "react-native";

interface PointerLike {
  pointerType?: string;
  button?: number;
  clientX: number;
  clientY: number;
  preventDefault?(): void;
  stopPropagation?(): void;
}

interface DomNode {
  parentElement?: DomNode | null;
  __paseoDropTarget?: {
    highlight(active: boolean): void;
    drop(): void;
  } | null;
  addEventListener(type: string, listener: (event: PointerLike) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: PointerLike) => void, capture?: boolean): void;
}

interface DomWindow {
  addEventListener(type: string, listener: (event: PointerLike) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: PointerLike) => void, capture?: boolean): void;
}

interface DomDocument {
  elementFromPoint?(x: number, y: number): DomNode | null;
}

function dom(): { window: DomWindow; document: DomDocument } | null {
  const scope = globalThis as unknown as { window?: DomWindow; document?: DomDocument };
  return scope.window && scope.document ? { window: scope.window, document: scope.document } : null;
}

function findDropTarget(x: number, y: number): { node: DomNode; target: NonNullable<DomNode["__paseoDropTarget"]> } | null {
  const env = dom();
  let node = env?.document.elementFromPoint?.(x, y) ?? null;
  while (node) {
    const target = node.__paseoDropTarget;
    if (target) return { node, target };
    node = node.parentElement ?? null;
  }
  return null;
}

/**
 * Pointer-event drag on web/Electron. HTML5 drag is unreliable inside the app's
 * React Native Web Pressable rows, so the row tracks pointer movement directly and
 * hit-tests registered drop-target headers. Touch devices keep long-press.
 */
export function bindDragSource(
  platform: typeof Platform.OS,
  node: View | null,
  start: () => void,
  end: () => void,
): () => void {
  if (platform !== "web" || !node) return () => {};
  const row = node as unknown as DomNode;
  const onPointerDown = (down: PointerLike) => {
    const env = dom();
    if (!env) return;
    if (down.pointerType === "touch" || (down.button !== undefined && down.button !== 0)) return;
    const startX = down.clientX;
    const startY = down.clientY;
    let dragging = false;
    let active: { node: DomNode; target: NonNullable<DomNode["__paseoDropTarget"]> } | null = null;

    const clear = () => {
      if (active) active.target.highlight(false);
      active = null;
    };
    const cleanup = () => {
      env.window.removeEventListener("pointermove", onMove, true);
      env.window.removeEventListener("pointerup", onUp, true);
      env.window.removeEventListener("pointercancel", onCancel, true);
    };
    const onMove = (move: PointerLike) => {
      if (!dragging) {
        if (Math.hypot(move.clientX - startX, move.clientY - startY) < 6) return;
        dragging = true;
        start();
      }
      move.preventDefault?.();
      const hit = findDropTarget(move.clientX, move.clientY);
      if (hit?.node !== active?.node) {
        clear();
        active = hit;
        if (active) active.target.highlight(true);
      }
    };
    const onUp = (up: PointerLike) => {
      cleanup();
      if (!dragging) return;
      up.preventDefault?.();
      up.stopPropagation?.();
      const hit = findDropTarget(up.clientX, up.clientY);
      clear();
      if (hit) hit.target.drop();
      end();
      const suppressClick = (click: PointerLike) => {
        click.preventDefault?.();
        click.stopPropagation?.();
        env.window.removeEventListener("click", suppressClick, true);
      };
      env.window.addEventListener("click", suppressClick, true);
      // Moving the row can remove it before the browser dispatches a click.
      // Limit suppression to this release so the next user action still works.
      setTimeout(() => env.window.removeEventListener("click", suppressClick, true), 0);
    };
    const onCancel = () => {
      cleanup();
      clear();
      if (dragging) end();
    };
    env.window.addEventListener("pointermove", onMove, true);
    env.window.addEventListener("pointerup", onUp, true);
    env.window.addEventListener("pointercancel", onCancel, true);
  };
  row.addEventListener("pointerdown", onPointerDown);
  return () => row.removeEventListener("pointerdown", onPointerDown);
}

export function bindDropTarget(
  platform: typeof Platform.OS,
  node: View | null,
  enabled: boolean,
  highlight: (active: boolean) => void,
  drop: () => void,
) {
  if (platform !== "web" || !node) return;
  const header = node as unknown as DomNode;
  header.__paseoDropTarget = enabled ? { highlight, drop } : null;
}
