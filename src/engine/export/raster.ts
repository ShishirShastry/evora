import type { Document, NodeId } from '../../core';
import type { RasterPixels } from '../../core/formats';
import { draw, exportArea, type ExportEnvironment } from './export';

/**
 * One layer (and what is in it, less some layers) drawn as RGBA pixels the
 * way exports draw it, placed in page space: what a Photoshop layer is made
 * of when a frame is written as a .psd file.
 */
export function rasterizeLayer(doc: Document, rootId: NodeId, hidden: ReadonlySet<NodeId>, scale: number, env: ExportEnvironment): RasterPixels | null {
  const area = exportArea(doc, rootId);
  if (!area || area.bounds.width <= 0 || area.bounds.height <= 0) return null;
  const canvas = draw(doc, { pageId: area.pageId, bounds: area.bounds, roots: [rootId] }, scale, null, env, hidden);
  const context = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) return null;
  const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
  // Nothing drawn: no layer.
  let any = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 0) {
      any = true;
      break;
    }
  }
  if (!any) return null;
  return { x: area.bounds.x * scale, y: area.bounds.y * scale, width: canvas.width, height: canvas.height, data };
}
