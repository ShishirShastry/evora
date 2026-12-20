import type { NodeId, Point } from '../../core';

/**
 * A rotation origin the designer has placed for the current selection
 * (Ctrl+Alt-drag, then drag the crosshair). Rotating with the corner handles
 * turns the selection about it instead of about its centre. It belongs to the
 * selection it was set for and is forgotten when the selection changes.
 */
let origin: { key: string; point: Point } | null = null;

const keyOf = (selection: readonly NodeId[]): string => [...selection].sort().join(',');

export function rotationOriginFor(selection: readonly NodeId[]): Point | null {
  return origin && selection.length > 0 && origin.key === keyOf(selection) ? origin.point : null;
}

export function setRotationOrigin(selection: readonly NodeId[], point: Point | null): void {
  origin = point && selection.length > 0 ? { key: keyOf(selection), point: { ...point } } : null;
}

/** Whether a press (page space, `tolerance` in page units) should grab the rotation origin: Ctrl+Alt anywhere, or on the placed origin. */
export function grabsRotationOrigin(selection: readonly NodeId[], world: Point, tolerance: number, modifiers: { ctrlKey: boolean; altKey: boolean }): boolean {
  if (selection.length === 0) return false;
  if (modifiers.ctrlKey && modifiers.altKey) return true;
  const placed = rotationOriginFor(selection);
  return !!placed && Math.hypot(placed.x - world.x, placed.y - world.y) <= tolerance;
}
