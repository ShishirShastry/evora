import { isInstance } from '../components/instances';
import { type Document, type FrameNode, type NodeId } from '../document/schema';
import { restoreLayout } from '../layout/restore';
import type { Point, Rect } from '../math/geometry';
import { swapInstances } from '../ops/components';
import { prototypeFrames } from '../ops/prototype';
import { getAncestorIds, getDescendantIds, getPageIdOf } from '../scene/tree';
import type { TextMeasurer } from '../text/layout';
import type { Size } from './stage';

/**
 * The pieces of playing a prototype that keep or reset state between
 * screens, place overlays beside what opened them, and make scrolling feel
 * like a device's: pure functions the player calls.
 */

/** A frame's place by the names of the frames down to it from its screen ("Body/List"), the screen itself being "". */
function namePath(doc: Document, rootId: NodeId, id: NodeId): string | null {
  if (id === rootId) return '';
  const ancestors = getAncestorIds(doc, id);
  const at = ancestors.indexOf(rootId);
  if (at < 0) return null;
  return [...ancestors.slice(0, at).reverse(), id].map((part) => doc.nodes[part]?.name ?? '').join('/');
}

/**
 * Preserve scroll position: how far each frame of the destination is
 * scrolled, taken from the frame of the same name path on the screen left
 * (the screens themselves count as the same).
 */
export function carryScroll(doc: Document, fromId: NodeId, scroll: Readonly<Record<NodeId, Point>>, toId: NodeId): Record<NodeId, Point> {
  const byPath = new Map<string, Point>();
  for (const [id, by] of Object.entries(scroll)) {
    const path = namePath(doc, fromId, id);
    if (path !== null && !byPath.has(path)) byPath.set(path, by);
  }
  const out: Record<NodeId, Point> = {};
  for (const id of [toId, ...getDescendantIds(doc, toId)]) {
    const path = namePath(doc, toId, id);
    const by = path === null ? undefined : byPath.get(path);
    if (by) out[id] = { ...by };
  }
  return out;
}

/**
 * Reset component state: the instances on a screen shown again as the
 * variants they were designed as, undoing "change to" since.
 */
export function resetComponentStates(design: Document, doc: Document, rootId: NodeId, measurer: TextMeasurer): Document {
  let next = doc;
  for (const id of [rootId, ...getDescendantIds(doc, rootId)]) {
    const now = next.nodes[id];
    const was = design.nodes[id];
    if (!isInstance(now) || !isInstance(was) || was.componentId === null || now.componentId === was.componentId) continue;
    next = swapInstances(next, [id], was.componentId);
  }
  return next === doc ? doc : restoreLayout(doc, next, measurer);
}

/**
 * Where an overlay placed MANUAL goes: at an offset from the top-left of the
 * layer that opened it (of the screen without one), kept on the screen. One
 * that would run off the bottom opens above the layer instead when it fits
 * there, as a dropdown near the bottom of a page does.
 */
export function placeManualOverlay(anchor: Rect | null, offset: Point, frame: Pick<FrameNode, 'width' | 'height'>, viewport: Size): Point {
  const base = anchor ?? { x: 0, y: 0, width: 0, height: 0 };
  let x = base.x + offset.x;
  let y = base.y + offset.y;
  if (anchor && y + frame.height > viewport.height) {
    const above = anchor.y - frame.height - Math.max(0, offset.y - anchor.height);
    if (above >= 0) y = above;
  }
  x = Math.max(0, Math.min(x, viewport.width - frame.width));
  y = Math.max(0, Math.min(y, viewport.height - frame.height));
  return { x, y };
}

/** How quickly a flick slows: its speed falls to about a third every this many milliseconds, as on iOS. */
const MOMENTUM_TIME = 325;

/** A step of flick scrolling: how far to scroll in `dt` milliseconds, and the speed after, or null once it has stopped. */
export function momentumStep(velocity: Point, dt: number): { delta: Point; velocity: Point | null } {
  const time = Math.max(0, dt);
  const decay = Math.exp(-time / MOMENTUM_TIME);
  // The distance is the integral of the falling speed over the step.
  const travel = MOMENTUM_TIME * (1 - decay);
  const next = { x: velocity.x * decay, y: velocity.y * decay };
  return { delta: { x: velocity.x * travel, y: velocity.y * travel }, velocity: Math.hypot(next.x, next.y) < 0.02 ? null : next };
}

/** A scroll bar to draw over the stage, where on the screen, and how clearly. */
export interface Scrollbar extends Rect {
  frameId?: NodeId;
  opacity: number;
}

const BAR = 4;
const SHOWN = 800;
const FADE = 300;

/**
 * The scroll bars of a frame of a box that is scrolled `by` of `max`, `since`
 * milliseconds after it last moved: thin bars along the right and bottom
 * edges, shown for a moment and fading out after, as on a phone.
 */
export function scrollbarFor(box: Rect, by: Point, max: Point, since: number): Scrollbar[] {
  const opacity = since <= SHOWN ? 1 : since >= SHOWN + FADE ? 0 : 1 - (since - SHOWN) / FADE;
  if (opacity <= 0) return [];
  const out: Scrollbar[] = [];
  if (max.y > 0) {
    const length = Math.max(24, (box.height * box.height) / (box.height + max.y));
    const y = box.y + ((box.height - length) * Math.min(max.y, Math.max(0, by.y))) / max.y;
    out.push({ x: box.x + box.width - BAR - 2, y, width: BAR, height: length, opacity });
  }
  if (max.x > 0) {
    const length = Math.max(24, (box.width * box.width) / (box.width + max.x));
    const x = box.x + ((box.width - length) * Math.min(max.x, Math.max(0, by.x))) / max.x;
    out.push({ x, y: box.y + box.height - BAR - 2, width: length, height: BAR, opacity });
  }
  return out;
}


/** The frame after (`step` 1) or before (-1) a screen on its page, in the order the page lists them, round to the other end. */
export function adjacentFrame(doc: Document, screenId: NodeId, step: 1 | -1): NodeId | null {
  const pageId = getPageIdOf(doc, screenId);
  if (pageId === null) return null;
  const frames = prototypeFrames(doc, pageId).map((frame) => frame.id);
  if (frames.length < 2) return null;
  const index = frames.indexOf(screenId);
  return frames[(index + step + frames.length) % frames.length] ?? null;
}
