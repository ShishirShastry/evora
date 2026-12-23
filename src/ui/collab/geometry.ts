import { getAncestorIds, getPageIdOf, getWorldBounds, getWorldCorners, hitTestDeepest, isLayer, type Document, type NodeId, type Point, type Rect } from '../../core';
import { COMMENT_AREA_MAX, type Presence, type Thread } from '../../collab/protocol';
import type { DraftPin } from './session';
import { clampZoom, screenToWorld, worldToScreen, type Size, type Viewport } from '../../engine/viewport';

/**
 * Where what others are doing appears on this canvas: their cursors and
 * selections, comment pins, and the view to show when following someone.
 * Presence is in page coordinates; the canvas turns them into screen
 * pixels with this person's own viewport.
 */

/** Where someone's pointer is on this canvas, in pixels from its top-left; null when it is not on the page shown here. */
export function cursorOnScreen(presence: Presence | null, pageId: NodeId, viewport: Viewport): Point | null {
  if (!presence || presence.pageId !== pageId || !presence.cursor) return null;
  return worldToScreen(viewport, presence.cursor);
}

/**
 * The outlines of someone's selection on this canvas: for each selected layer
 * on the page shown, its box's four corners in screen pixels (turned with the
 * layer when it is rotated). Layers that no longer exist are left out.
 */
export function selectionOutlines(doc: Document, presence: Presence | null, pageId: NodeId, viewport: Viewport): Point[][] {
  if (!presence || presence.pageId !== pageId) return [];
  const out: Point[][] = [];
  for (const id of presence.selection) {
    if (!isLayer(doc.nodes[id]) || getPageIdOf(doc, id) !== pageId) continue;
    out.push(getWorldCorners(doc, id).map((corner) => worldToScreen(viewport, corner)));
  }
  return out;
}

/**
 * Where a comment's pin is on its page: relative to its layer's top-left
 * when it is attached to a layer that still exists there (so it follows the
 * layer), otherwise where it was put.
 */
export function threadAnchor(doc: Document, thread: Pick<Thread, 'pageId' | 'x' | 'y' | 'nodeId'>): Point {
  const { nodeId } = thread;
  if (nodeId && isLayer(doc.nodes[nodeId]) && getPageIdOf(doc, nodeId) === thread.pageId) {
    const bounds = getWorldBounds(doc, nodeId);
    return { x: bounds.x + thread.x, y: bounds.y + thread.y };
  }
  return { x: thread.x, y: thread.y };
}

/**
 * What a click on the canvas with the Comment tool pins a new comment to:
 * the layer under the click when there is one (with the place relative to
 * that layer's top-left), otherwise the page itself.
 */
export function pinAt(doc: Document, pageId: NodeId, viewport: Viewport, screen: Point): { pageId: NodeId; nodeId: NodeId | null; x: number; y: number } {
  const page = screenToWorld(viewport, screen);
  const hit = hitTestDeepest(doc, pageId, page, 2 / viewport.zoom);
  if (hit) {
    const bounds = getWorldBounds(doc, hit);
    return { pageId, nodeId: hit, x: round(page.x - bounds.x), y: round(page.y - bounds.y) };
  }
  return { pageId, nodeId: null, x: round(page.x), y: round(page.y) };
}

/** The size of a thread's area, or null for a pin (or a size that is none). */
export function areaOf(thread: Pick<Thread, 'width' | 'height'>): Size | null {
  const { width, height } = thread;
  return typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0 && width <= COMMENT_AREA_MAX && height <= COMMENT_AREA_MAX ? { width, height } : null;
}

/** The rectangle between two points. */
export function rectOf(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/**
 * What a comment on an area of the page belongs to, so that it follows it:
 * the smallest thing under its middle that holds all of it, or, when it
 * reaches out of everything there, the outermost.
 */
export function layerUnder(doc: Document, pageId: NodeId, rect: Rect): NodeId | null {
  const hit = hitTestDeepest(doc, pageId, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
  if (!hit) return null;
  const chain = [hit, ...getAncestorIds(doc, hit)].filter((id) => isLayer(doc.nodes[id]));
  const holds = (id: NodeId): boolean => {
    const box = getWorldBounds(doc, id);
    return rect.x >= box.x && rect.y >= box.y && rect.x + rect.width <= box.x + box.width && rect.y + rect.height <= box.y + box.height;
  };
  return chain.find(holds) ?? chain.at(-1) ?? null;
}

/** Where a comment on an area of the page (in page units) is kept: relative to what it belongs to. */
export function pinArea(doc: Document, pageId: NodeId, rect: Rect): Required<DraftPin> {
  const nodeId = layerUnder(doc, pageId, rect);
  const from = nodeId ? getWorldBounds(doc, nodeId) : { x: 0, y: 0 };
  const side = (value: number): number => Math.min(COMMENT_AREA_MAX, Math.max(0.01, round(value)));
  return { pageId, nodeId, x: round(rect.x - from.x), y: round(rect.y - from.y), width: side(rect.width), height: side(rect.height) };
}

const round = (value: number): number => Math.round(value * 100) / 100;

/**
 * The view that shows what someone else sees: the middle of their view in
 * the middle of this canvas, zoomed so that as much of the page is in view
 * as they have (this canvas may be a different size from theirs).
 */
export function followViewport(theirs: NonNullable<Presence['viewport']>, size: Size): Viewport {
  const theirWidth = Math.max(1, theirs.width) / theirs.zoom;
  const theirHeight = Math.max(1, theirs.height) / theirs.zoom;
  const zoom = clampZoom(Math.min(size.width / theirWidth, size.height / theirHeight));
  const centre = { x: theirs.x + theirWidth / 2, y: theirs.y + theirHeight / 2 };
  return { x: centre.x - size.width / zoom / 2, y: centre.y - size.height / zoom / 2, zoom };
}

/** A view of the same zoom with a page point in the middle of the canvas: for going to a comment. */
export function centredOn(point: Point, viewport: Viewport, size: Size): Viewport {
  return { x: point.x - size.width / viewport.zoom / 2, y: point.y - size.height / viewport.zoom / 2, zoom: viewport.zoom };
}

/** This person's view as presence: the page point at the canvas's top-left, the zoom, and the canvas's size. */
export function viewportPresence(viewport: Viewport, size: Size): NonNullable<Presence['viewport']> {
  return { x: viewport.x, y: viewport.y, zoom: viewport.zoom, width: size.width, height: size.height };
}
