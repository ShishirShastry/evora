import { patchNodes } from '../document/mutate';
import { isLayer, type Document, type ImagePaint, type LayerNode, type NodeId, type Paint } from '../document/schema';
import type { Point } from '../math/geometry';
import { applyToPoint } from '../math/matrix';
import { getLocalMatrix } from '../scene/tree';
import { setLayerBox, type Handle } from './transform';

/**
 * Crop mode for image fills, as Figma has it: the layer's box is the crop
 * box and the whole image is laid out round it. Dragging the image moves
 * which part of it shows; the image's handles make it bigger or smaller; the
 * crop box's handles make the layer bigger or smaller while the image stays
 * where it is on the canvas. A tiled image has one handle instead, at the
 * corner of its first tile, which sets the size of the tiles.
 *
 * Everything here works in the paint's own space: the layer's box, (0, 0) to
 * (width, height), turned over where the picture is mirrored. A paint turned
 * by an angle (`rotation`) can only be moved, not resized here.
 */

export type BoxKey = 'fills' | 'strokes';

/** Which paint of which layer is being cropped. */
export interface CropTarget {
  id: NodeId;
  key: BoxKey;
  index: number;
}

/** A rectangle in the layer's own space. */
export interface LocalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The smallest crop box, and the smallest a side of the image may be made, in the layer's units. */
const MIN_SIDE = 1;

const tidy = (value: number): number => Math.round(value * 1e6) / 1e6 + 0;
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** The cropped image paint a target names, with its layer, or null when it names none. */
export function croppedPaint(doc: Document, target: CropTarget | null): { node: LayerNode; paint: ImagePaint } | null {
  if (!target) return null;
  const node = doc.nodes[target.id];
  if (!isLayer(node) || node.width <= 0 || node.height <= 0) return null;
  const paint = node[target.key][target.index];
  return paint && paint.type === 'IMAGE' ? { node, paint } : null;
}

/** Where the whole image lies, in the paint's space, for a crop of a box of this size. */
export function cropImageRect(crop: ImagePaint['crop'], width: number, height: number): LocalRect {
  return { x: (-crop.x / crop.width) * width, y: (-crop.y / crop.height) * height, width: width / crop.width, height: height / crop.height };
}

/** The crop that shows a box of this size, with the whole image lying at `rect`. Kept inside the image. */
export function cropFromImageRect(rect: LocalRect, width: number, height: number): ImagePaint['crop'] {
  const w = clamp(width / rect.width, 0.0001, 1);
  const h = clamp(height / rect.height, 0.0001, 1);
  return { x: tidy(clamp(-rect.x / rect.width, 0, 1 - w)), y: tidy(clamp(-rect.y / rect.height, 0, 1 - h)), width: tidy(w), height: tidy(h) };
}

/**
 * The paint as a crop that shows what it shows now: an image that fills (or
 * fits, or tiles) the box becomes a crop of the part of it that covers the
 * box, centred, in the image's own proportions. A crop is kept as it is.
 */
export function asCropPaint(paint: ImagePaint, width: number, height: number, imageWidth: number, imageHeight: number): ImagePaint {
  if (paint.scaleMode === 'CROP') return paint;
  if (width <= 0 || height <= 0 || imageWidth <= 0 || imageHeight <= 0) return { ...paint, scaleMode: 'CROP', crop: { x: 0, y: 0, width: 1, height: 1 } };
  const scale = Math.max(width / imageWidth, height / imageHeight);
  const cw = clamp(width / scale / imageWidth, 0.0001, 1);
  const ch = clamp(height / scale / imageHeight, 0.0001, 1);
  return { ...paint, scaleMode: 'CROP', crop: { x: tidy((1 - cw) / 2), y: tidy((1 - ch) / 2), width: tidy(cw), height: tidy(ch) } };
}

/** A point of the layer's space in the paint's space (the same point, turned over where the picture is mirrored). Its own inverse. */
export function toPaintSpace(paint: Pick<ImagePaint, 'flipX' | 'flipY'>, width: number, height: number, p: Point): Point {
  return { x: paint.flipX ? width - p.x : p.x, y: paint.flipY ? height - p.y : p.y };
}

/** A handle as it acts in the paint's space: mirrored along the axes the picture is. */
function handleInPaint(paint: Pick<ImagePaint, 'flipX' | 'flipY'>, handle: Handle): Handle {
  return { hx: (paint.flipX ? -handle.hx : handle.hx) as Handle['hx'], hy: (paint.flipY ? -handle.hy : handle.hy) as Handle['hy'] };
}

/** Whether a paint can be resized on the canvas: not while it is turned by an angle of its own. */
export function canResizeCrop(paint: ImagePaint): boolean {
  return (paint.rotation ?? 0) % 360 === 0;
}

/**
 * The image moved by a distance in the paint's space: the part that shows
 * moves the other way. It stops at the image's edges.
 */
export function moveCropImage(paint: ImagePaint, width: number, height: number, dx: number, dy: number): ImagePaint {
  const rect = cropImageRect(paint.crop, width, height);
  const x = clamp(rect.x + dx, width - rect.width, 0);
  const y = clamp(rect.y + dy, height - rect.height, 0);
  return { ...paint, crop: cropFromImageRect({ ...rect, x, y }, width, height) };
}

/**
 * The image after one of its handles is dragged to `p` (paint space). The
 * opposite edge or corner stays; the image always covers the crop box. With
 * `keepRatio` a corner keeps the image's proportions.
 */
export function resizeCropImage(paint: ImagePaint, width: number, height: number, handle: Handle, p: Point, keepRatio: boolean): ImagePaint {
  const r = cropImageRect(paint.crop, width, height);
  let x0 = r.x;
  let y0 = r.y;
  let x1 = r.x + r.width;
  let y1 = r.y + r.height;
  if (keepRatio && handle.hx !== 0 && handle.hy !== 0) {
    const fx = handle.hx === 1 ? x0 : x1;
    const fy = handle.hy === 1 ? y0 : y1;
    // The scale the pointer asks for, but at least what still covers the box from the fixed corner.
    const asked = Math.max(Math.abs(p.x - fx) / r.width, Math.abs(p.y - fy) / r.height);
    const needX = (handle.hx === 1 ? width - fx : fx) / r.width;
    const needY = (handle.hy === 1 ? height - fy : fy) / r.height;
    const scale = Math.max(asked, needX, needY);
    const w = r.width * scale;
    const h = r.height * scale;
    x0 = handle.hx === 1 ? fx : fx - w;
    x1 = x0 + w;
    y0 = handle.hy === 1 ? fy : fy - h;
    y1 = y0 + h;
  } else {
    if (handle.hx === -1) x0 = Math.min(p.x, 0);
    if (handle.hx === 1) x1 = Math.max(p.x, width);
    if (handle.hy === -1) y0 = Math.min(p.y, 0);
    if (handle.hy === 1) y1 = Math.max(p.y, height);
  }
  return { ...paint, crop: cropFromImageRect({ x: x0, y: y0, width: Math.max(MIN_SIDE, x1 - x0), height: Math.max(MIN_SIDE, y1 - y0) }, width, height) };
}

/**
 * The crop box after one of its handles is dragged to `p` (paint space): the
 * new box, in the paint's space of the box as it was, kept on the image, and
 * the crop that shows the image where it was.
 */
export function resizeCropBox(paint: ImagePaint, width: number, height: number, handle: Handle, p: Point): { box: LocalRect; crop: ImagePaint['crop'] } {
  const r = cropImageRect(paint.crop, width, height);
  let x0 = 0;
  let y0 = 0;
  let x1 = width;
  let y1 = height;
  if (handle.hx === -1) x0 = clamp(p.x, r.x, x1 - MIN_SIDE);
  if (handle.hx === 1) x1 = clamp(p.x, x0 + MIN_SIDE, r.x + r.width);
  if (handle.hy === -1) y0 = clamp(p.y, r.y, y1 - MIN_SIDE);
  if (handle.hy === 1) y1 = clamp(p.y, y0 + MIN_SIDE, r.y + r.height);
  const box = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  return { box, crop: cropFromImageRect({ ...r, x: r.x - x0, y: r.y - y0 }, box.width, box.height) };
}

/** The size of a tile after the handle at its corner is dragged to `p` (paint space), as a share of the image's own size. */
export function tileScaleAt(imageWidth: number, imageHeight: number, p: Point): number {
  if (imageWidth <= 0 || imageHeight <= 0) return 1;
  // The point's distance along the tile's diagonal, so the tile keeps its proportions.
  const along = (p.x * imageWidth + p.y * imageHeight) / (imageWidth * imageWidth + imageHeight * imageHeight);
  return tidy(clamp(along, 0.01, 100));
}

/** Replaces one paint of a layer. */
function withPaint(doc: Document, target: CropTarget, node: LayerNode, paint: Paint): Document {
  const paints = node[target.key].map((other, i) => (i === target.index ? paint : other));
  return patchNodes(doc, { [node.id]: { [target.key]: paints } });
}

/**
 * Starts cropping an image paint: one that fills, fits or tiles is turned
 * into the crop that shows what it showed (a tiled one is kept, for its tile
 * handle). Unchanged when the target is no image or already a crop.
 */
export function beginCrop(doc: Document, target: CropTarget): Document {
  const found = croppedPaint(doc, target);
  if (!found || found.paint.scaleMode === 'CROP' || found.paint.scaleMode === 'TILE') return doc;
  const asset = doc.assets[found.paint.imageHash];
  return withPaint(doc, target, found.node, asCropPaint(found.paint, found.node.width, found.node.height, asset?.width ?? 1, asset?.height ?? 1));
}

/** The document with the crop target's image moved by a distance in the layer's space. */
export function moveCrop(doc: Document, target: CropTarget, dx: number, dy: number): Document {
  const found = croppedPaint(doc, target);
  if (!found || found.paint.scaleMode !== 'CROP') return doc;
  const { node, paint } = found;
  return withPaint(doc, target, node, moveCropImage(paint, node.width, node.height, paint.flipX ? -dx : dx, paint.flipY ? -dy : dy));
}

/** The document with one of the image's handles dragged to a point of the layer's space. */
export function dragCropImageHandle(doc: Document, target: CropTarget, handle: Handle, local: Point, keepRatio: boolean): Document {
  const found = croppedPaint(doc, target);
  if (!found || found.paint.scaleMode !== 'CROP' || !canResizeCrop(found.paint)) return doc;
  const { node, paint } = found;
  const p = toPaintSpace(paint, node.width, node.height, local);
  return withPaint(doc, target, node, resizeCropImage(paint, node.width, node.height, handleInPaint(paint, handle), p, keepRatio));
}

/**
 * The document with one of the crop box's handles dragged to a point of the
 * layer's space: the layer gets the new box (its contents stay where they
 * are on the canvas) and the image stays where it is.
 */
export function dragCropBoxHandle(doc: Document, target: CropTarget, handle: Handle, local: Point): Document {
  const found = croppedPaint(doc, target);
  if (!found || found.paint.scaleMode !== 'CROP' || !canResizeCrop(found.paint)) return doc;
  const { node, paint } = found;
  const p = toPaintSpace(paint, node.width, node.height, local);
  const { box, crop } = resizeCropBox(paint, node.width, node.height, handleInPaint(paint, handle), p);
  // The box back in the layer's own space (turned over where the picture is), then in its parent's.
  const lx = paint.flipX ? node.width - box.x - box.width : box.x;
  const ly = paint.flipY ? node.height - box.y - box.height : box.y;
  const centre = applyToPoint(getLocalMatrix(node), { x: lx + box.width / 2, y: ly + box.height / 2 });
  const next = withPaint(doc, target, node, { ...paint, crop });
  return setLayerBox(next, node.id, { x: tidy(centre.x - box.width / 2), y: tidy(centre.y - box.height / 2), width: tidy(box.width), height: tidy(box.height) }, { ignoreConstraints: true });
}

/** The document with a tiled image's tile handle dragged to a point of the layer's space. */
export function dragTileHandle(doc: Document, target: CropTarget, local: Point): Document {
  const found = croppedPaint(doc, target);
  if (!found || found.paint.scaleMode !== 'TILE') return doc;
  const { node, paint } = found;
  const asset = doc.assets[paint.imageHash];
  const p = toPaintSpace(paint, node.width, node.height, local);
  return withPaint(doc, target, node, { ...paint, tileScale: tileScaleAt(asset?.width ?? 1, asset?.height ?? 1, p) });
}

/** The first visible image paint of a layer's fills, top-most first, as a crop target; null when it has none. */
export function imageFillTarget(doc: Document, id: NodeId): CropTarget | null {
  const node = doc.nodes[id];
  if (!isLayer(node) || node.type === 'TEXT' || node.type === 'SLICE') return null;
  for (let index = node.fills.length - 1; index >= 0; index--) {
    const paint = node.fills[index];
    if (paint?.type === 'IMAGE' && paint.visible && !paint.video) return { id, key: 'fills', index };
  }
  return null;
}
