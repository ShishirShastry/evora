import { childIdsNear, getWorldBounds, isGridLayout, isLayer, pageKindById, quickAddSides, type AddSide, type Document, type NodeId, type Point } from '../../core';
import { screenToWorld, worldToScreen, type Viewport } from '../viewport';

/**
 * The small "+" buttons beside the sides of a selected frame or component:
 * each adds a copy (or a variant) on that side (`quickAdd` in the core). They
 * show while the pointer is on or near the layer, further out than its resize
 * and rotate handles, its name and its size. A side with another layer right
 * there has none, since the button would be over that layer.
 */

export const QUICK_ADD_RADIUS_PX = 9;
const HIT_PX = 12;
const OFFSET_PX: Record<AddSide, number> = { top: 38, right: 24, bottom: 42, left: 24 };
/** How near the pointer has to come. */
const NEAR_PX = 64;
/** A layer smaller than this on screen has no buttons: they would be in the way of its handles. */
const SMALLEST_PX = 64;

export interface QuickAddButton {
  side: AddSide;
  /** Its middle, in canvas pixels. */
  screen: Point;
}

/** What the overlay shows: the layer the buttons are for, and the one the pointer is on. */
export interface QuickAddOverlay {
  id: NodeId;
  hot: AddSide | null;
}

export function quickAddButtons(doc: Document, selection: readonly NodeId[], viewport: Viewport): QuickAddButton[] {
  const id = selection[0];
  const node = id === undefined ? undefined : doc.nodes[id];
  const sides = quickAddSides(doc, selection);
  if (id === undefined || !isLayer(node) || sides.length === 0) return [];
  const bounds = getWorldBounds(doc, id);
  const a = worldToScreen(viewport, bounds);
  const b = worldToScreen(viewport, { x: bounds.x + bounds.width, y: bounds.y + bounds.height });
  if (b.x - a.x < SMALLEST_PX || b.y - a.y < SMALLEST_PX) return [];
  const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const out: QuickAddButton[] = [];
  for (const side of sides) {
    // A grid's tracks have their sizes above it and to its left.
    if (isGridLayout(node) && (side === 'top' || side === 'left')) continue;
    const off = OFFSET_PX[side];
    const screen = side === 'top' ? { x: middle.x, y: a.y - off } : side === 'bottom' ? { x: middle.x, y: b.y + off } : side === 'left' ? { x: a.x - off, y: middle.y } : { x: b.x + off, y: middle.y };
    if (!covered(doc, id, node.parentId, viewport, screen)) out.push({ side, screen });
  }
  return out;
}

/** Whether another layer beside it lies under a button. */
function covered(doc: Document, id: NodeId, parentId: NodeId, viewport: Viewport, screen: Point): boolean {
  const from = screenToWorld(viewport, { x: screen.x - QUICK_ADD_RADIUS_PX, y: screen.y - QUICK_ADD_RADIUS_PX });
  const size = (QUICK_ADD_RADIUS_PX * 2) / viewport.zoom;
  return childIdsNear(doc, parentId, { ...from, width: size, height: size }).some((other) => {
    const node = doc.nodes[other];
    if (other === id || !isLayer(node) || !node.visible) return false;
    const box = getWorldBounds(doc, other);
    return box.x < from.x + size && box.x + box.width > from.x && box.y < from.y + size && box.y + box.height > from.y;
  });
}

/** What of the buttons to show for a pointer at a point of the canvas: null while it is not near the layer. */
export function quickAddAt(doc: Document, pageId: NodeId, selection: readonly NodeId[], viewport: Viewport, point: Point): QuickAddOverlay | null {
  const id = selection.length === 1 ? (selection[0] as NodeId) : undefined;
  if (id === undefined || !isLayer(doc.nodes[id]) || pageKindById(doc, pageId) !== 'DESIGN') return null;
  const bounds = getWorldBounds(doc, id);
  const a = worldToScreen(viewport, bounds);
  const b = worldToScreen(viewport, { x: bounds.x + bounds.width, y: bounds.y + bounds.height });
  if (point.x < a.x - NEAR_PX || point.y < a.y - NEAR_PX || point.x > b.x + NEAR_PX || point.y > b.y + NEAR_PX) return null;
  const buttons = quickAddButtons(doc, selection, viewport);
  if (buttons.length === 0) return null;
  return { id, hot: buttons.find(({ screen }) => Math.hypot(point.x - screen.x, point.y - screen.y) <= HIT_PX)?.side ?? null };
}
