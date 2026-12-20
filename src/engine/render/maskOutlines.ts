import { getDescendantIds, getWorldMatrix, isLayer, type Document, type NodeId } from '../../core';
import type { Viewport } from '../viewport';
import { traceLayerPath } from './paint';

export const MASK_OUTLINE_COLOR = '#14ae5c';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** The masks of a page whose outlines the mask outlines view draws. */
export function pageMasks(doc: Document, pageId: NodeId): NodeId[] {
  return getDescendantIds(doc, pageId).filter((id) => {
    const node = doc.nodes[id];
    return isLayer(node) && node.isMask && node.visible;
  });
}

/** Draws every mask of the page as a green outline in its real shape (dashed where the mask is inverted). */
export function drawMaskOutlines(ctx: Ctx, doc: Document, pageId: NodeId, viewport: Viewport): void {
  const z = viewport.zoom;
  for (const id of pageMasks(doc, pageId)) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    const m = getWorldMatrix(doc, id);
    ctx.save();
    ctx.transform(m[0] * z, m[1] * z, m[2] * z, m[3] * z, (m[4] - viewport.x) * z, (m[5] - viewport.y) * z);
    traceLayerPath(ctx, node, 0, 'stroke');
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = MASK_OUTLINE_COLOR;
    ctx.lineWidth = 1.5;
    if ((node as { maskInverted?: boolean }).maskInverted) ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.restore();
  }
}
