import {
  MouseSensor,
  type CollisionDetection,
  type DroppableContainer,
  type SensorProps,
  type UniqueIdentifier,
} from "@dnd-kit/core";

type Point = { x: number; y: number };

// A workspace update can move a header without resizing it. dnd-kit's cached
// rectangle then still covers the previous position. Hit-test the visible DOM.
function headerAt(containers: DroppableContainer[], { x, y }: Point) {
  const { document } = globalThis as unknown as {
    document: { elementFromPoint(x: number, y: number): unknown };
  };
  const hit = document.elementFromPoint(x, y);
  return containers.find(({ node }) => {
    const header = node.current as { contains(element: unknown): boolean } | null;
    return header?.contains(hit);
  });
}

export const headerCollision: CollisionDetection = ({ droppableContainers, pointerCoordinates }) => {
  const header = pointerCoordinates && headerAt(droppableContainers, pointerCoordinates);
  return header ? [{ id: header.id }] : [];
};

interface RowMouseOptions {
  activationConstraint: { distance: number };
  releaseTarget: { current: UniqueIdentifier | undefined };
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
      const headers = props.context.current.droppableContainers.getEnabled();
      props.options.releaseTarget.current = headerAt(headers, position)?.id;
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
