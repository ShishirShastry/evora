import {
  applyToPoint,
  canResizeCrop,
  croppedPaint,
  cropImageRect,
  getWorldMatrix,
  invert,
  type CropTarget,
  type Document,
  type Handle,
  type ImagePaint,
  type LayerNode,
  type LocalRect,
  type Matrix,
  type Point,
} from '../../core';
import { worldToScreen, type Viewport } from '../viewport';

/**
 * The handles of crop mode on the canvas: eight on the crop box (the layer's
 * box), eight on the whole image round it, and for a tiled image one at the
 * corner of its first tile. Positions are in canvas pixels.
 */

export const CROP_HANDLE_PX = 4;
const CROP_HIT_PX = 7;

export type CropHit = { kind: 'box'; handle: Handle } | { kind: 'image'; handle: Handle } | { kind: 'tile' };

const HANDLES: readonly Handle[] = [
  { hx: -1, hy: -1 },
  { hx: 0, hy: -1 },
  { hx: 1, hy: -1 },
  { hx: 1, hy: 0 },
  { hx: 1, hy: 1 },
  { hx: 0, hy: 1 },
  { hx: -1, hy: 1 },
  { hx: -1, hy: 0 },
];

export interface CropGeometry {
  node: LayerNode;
  paint: ImagePaint;
  /** The layer's space to the page. */
  matrix: Matrix;
  /** The whole image, in the layer's space (null for a tiled image). */
  image: LocalRect | null;
  /** The first tile, in the layer's space (only for a tiled image). */
  tile: LocalRect | null;
  /** The corners of the crop box and of the image, on the canvas, clockwise from the top left. */
  boxCorners: Point[];
  imageCorners: Point[] | null;
  handles: { hit: CropHit; at: Point }[];
}

/** A rectangle of the paint's space in the layer's space, mirrored where the picture is. */
function toLayer(paint: ImagePaint, width: number, height: number, rect: LocalRect): LocalRect {
  return { ...rect, x: paint.flipX ? width - rect.x - rect.width : rect.x, y: paint.flipY ? height - rect.y - rect.height : rect.y };
}

function corners(rect: LocalRect, place: (p: Point) => Point): Point[] {
  return [
    place({ x: rect.x, y: rect.y }),
    place({ x: rect.x + rect.width, y: rect.y }),
    place({ x: rect.x + rect.width, y: rect.y + rect.height }),
    place({ x: rect.x, y: rect.y + rect.height }),
  ];
}

/** Where crop mode's parts are for the image paint being edited, or null when the paint edit is not of an image. */
export function cropGeometry(doc: Document, edit: CropTarget | null, viewport: Viewport): CropGeometry | null {
  const found = croppedPaint(doc, edit);
  if (!found || (found.paint.scaleMode !== 'CROP' && found.paint.scaleMode !== 'TILE')) return null;
  const { node, paint } = found;
  const matrix = getWorldMatrix(doc, node.id);
  const place = (p: Point): Point => worldToScreen(viewport, applyToPoint(matrix, p));
  const box = { x: 0, y: 0, width: node.width, height: node.height };
  const handleAt = (rect: LocalRect, h: Handle): Point => place({ x: rect.x + ((h.hx + 1) / 2) * rect.width, y: rect.y + ((h.hy + 1) / 2) * rect.height });
  if (paint.scaleMode === 'TILE') {
    const asset = doc.assets[paint.imageHash];
    const scale = Math.max(0.01, paint.tileScale);
    const tile = toLayer(paint, node.width, node.height, { x: 0, y: 0, width: (asset?.width ?? 1) * scale, height: (asset?.height ?? 1) * scale });
    const corner = { hx: paint.flipX ? -1 : 1, hy: paint.flipY ? -1 : 1 } as Handle;
    return { node, paint, matrix, image: null, tile, boxCorners: corners(box, place), imageCorners: null, handles: [{ hit: { kind: 'tile' }, at: handleAt(tile, corner) }] };
  }
  const image = toLayer(paint, node.width, node.height, cropImageRect(paint.crop, node.width, node.height));
  const resizable = canResizeCrop(paint);
  const handles: CropGeometry['handles'] = [];
  if (resizable) {
    // The box's handles come first: where one sits on an image handle, the box's is the one taken.
    for (const handle of HANDLES) handles.push({ hit: { kind: 'box', handle }, at: handleAt(box, handle) });
    for (const handle of HANDLES) handles.push({ hit: { kind: 'image', handle }, at: handleAt(image, handle) });
  }
  return { node, paint, matrix, image, tile: null, boxCorners: corners(box, place), imageCorners: resizable ? corners(image, place) : null, handles };
}

/** The crop-mode handle under a canvas point, if any. */
export function cropHandleAt(doc: Document, edit: CropTarget | null, viewport: Viewport, screen: Point): CropHit | null {
  const geometry = cropGeometry(doc, edit, viewport);
  if (!geometry) return null;
  for (const { hit, at } of geometry.handles) if (Math.hypot(at.x - screen.x, at.y - screen.y) <= CROP_HIT_PX) return hit;
  return null;
}

/** Whether a page point is over the image being cropped (inside the crop box or on the image round it), where dragging moves the image. */
export function overCropImage(doc: Document, edit: CropTarget | null, world: Point): boolean {
  const found = croppedPaint(doc, edit);
  if (!found || found.paint.scaleMode !== 'CROP') return false;
  const { node, paint } = found;
  const local = applyToPoint(invert(getWorldMatrix(doc, node.id)), world);
  const rect = canResizeCrop(paint) ? toLayer(paint, node.width, node.height, cropImageRect(paint.crop, node.width, node.height)) : { x: 0, y: 0, width: node.width, height: node.height };
  return local.x >= Math.min(0, rect.x) && local.y >= Math.min(0, rect.y) && local.x <= Math.max(node.width, rect.x + rect.width) && local.y <= Math.max(node.height, rect.y + rect.height);
}

/** The cursor for a handle: a resize cursor along the direction it moves on the canvas. */
export function cropHandleCursor(hit: CropHit, geometry: CropGeometry | null): string {
  if (hit.kind === 'tile') return 'nwse-resize';
  const { hx, hy } = hit.handle;
  // The handle's direction on the canvas, so that a turned layer gets a turned cursor.
  const m = geometry?.matrix ?? [1, 0, 0, 1, 0, 0];
  const dx = m[0] * hx + m[2] * hy;
  const dy = m[1] * hx + m[3] * hy;
  const angle = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 180;
  if (angle < 22.5 || angle >= 157.5) return 'ew-resize';
  if (angle < 67.5) return 'nwse-resize';
  if (angle < 112.5) return 'ns-resize';
  return 'nesw-resize';
}
