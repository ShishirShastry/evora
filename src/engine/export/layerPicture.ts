import { getWorldBounds, getWorldRotation, isLayer, type Document, type Insets, type LayerNode, type NodeId, type Rect, type SiteAsset, type SitePicturePart } from '../../core';
import { getRenderBounds } from '../render/scene';
import { draw, exportArea, type ExportEnvironment } from './export';
import { exportSvg } from './svg';
import { buildVectorScene } from './vector';

/**
 * Pictures of single layers, by themselves, for a page that puts them where
 * they go: for websites (`website.ts`) and for React code (`react.ts`).
 */

export interface SiteFile {
  path: string;
  mimeType: string;
  bytes: Uint8Array;
}

const EMPTY: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/** Pictures are made at twice the size they are shown at, for sharp screens, unless they are huge. */
const pictureScale = (width: number, height: number): number => (width * height * 4 > 24_000_000 || Math.max(width, height) * 2 > 16_000 ? 1 : 2);

/** The layer alone on its page: upright at the origin, opaque and blended normally, as its element places, turns and blends it. */
export function alone(doc: Document, id: NodeId, part: SitePicturePart, vector: boolean): { doc: Document; pageId: NodeId; bounds: Rect; box: Rect } | null {
  const node = doc.nodes[id];
  const area = exportArea(doc, id);
  if (!isLayer(node) || !area) return null;
  const effects = node.effects.filter((effect) => effect.visible && effect.type !== 'BACKGROUND_BLUR' && effect.type !== 'GLASS' && !vector && (part === 'WHOLE' || effect.type === 'INNER_SHADOW'));
  const patch = { effects, opacity: 1, blendMode: 'NORMAL', reactions: [] } as Partial<LayerNode>;
  if (node.type === 'TEXT' && node.textPath && getWorldRotation(doc, id) === 0) {
    // Text on a path is drawn where the path is.
    const next: Document = { ...doc, nodes: { ...doc.nodes, [id]: { ...node, ...patch } as LayerNode } };
    return { doc: next, pageId: area.pageId, bounds: getRenderBounds(next, id), box: getWorldBounds(next, id) };
  }
  // The look of a frame does not reach further than its own box and stroke, whatever is in it.
  const look = part === 'LOOK' && node.type === 'FRAME' ? { clipsContent: true } : {};
  const next: Document = { ...doc, nodes: { ...doc.nodes, [id]: { ...node, ...patch, ...look, parentId: area.pageId, x: 0, y: 0, rotation: 0 } as LayerNode } };
  return { doc: next, pageId: area.pageId, bounds: getRenderBounds(next, id), box: { x: 0, y: 0, width: node.width, height: node.height } };
}

/** A mask and the layers it covers, in a group of their own at the origin of the page. */
function masked(doc: Document, maskId: NodeId, layers: readonly NodeId[]): { doc: Document; pageId: NodeId; groupId: NodeId } | null {
  const mask = doc.nodes[maskId];
  const area = exportArea(doc, maskId);
  if (!isLayer(mask) || !area) return null;
  const parent = doc.nodes[mask.parentId];
  const groupId = `${maskId}-masked`;
  const nodes = { ...doc.nodes };
  for (const id of [maskId, ...layers]) nodes[id] = { ...(doc.nodes[id] as LayerNode), parentId: groupId };
  const size = isLayer(parent) ? { width: parent.width, height: parent.height } : { width: mask.width, height: mask.height };
  nodes[groupId] = { ...mask, id: groupId, type: 'GROUP', name: '', parentId: area.pageId, x: 0, y: 0, ...size, rotation: 0, opacity: 1, blendMode: 'NORMAL', isMask: false, effects: [], fills: [], strokes: [], reactions: [] } as unknown as LayerNode;
  return { doc: { ...doc, nodes }, pageId: area.pageId, groupId };
}

export function maskedBox(doc: Document, maskId: NodeId, layers: readonly NodeId[]): Rect {
  const scene = masked(doc, maskId, layers);
  // Nothing shows beyond the mask.
  return scene ? getRenderBounds(scene.doc, maskId) : { x: 0, y: 0, width: 0, height: 0 };
}

export function siteReach(doc: Document, id: NodeId, part: SitePicturePart, vector = false): Insets {
  const scene = alone(doc, id, part, vector);
  if (!scene) return EMPTY;
  const { bounds, box } = scene;
  return {
    top: Math.max(0, box.y - bounds.y),
    left: Math.max(0, box.x - bounds.x),
    right: Math.max(0, bounds.x + bounds.width - box.x - box.width),
    bottom: Math.max(0, bounds.y + bounds.height - box.y - box.height),
  };
}

async function drawn(doc: Document, asset: Exclude<SiteAsset, { kind: 'FILE' }>, env: ExportEnvironment): Promise<SiteFile | null> {
  if (asset.kind === 'MASKED') {
    const scene = masked(doc, asset.nodeId, asset.layers);
    if (!scene) return null;
    const canvas = draw(scene.doc, { pageId: scene.pageId, bounds: asset.box, roots: [scene.groupId] }, pictureScale(asset.box.width, asset.box.height), null, env);
    return { path: asset.path, mimeType: 'image/png', bytes: await env.encode(canvas, 'image/png', 1) };
  }
  const scene = alone(doc, asset.nodeId, asset.kind === 'PNG' ? asset.part : 'WHOLE', asset.kind === 'SVG');
  if (!scene) return null;
  const { box } = scene;
  const { reach } = asset;
  // A line has no height: a picture has to have some.
  const bounds = { x: box.x - reach.left, y: box.y - reach.top, width: Math.max(1, box.width + reach.left + reach.right), height: Math.max(1, box.height + reach.top + reach.bottom) };
  if (asset.kind === 'SVG') {
    const { svg } = exportSvg(buildVectorScene(scene.doc, [asset.nodeId], { measurer: env.measurer, origin: { x: bounds.x, y: bounds.y } }), { width: bounds.width, height: bounds.height });
    // It stretches with its element, as the layer does with its frame.
    return { path: asset.path, mimeType: 'image/svg+xml', bytes: new TextEncoder().encode(svg.replace(/<svg /, '<svg preserveAspectRatio="none" ')) };
  }
  const node = scene.doc.nodes[asset.nodeId];
  const hidden = asset.part === 'LOOK' && isLayer(node) ? new Set(childrenOf(scene.doc, asset.nodeId)) : undefined;
  const canvas = draw(scene.doc, { pageId: scene.pageId, bounds, roots: [asset.nodeId] }, pictureScale(bounds.width, bounds.height), null, env, hidden);
  return { path: asset.path, mimeType: 'image/png', bytes: await env.encode(canvas, 'image/png', 1) };
}

/**
 * Draws a picture again once the images in it that were still loading have
 * loaded: an image that is not on the screen is only read when it is asked for.
 */
export async function drawnWhole(doc: Document, asset: Exclude<SiteAsset, { kind: 'FILE' }>, env: ExportEnvironment, signal?: AbortSignal): Promise<SiteFile | null> {
  const { images } = env;
  if (!images?.whenLoaded) return drawn(doc, asset, env);
  const waited = new Set<string>();
  for (;;) {
    const loading = new Set<string>();
    const file = await drawn(doc, asset, {
      ...env,
      images: {
        get: (hash) => {
          const image = images.get(hash);
          if (!image && !waited.has(hash)) loading.add(hash);
          return image;
        },
      },
    });
    if (loading.size === 0) return file;
    await Promise.all([...loading].map((hash) => images.whenLoaded?.(hash)));
    for (const hash of loading) waited.add(hash);
    signal?.throwIfAborted();
  }
}

const childrenOf = (doc: Document, id: NodeId): NodeId[] => Object.values(doc.nodes).filter((node) => node.parentId === id).map((node) => node.id);
