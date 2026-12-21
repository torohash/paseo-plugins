import { MouseSensor, type SensorProps } from "@dnd-kit/core";

// MouseSensor consumes the move that crosses the distance threshold to start
// the drag. In Electron that can be the only move before the button is released.
export class RowMouseSensor extends MouseSensor {
  constructor(props: SensorProps<{ activationConstraint: { distance: number } }>) {
    const { ownerDocument } = props.event.target as EventTarget & { ownerDocument: EventTarget };
    let position: { x: number; y: number };
    function track(event: Event) {
      const { clientX, clientY } = event as Event & { clientX: number; clientY: number };
      position = { x: clientX, y: clientY };
    }
    // Capture before MouseSensor's document listener and hand off as soon as it activates.
    ownerDocument.addEventListener("mousemove", track, true);
    const stopTracking = () => ownerDocument.removeEventListener("mousemove", track, true);
    super({
      ...props,
      onStart(origin) {
        stopTracking();
        props.onStart(origin);
        props.onMove(position);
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
