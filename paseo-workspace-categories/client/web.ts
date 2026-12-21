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

export interface DropTargetHit {
  node: DomNode;
  highlight(active: boolean): void;
  drop(): void;
}

export function hitTestDropTarget(x: number, y: number): DropTargetHit | null {
  const hit = findDropTarget(x, y);
  return hit ? { node: hit.node, highlight: hit.target.highlight, drop: hit.target.drop } : null;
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

export function hasCoarsePointer() {
  const scope = globalThis as unknown as { matchMedia(query: string): { matches: boolean } };
  return scope.matchMedia("(pointer: coarse)").matches;
}
