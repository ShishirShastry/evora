import { applyToPoint, getWorldMatrix, invert, outlinePoints, type CornerRadii, type Document, type LayerPatch, type NodeId, type Point } from '../../core';
import { worldToScreen, type Viewport } from '../viewport';

/**
 * On-canvas corner radius handles, as in Figma: a dot inside each corner of a
 * selected rectangle or frame (drag to round every corner; with Alt, only
 * that one), and one on a polygon or star (all of its corners). The dot
 * keeps a little way in from the corner so it can be grabbed at radius 0.
 */

export interface RadiusHandlePoint {
  /** 0..3 for the corners of a box (TL, TR, BR, BL); 0 for a polygon or star. */
  corner: number;
  screen: Point;
}

const MIN_SIZE_PX = 48;
/** How far in from the corner the dot sits at radius 0, in canvas pixels. */
const INSET_PX = 12;
export const RADIUS_HANDLE_RADIUS_PX = 3.5;
const HIT_PX = 6;

const BOX_DIRS: readonly [number, number][] = [
  [1, 1],
  [-1, 1],
  [-1, -1],
  [1, -1],
];

function radiusOf(node: { cornerRadius?: number; cornerRadii?: CornerRadii | null }, corner: number): number {
  return node.cornerRadii ? (node.cornerRadii[corner] ?? 0) : (node.cornerRadius ?? 0);
}

/** The radius handles to show: only for one unlocked rectangle, frame, polygon or star that is big enough on screen. */
export function radiusHandles(doc: Document, selection: readonly NodeId[], viewport: Viewport): { id: NodeId; points: RadiusHandlePoint[] } | null {
  if (selection.length !== 1) return null;
  const node = doc.nodes[selection[0] as NodeId];
  // Frames are left out: their corners are where their contents are picked.
  if (!node || (node.type !== 'RECTANGLE' && node.type !== 'POLYGON' && node.type !== 'STAR') || node.locked) return null;
  if (Math.min(node.width, node.height) * viewport.zoom < MIN_SIZE_PX) return null;
  const matrix = getWorldMatrix(doc, node.id);
  const inset = INSET_PX / viewport.zoom;
  const toScreen = (p: Point): Point => worldToScreen(viewport, applyToPoint(matrix, p));
  if (node.type === 'POLYGON' || node.type === 'STAR') {
    const top = outlinePoints(node)?.[0];
    if (!top) return null;
    const c = { x: node.width / 2, y: node.height / 2 };
    const len = Math.hypot(c.x - top.x, c.y - top.y) || 1;
    const along = Math.min(len, (node.cornerRadius ?? 0) + inset);
    return { id: node.id, points: [{ corner: 0, screen: toScreen({ x: top.x + ((c.x - top.x) / len) * along, y: top.y + ((c.y - top.y) / len) * along }) }] };
  }
  const corners: Point[] = [
    { x: 0, y: 0 },
    { x: node.width, y: 0 },
    { x: node.width, y: node.height },
    { x: 0, y: node.height },
  ];
  const limit = Math.min(node.width, node.height) / 2;
  return {
    id: node.id,
    points: corners.map((corner, i) => {
      const [dx, dy] = BOX_DIRS[i] as [number, number];
      const d = Math.min(limit, Math.max(inset, Math.min(radiusOf(node, i), limit)));
      return { corner: i, screen: toScreen({ x: corner.x + dx * d, y: corner.y + dy * d }) };
    }),
  };
}

export function radiusHandleAt(doc: Document, selection: readonly NodeId[], viewport: Viewport, screen: Point): { id: NodeId; corner: number } | null {
  const shown = radiusHandles(doc, selection, viewport);
  if (!shown) return null;
  for (const point of shown.points) {
    if (Math.hypot(point.screen.x - screen.x, point.screen.y - screen.y) <= HIT_PX) return { id: shown.id, corner: point.corner };
  }
  return null;
}

/**
 * The radius a corner gets from a handle dragged to a page-space point: how
 * far in along the corner's diagonal the pointer is, in whole units. With
 * `single` (Alt) only that corner of a box changes.
 */
export function dragRadiusHandle(doc: Document, id: NodeId, corner: number, world: Point, single: boolean): LayerPatch | null {
  const node = doc.nodes[id];
  if (!node) return null;
  const local = applyToPoint(invert(getWorldMatrix(doc, id)), world);
  if (node.type === 'POLYGON' || node.type === 'STAR') {
    const top = outlinePoints(node)?.[0];
    if (!top) return null;
    const c = { x: node.width / 2, y: node.height / 2 };
    const len = Math.hypot(c.x - top.x, c.y - top.y) || 1;
    const along = ((local.x - top.x) * (c.x - top.x) + (local.y - top.y) * (c.y - top.y)) / len;
    return { cornerRadius: Math.max(0, Math.round(along)) } as LayerPatch;
  }
  if (node.type !== 'RECTANGLE' && node.type !== 'FRAME') return null;
  const [dx, dy] = BOX_DIRS[corner] as [number, number];
  const ox = dx > 0 ? 0 : node.width;
  const oy = dy > 0 ? 0 : node.height;
  const inward = ((local.x - ox) * dx + (local.y - oy) * dy) / 2;
  const radius = Math.max(0, Math.min(Math.min(node.width, node.height) / 2, Math.round(inward)));
  if (single) {
    const radii = [...(node.cornerRadii ?? [node.cornerRadius, node.cornerRadius, node.cornerRadius, node.cornerRadius])] as CornerRadii;
    radii[corner] = radius;
    return { cornerRadii: radii };
  }
  return { cornerRadius: radius, cornerRadii: null };
}
