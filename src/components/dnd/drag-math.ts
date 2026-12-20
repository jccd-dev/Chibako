export interface DragPoint {
  x: number;
  y: number;
}

export interface DragRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Edge auto-scroll velocity along one axis when a dragged pointer enters
 * the outer `edgePx` margin of a scrollable container.
 */
export function edgeScrollDelta(
  pointer: number,
  start: number,
  end: number,
  edgePx = 48,
  maxSpeed = 12,
): number {
  if (end - start <= edgePx * 2) return 0;
  const fromStart = pointer - start;
  if (fromStart >= 0 && fromStart < edgePx) {
    const ratio = (edgePx - fromStart) / edgePx;
    return -Math.ceil(ratio * ratio * maxSpeed);
  }
  const fromEnd = end - pointer;
  if (fromEnd >= 0 && fromEnd < edgePx) {
    const ratio = (edgePx - fromEnd) / edgePx;
    return Math.ceil(ratio * ratio * maxSpeed);
  }
  return 0;
}

/**
 * Computes a new ordered array when moving an item from `fromIndex` to a slot
 * `insertSlot` (0..length), returning null when the move is a no-op.
 */
export function reorderBySlot<T>(items: readonly T[], fromIndex: number, insertSlot: number): T[] | null {
  if (fromIndex < 0 || fromIndex >= items.length) return null;
  if (insertSlot < 0 || insertSlot > items.length) return null;
  const destination = insertSlot > fromIndex ? insertSlot - 1 : insertSlot;
  if (destination === fromIndex) return null;
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(destination, 0, moved);
  return next;
}

/**
 * Keeps a floating overlay inside the visible viewport with a small margin
 * while preserving the user's grab point as closely as possible.
 */
export function clampOverlayPoint(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8,
): DragPoint {
  const maxX = Math.max(margin, viewportWidth - width - margin);
  const maxY = Math.max(margin, viewportHeight - height - margin);
  return {
    x: Math.min(Math.max(x, margin), maxX),
    y: Math.min(Math.max(y, margin), maxY),
  };
}
