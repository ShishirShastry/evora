import { applyToPoint, getChildIds, getWorldMatrix, isLayer, multiply, type Document, type Matrix, type NodeId, type Point } from '../../core';
import type { ImageSource } from '../images/imageCache';
import { CROP_HANDLE_PX, type CropGeometry } from '../input/cropHandles';
import { worldToScreen, type Viewport } from '../viewport';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function polygon(ctx: Ctx, points: readonly Point[]): void {
  ctx.beginPath();
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
}

/**
 * Crop mode on the canvas: the whole image, dimmed, where it lies outside
 * the crop box, its outline and handles, and the crop box's own handles. A
 * tiled image shows its first tile and the handle at its corner. Drawn in
 * canvas pixels (the context is in CSS pixels).
 */
export function drawCropOverlay(ctx: Ctx, geometry: CropGeometry, viewport: Viewport, accent: string, images?: ImageSource): void {
  const { paint } = geometry;
  ctx.save();
  if (geometry.image && geometry.imageCorners) {
    // The image beyond the box, faint, so the whole picture can be seen while it is placed.
    const picture = images?.get(paint.imageHash);
    const toCanvas: Matrix = multiply([viewport.zoom, 0, 0, viewport.zoom, -viewport.x * viewport.zoom, -viewport.y * viewport.zoom], geometry.matrix);
    ctx.save();
    polygon(ctx, geometry.imageCorners);
    // Leave the box itself out: the design already shows the image there.
    const box = geometry.boxCorners;
    ctx.moveTo((box[0] as Point).x, (box[0] as Point).y);
    for (const p of [...box].reverse()) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    ctx.clip('evenodd');
    ctx.transform(...toCanvas);
    const r = geometry.image;
    if (picture) {
      ctx.globalAlpha = 0.45;
      ctx.translate(r.x + (paint.flipX ? r.width : 0), r.y + (paint.flipY ? r.height : 0));
      ctx.scale(paint.flipX ? -1 : 1, paint.flipY ? -1 : 1);
      ctx.drawImage(picture.image, 0, 0, r.width, r.height);
    } else {
      ctx.fillStyle = 'rgba(128, 138, 138, 0.25)';
      ctx.fillRect(r.x, r.y, r.width, r.height);
    }
    ctx.restore();
    polygon(ctx, geometry.imageCorners);
    ctx.strokeStyle = accent;
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (geometry.tile) {
    const place = (p: Point): Point => worldToScreen(viewport, applyToPoint(geometry.matrix, p));
    const t = geometry.tile;
    polygon(ctx, [place({ x: t.x, y: t.y }), place({ x: t.x + t.width, y: t.y }), place({ x: t.x + t.width, y: t.y + t.height }), place({ x: t.x, y: t.y + t.height })]);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // The crop box (the layer's box).
  polygon(ctx, geometry.boxCorners);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  for (const { hit, at } of geometry.handles) {
    ctx.beginPath();
    if (hit.kind === 'box') ctx.rect(at.x - CROP_HANDLE_PX, at.y - CROP_HANDLE_PX, CROP_HANDLE_PX * 2, CROP_HANDLE_PX * 2);
    else ctx.arc(at.x, at.y, hit.kind === 'tile' ? CROP_HANDLE_PX + 1 : CROP_HANDLE_PX - 0.5, 0, Math.PI * 2);
    ctx.fillStyle = hit.kind === 'box' ? '#ffffff' : accent;
    ctx.fill();
    ctx.strokeStyle = hit.kind === 'box' ? accent : '#ffffff';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.restore();
}

/** The slices of a page, at any depth, that are shown. */
export function slicesOf(doc: Document, pageId: NodeId): NodeId[] {
  const out: NodeId[] = [];
  const walk = (id: NodeId): void => {
    for (const child of getChildIds(doc, id)) {
      const node = doc.nodes[child];
      if (!isLayer(node) || !node.visible) continue;
      if (node.type === 'SLICE') out.push(child);
      else walk(child);
    }
  };
  walk(pageId);
  return out;
}

/** Slices are drawn on the canvas as dashed outlines (they paint nothing in the design or its exports). */
export function drawSliceOutlines(ctx: Ctx, doc: Document, pageId: NodeId, viewport: Viewport): void {
  const slices = slicesOf(doc, pageId);
  if (slices.length === 0) return;
  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(160, 160, 160, 0.9)';
  for (const id of slices) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    const m = getWorldMatrix(doc, id);
    const place = (p: Point): Point => worldToScreen(viewport, applyToPoint(m, p));
    polygon(ctx, [place({ x: 0, y: 0 }), place({ x: node.width, y: 0 }), place({ x: node.width, y: node.height }), place({ x: 0, y: node.height })]);
    ctx.stroke();
  }
  ctx.restore();
}
