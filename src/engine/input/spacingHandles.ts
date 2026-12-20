import {
  applyToPoint,
  flowChildren,
  getWorldMatrix,
  invert,
  isAutoLayout,
  patchNodes,
  type Document,
  type FrameNode,
  type LayerPatch,
  type NodeId,
  type Point,
  type Rect,
} from '../../core';
import { worldToScreen, type Viewport } from '../viewport';

/**
 * On-canvas padding and gap handles of an Auto Layout frame, as in Figma:
 * with the frame selected, hovering over it shows a short bar in the middle
 * of each padding area and each gap between its children. Hovering over an
 * area shades it and shows its value; dragging its bar changes it (Shift:
 * every side of the padding at once; Alt: that side and the opposite one);
 * double-clicking the bar types a value in.
 */

export type PaddingSide = 'top' | 'right' | 'bottom' | 'left';
export type SpacingZoneKind = { kind: 'padding'; side: PaddingSide } | { kind: 'gap'; index: number };

export interface SpacingZone {
  key: string;
  zone: SpacingZoneKind;
  /** The area, in the frame's own space. */
  rect: Rect;
  /** The middle of the bar, in the frame's own space. */
  handle: Point;
  /** Whether the bar lies across x (a horizontal bar, for the top and bottom padding and a column's gaps). */
  horizontal: boolean;
  value: number;
}

export interface SpacingTarget {
  id: NodeId;
  zones: SpacingZone[];
}

/** The frame is too small on screen for the handles below this size, in canvas pixels. */
const MIN_SIZE_PX = 32;
/** Length and hit thickness of a bar, in canvas pixels. */
export const SPACING_BAR_PX = 12;
const HIT_ALONG_PX = 9;
const HIT_ACROSS_PX = 5;
/** Where a bar sits when its padding is too thin to hold it: this far in from the edge, in canvas pixels. */
const MIN_INSET_PX = 8;

export const PADDING_KEYS: Record<PaddingSide, 'paddingTop' | 'paddingRight' | 'paddingBottom' | 'paddingLeft'> = {
  top: 'paddingTop',
  right: 'paddingRight',
  bottom: 'paddingBottom',
  left: 'paddingLeft',
};
const OPPOSITE: Record<PaddingSide, PaddingSide> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

function spacingFrame(doc: Document, selection: readonly NodeId[]): FrameNode | null {
  if (selection.length !== 1) return null;
  const node = doc.nodes[selection[0] as NodeId];
  if (!isAutoLayout(node) || node.locked || node.rotation !== 0) return null;
  return node;
}

/** The padding areas and gaps of a frame, in its own space. The gap areas are left out where the gap is worked out by the layout (space between) or the layout wraps. */
export function spacingZones(doc: Document, frame: FrameNode, zoom = 1): SpacingZone[] {
  const W = frame.width;
  const H = frame.height;
  const { paddingTop: pt, paddingRight: pr, paddingBottom: pb, paddingLeft: pl } = frame;
  const inset = (padding: number): number => Math.max(padding / 2, MIN_INSET_PX / zoom);
  const zones: SpacingZone[] = [
    { key: 'top', zone: { kind: 'padding', side: 'top' }, rect: { x: 0, y: 0, width: W, height: pt }, handle: { x: W / 2, y: inset(pt) }, horizontal: true, value: pt },
    { key: 'right', zone: { kind: 'padding', side: 'right' }, rect: { x: W - pr, y: 0, width: pr, height: H }, handle: { x: W - inset(pr), y: H / 2 }, horizontal: false, value: pr },
    { key: 'bottom', zone: { kind: 'padding', side: 'bottom' }, rect: { x: 0, y: H - pb, width: W, height: pb }, handle: { x: W / 2, y: H - inset(pb) }, horizontal: true, value: pb },
    { key: 'left', zone: { kind: 'padding', side: 'left' }, rect: { x: 0, y: 0, width: pl, height: H }, handle: { x: inset(pl), y: H / 2 }, horizontal: false, value: pl },
  ];
  if (frame.layoutWrap === 'WRAP' || frame.primaryAxisAlignItems === 'SPACE_BETWEEN' || frame.layoutMode === 'GRID' as string) return zones;
  const row = frame.layoutMode === 'HORIZONTAL';
  const flow = flowChildren(doc, frame)
    .filter((child) => child.rotation === 0)
    .sort((a, b) => (row ? a.x - b.x : a.y - b.y));
  for (let i = 0; i + 1 < flow.length; i++) {
    const a = flow[i]!;
    const b = flow[i + 1]!;
    const value = frame.itemSpacing;
    if (row) {
      const x0 = a.x + a.width;
      const x1 = Math.max(x0, b.x);
      const rect = { x: x0, y: pt, width: x1 - x0, height: Math.max(0, H - pt - pb) };
      zones.push({ key: `gap${i}`, zone: { kind: 'gap', index: i }, rect, handle: { x: (x0 + x1) / 2, y: rect.y + rect.height / 2 }, horizontal: false, value });
    } else {
      const y0 = a.y + a.height;
      const y1 = Math.max(y0, b.y);
      const rect = { x: pl, y: y0, width: Math.max(0, W - pl - pr), height: y1 - y0 };
      zones.push({ key: `gap${i}`, zone: { kind: 'gap', index: i }, rect, handle: { x: rect.x + rect.width / 2, y: (y0 + y1) / 2 }, horizontal: true, value });
    }
  }
  return zones;
}

/** The handles to show for the selection: those of one selected, unlocked, unrotated Auto Layout frame that is big enough on screen. */
export function spacingTarget(doc: Document, selection: readonly NodeId[], viewport: Viewport): SpacingTarget | null {
  const frame = spacingFrame(doc, selection);
  if (!frame || Math.min(frame.width, frame.height) * viewport.zoom < MIN_SIZE_PX) return null;
  return { id: frame.id, zones: spacingZones(doc, frame, viewport.zoom) };
}

/** A point of the canvas in the frame's own space. */
function toLocal(doc: Document, id: NodeId, viewport: Viewport, screen: Point): Point {
  const world = { x: viewport.x + screen.x / viewport.zoom, y: viewport.y + screen.y / viewport.zoom };
  return applyToPoint(invert(getWorldMatrix(doc, id)), world);
}

/** A point of the frame's own space on the canvas. */
export function spacingToScreen(doc: Document, id: NodeId, viewport: Viewport, local: Point): Point {
  return worldToScreen(viewport, applyToPoint(getWorldMatrix(doc, id), local));
}

/** Whether the pointer is over the selected Auto Layout frame, so that its handles show. */
export function overSpacingFrame(doc: Document, selection: readonly NodeId[], viewport: Viewport, screen: Point): NodeId | null {
  const target = spacingTarget(doc, selection, viewport);
  if (!target) return null;
  const frame = doc.nodes[target.id] as FrameNode;
  const p = toLocal(doc, target.id, viewport, screen);
  return p.x >= 0 && p.y >= 0 && p.x <= frame.width && p.y <= frame.height ? target.id : null;
}

/** The bar under the pointer, if any. */
export function spacingHandleAt(doc: Document, selection: readonly NodeId[], viewport: Viewport, screen: Point): { id: NodeId; zone: SpacingZone } | null {
  const target = spacingTarget(doc, selection, viewport);
  if (!target) return null;
  const p = toLocal(doc, target.id, viewport, screen);
  const along = HIT_ALONG_PX / viewport.zoom;
  const across = HIT_ACROSS_PX / viewport.zoom;
  // Gaps first: they are drawn over the padding where the two meet.
  const ordered = [...target.zones].sort((a, b) => (a.zone.kind === b.zone.kind ? 0 : a.zone.kind === 'gap' ? -1 : 1));
  for (const zone of ordered) {
    const dx = Math.abs(p.x - zone.handle.x);
    const dy = Math.abs(p.y - zone.handle.y);
    const thick = Math.max(across, (zone.horizontal ? zone.rect.height : zone.rect.width) / 2);
    if (zone.horizontal ? dx <= along && dy <= thick : dy <= along && dx <= thick) return { id: target.id, zone };
  }
  return null;
}

/** The area (padding or gap) the pointer is over, for shading it. */
export function spacingZoneAt(doc: Document, selection: readonly NodeId[], viewport: Viewport, screen: Point): { id: NodeId; zone: SpacingZone } | null {
  const target = spacingTarget(doc, selection, viewport);
  if (!target) return null;
  const p = toLocal(doc, target.id, viewport, screen);
  const ordered = [...target.zones].sort((a, b) => (a.zone.kind === b.zone.kind ? 0 : a.zone.kind === 'gap' ? -1 : 1));
  for (const zone of ordered) {
    const r = zone.rect;
    if (r.width > 0 && r.height > 0 && p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height) return { id: target.id, zone };
  }
  return spacingHandleAt(doc, selection, viewport, screen);
}

export interface SpacingModifiers {
  /** Shift: every side of the padding. */
  all?: boolean;
  /** Alt: the side and the one opposite it. */
  opposite?: boolean;
}

/** The patch that sets a padding or the gap to a value (padding never below 0), with the sides that the modifiers bring along. */
export function spacingPatch(frame: FrameNode, zone: SpacingZoneKind, value: number, mods: SpacingModifiers = {}): LayerPatch {
  if (zone.kind === 'gap') return { itemSpacing: Math.round(value) };
  const v = Math.max(0, Math.round(value));
  if (mods.all) return { paddingTop: v, paddingRight: v, paddingBottom: v, paddingLeft: v };
  const patch: LayerPatch = { [PADDING_KEYS[zone.side]]: v };
  if (mods.opposite) Object.assign(patch, { [PADDING_KEYS[OPPOSITE[zone.side]]]: v });
  void frame;
  return patch;
}

/** Sets a padding or the gap of a frame to a value: what typing one in does. */
export function setSpacing(doc: Document, id: NodeId, zone: SpacingZoneKind, value: number, mods: SpacingModifiers = {}): Document {
  const frame = doc.nodes[id];
  if (!isAutoLayout(frame)) return doc;
  return patchNodes(doc, { [id]: spacingPatch(frame, zone, value, mods) });
}

/**
 * The value a dragged bar gives its padding or gap: the value it had when the
 * drag began, plus how far the pointer has moved into the frame (padding) or
 * along the layout (gap), in whole units. A dragged gap stops at 0.
 */
export function dragSpacing(base: Document, id: NodeId, zone: SpacingZoneKind, startWorld: Point, world: Point, mods: SpacingModifiers): LayerPatch | null {
  const frame = base.nodes[id];
  if (!isAutoLayout(frame)) return null;
  const inverse = invert(getWorldMatrix(base, id));
  const a = applyToPoint(inverse, startWorld);
  const b = applyToPoint(inverse, world);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (zone.kind === 'gap') {
    const along = frame.layoutMode === 'HORIZONTAL' ? dx : dy;
    return spacingPatch(frame, zone, Math.max(0, frame.itemSpacing + along), mods);
  }
  const inward = zone.side === 'top' ? dy : zone.side === 'bottom' ? -dy : zone.side === 'left' ? dx : -dx;
  return spacingPatch(frame, zone, frame[PADDING_KEYS[zone.side]] + inward, mods);
}

/** What the value label of an area says. */
export function spacingLabel(zone: SpacingZone): string {
  return String(Math.round(zone.value * 100) / 100);
}

/** What the overlay draws: the handles of a frame, which area is shaded, and whether its bar is being dragged. */
export interface SpacingOverlay {
  id: NodeId;
  /** The key of the area the pointer is over, or null. */
  hot: string | null;
  active: boolean;
}

/** A request to type in a padding or gap, at a point of the canvas. */
export interface SpacingEditRequest {
  id: NodeId;
  zone: SpacingZoneKind;
  value: number;
  screen: Point;
}
