import { isLayer, type Document, type LayerNode, type NodeId } from '../../document/schema';
import { getChildIds, getDescendantIds, getWorldBounds, getWorldRotation } from '../../scene/tree';
import { warnOnce } from '../common';
import { PSD_BLEND_MODES, type PsdDocument, type PsdLayer, type PsdPixels } from './psdModel';

/**
 * An Evora frame as a layered Photoshop document: every layer drawn as a
 * pixel layer of its own (text too, by its name), groups as groups, frames as
 * groups with their own fill as a "background" layer and, when they clip, a
 * vector mask of their box. Opacity, blend modes and visibility are kept as
 * Photoshop's own; a flattened picture of the whole frame is the composite.
 * Layers under a mask are drawn together, as Photoshop cannot hold Evora's masks.
 */

/** Pixels drawn from the design, placed in page space at the export's scale. */
export interface RasterPixels {
  /** Where the top-left pixel lies, in page space times the scale. */
  x: number;
  y: number;
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

export interface PsdWriteEnvironment {
  /** Draws a layer (and what is in it, less `hidden`) as it is on the page, at `scale`. Null when nothing is drawn. */
  rasterize(doc: Document, rootId: NodeId, hidden: ReadonlySet<NodeId>, scale: number): Promise<RasterPixels | null>;
}

export interface PsdExport {
  psd: PsdDocument;
  warnings: string[];
}

const blendOf = (node: LayerNode): string => PSD_BLEND_MODES[node.blendMode] ?? 'normal';

/** The document with some layers changed (shallow). */
function patched(doc: Document, changes: Record<NodeId, Partial<LayerNode>>): Document {
  const nodes = { ...doc.nodes };
  for (const [id, change] of Object.entries(changes)) {
    const node = nodes[id];
    if (isLayer(node)) nodes[id] = { ...node, ...change } as LayerNode;
  }
  return { ...doc, nodes };
}

const hasAppearance = (node: LayerNode): boolean => node.fills.some((p) => p.visible) || node.strokes.some((p) => p.visible) || node.effects.some((e) => e.visible);

export async function writePsdDocument(doc: Document, frameId: NodeId, env: PsdWriteEnvironment, options: { scale?: number } = {}): Promise<PsdExport> {
  const frame = doc.nodes[frameId];
  if (!isLayer(frame)) throw new Error('Choose a frame or a layer to export.');
  const scale = options.scale ?? 1;
  const warnings: string[] = [];
  const bounds = getWorldBounds(doc, frameId);
  const origin = { x: bounds.x * scale, y: bounds.y * scale };
  const width = Math.max(1, Math.round(bounds.width * scale));
  const height = Math.max(1, Math.round(bounds.height * scale));
  if (Math.abs(getWorldRotation(doc, frameId)) > 0.01) warnOnce(warnings, 'The frame is turned; it was exported by its bounding box.');

  const place = (pixels: RasterPixels | null, layer: PsdLayer): PsdLayer | null => {
    if (!pixels || pixels.width <= 0 || pixels.height <= 0) return null;
    const left = Math.round(pixels.x - origin.x);
    const top = Math.round(pixels.y - origin.y);
    const imageData: PsdPixels = { width: pixels.width, height: pixels.height, data: pixels.data instanceof Uint8ClampedArray ? pixels.data : new Uint8ClampedArray(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength) };
    return { ...layer, left, top, right: left + pixels.width, bottom: top + pixels.height, imageData };
  };

  /** One layer alone, drawn at full opacity and normal blending: Photoshop applies those itself. */
  const leaf = async (node: LayerNode, label: string): Promise<PsdLayer | null> => {
    const alone = patched(doc, { [node.id]: { opacity: 1, blendMode: 'NORMAL', visible: true } });
    const pixels = await env.rasterize(alone, node.id, new Set(), scale);
    return place(pixels, { name: label, opacity: node.opacity, blendMode: blendOf(node), hidden: !node.visible });
  };

  /** A frame's own fill, stroke and effects, without what is in it. */
  const background = async (node: LayerNode): Promise<PsdLayer | null> => {
    if (!hasAppearance(node)) return null;
    const alone = patched(doc, { [node.id]: { opacity: 1, blendMode: 'NORMAL', visible: true } });
    const pixels = await env.rasterize(alone, node.id, new Set(getDescendantIds(doc, node.id)), scale);
    return place(pixels, { name: `${node.name} background` });
  };

  const walk = async (containerId: NodeId): Promise<PsdLayer[]> => {
    const ids = getChildIds(doc, containerId).filter((id) => isLayer(doc.nodes[id]));
    const out: PsdLayer[] = [];
    // Runs that start at a mask are drawn as one layer.
    const firstMask = ids.findIndex((id) => (doc.nodes[id] as LayerNode).isMask);
    const plain = firstMask === -1 ? ids : ids.slice(0, firstMask);
    for (const id of plain) {
      const made = await layerOf(doc.nodes[id] as LayerNode);
      if (made) out.push(made);
    }
    if (firstMask !== -1) {
      warnOnce(warnings, 'Layers under a mask were exported together as one pixel layer each mask.');
      const rest = ids.slice(firstMask);
      const runs: NodeId[][] = [];
      for (const id of rest) {
        if ((doc.nodes[id] as LayerNode).isMask || runs.length === 0) runs.push([id]);
        else (runs[runs.length - 1] as NodeId[]).push(id);
      }
      const container = doc.nodes[containerId];
      const cleared = isLayer(container) ? patched(doc, { [containerId]: { fills: [], strokes: [], effects: [], opacity: 1, blendMode: 'NORMAL', visible: true } }) : doc;
      for (const run of runs) {
        const keep = new Set(run);
        const hidden = new Set(ids.filter((id) => !keep.has(id)));
        const pixels = await env.rasterize(cleared, containerId, hidden, scale);
        const mask = doc.nodes[run[0] as NodeId] as LayerNode;
        const made = place(pixels, { name: `${mask.name} (masked)` });
        if (made) out.push(made);
      }
    }
    return out;
  };

  const layerOf = async (node: LayerNode): Promise<PsdLayer | null> => {
    if (node.type === 'GROUP') {
      const children = await walk(node.id);
      return { name: node.name, children, opacity: node.opacity, hidden: !node.visible, blendMode: node.blendMode === 'NORMAL' ? 'pass through' : blendOf(node), opened: true };
    }
    if (node.type === 'FRAME') {
      const back = await background(node);
      const children = [...(back ? [back] : []), ...(await walk(node.id))];
      const group: PsdLayer = { name: node.name, children, opacity: node.opacity, hidden: !node.visible, blendMode: node.blendMode === 'NORMAL' ? 'pass through' : blendOf(node), opened: true };
      if (node.clipsContent) {
        const b = getWorldBounds(doc, node.id);
        const l = b.x * scale - origin.x;
        const t = b.y * scale - origin.y;
        const r = l + b.width * scale;
        const btm = t + b.height * scale;
        const knot = (x: number, y: number) => ({ linked: false, points: [x, y, x, y, x, y] });
        group.vectorMask = { paths: [{ open: false, fillRule: 'non-zero', knots: [knot(l, t), knot(r, t), knot(r, btm), knot(l, btm)] }] };
      }
      return group;
    }
    const label = node.type === 'TEXT' && 'characters' in node && node.name.startsWith('Text') ? node.characters.slice(0, 60) || node.name : node.name;
    if (node.type === 'TEXT') warnOnce(warnings, 'Text was exported as pixel layers named after it; it is not editable in Photoshop.');
    return leaf(node, label);
  };

  const children: PsdLayer[] = [];
  const back = frame.type === 'FRAME' ? await background(frame) : null;
  if (back) children.push(back);
  if (frame.type === 'FRAME' || frame.type === 'GROUP') children.push(...(await walk(frameId)));
  else {
    const made = await layerOf(frame);
    if (made) children.push(made);
  }
  // The flattened picture.
  const composite = await env.rasterize(patched(doc, { [frameId]: { visible: true } }), frameId, new Set(), scale);
  const psd: PsdDocument = { width, height, children };
  if (composite) {
    const data = new Uint8ClampedArray(width * height * 4);
    const dx = Math.round(composite.x - origin.x);
    const dy = Math.round(composite.y - origin.y);
    for (let y = 0; y < composite.height; y++) {
      const ty = y + dy;
      if (ty < 0 || ty >= height) continue;
      for (let x = 0; x < composite.width; x++) {
        const tx = x + dx;
        if (tx < 0 || tx >= width) continue;
        const s = (y * composite.width + x) * 4;
        const t = (ty * width + tx) * 4;
        data[t] = composite.data[s] as number;
        data[t + 1] = composite.data[s + 1] as number;
        data[t + 2] = composite.data[s + 2] as number;
        data[t + 3] = composite.data[s + 3] as number;
      }
    }
    psd.imageData = { width, height, data };
  }
  return { psd, warnings };
}
