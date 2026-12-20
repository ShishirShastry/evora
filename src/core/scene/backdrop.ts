import type { ContrastCategory } from '../contrast';
import { composite, textCategory } from '../contrast';
import type { Document, LayerNode, NodeId, Paint, RGB } from '../document/schema';
import { isLayer } from '../document/schema';
import { getChildIds, getWorldBounds } from './tree';

/**
 * What a layer's colour is seen against, for the contrast checker: the
 * top-most solid colour under the layer that covers all of it, among the
 * layers beneath it at each level and the frames it is inside, ending at the
 * page's background. Partly transparent solids are mixed down onto what is
 * under them.
 */
export interface Backdrop {
  color: RGB;
  /** The layer whose fill it is, or null for the page background. */
  from: NodeId | null;
  /** What the colour is used for: text of its size, or graphics. */
  category: ContrastCategory;
}

/** The solid paints of a layer, bottom first, that are visible. */
function solids(paints: readonly Paint[]): { color: RGB; opacity: number }[] {
  return paints.filter((p) => p.visible && p.opacity > 0 && p.type === 'SOLID').map((p) => ({ color: (p as { color: RGB }).color, opacity: p.opacity }));
}

function contains(outer: { x: number; y: number; width: number; height: number }, inner: { x: number; y: number; width: number; height: number }): boolean {
  return outer.x <= inner.x + 1e-6 && outer.y <= inner.y + 1e-6 && outer.x + outer.width >= inner.x + inner.width - 1e-6 && outer.y + outer.height >= inner.y + inner.height - 1e-6;
}

export function backdropOf(doc: Document, id: NodeId): Backdrop | null {
  const node = doc.nodes[id];
  if (!isLayer(node)) return null;
  const box = getWorldBounds(doc, id);
  // Layers that could be behind it, nearest first.
  const behind: LayerNode[] = [];
  let child: NodeId = id;
  let parent = node.parentId as NodeId | null;
  let pageColor: RGB = { r: 1, g: 1, b: 1 };
  while (parent) {
    const container = doc.nodes[parent];
    if (!container) break;
    if (container.type === 'PAGE') {
      pageColor = container.backgroundColor;
    }
    const siblings = getChildIds(doc, parent);
    const index = siblings.indexOf(child);
    for (let i = index - 1; i >= 0; i--) {
      const sibling = doc.nodes[siblings[i] as NodeId];
      if (isLayer(sibling) && sibling.visible && !sibling.isMask && sibling.opacity > 0 && sibling.type !== 'TEXT' && sibling.type !== 'LINE' && contains(getWorldBounds(doc, sibling.id), box)) behind.push(sibling);
    }
    if (container.type === 'PAGE') break;
    if (isLayer(container) && container.visible) behind.push(container);
    child = parent;
    parent = container.parentId as NodeId | null;
  }
  // Mix from the page up to the nearest opaque layer.
  const stack: { color: RGB; opacity: number; from: NodeId }[] = [];
  for (const layer of behind) {
    const paints = solids(layer.fills);
    for (let i = paints.length - 1; i >= 0; i--) {
      const p = paints[i] as { color: RGB; opacity: number };
      stack.push({ color: p.color, opacity: p.opacity * layer.opacity, from: layer.id });
    }
    if (stack.some((entry) => entry.opacity >= 1)) break;
  }
  let color = pageColor;
  let from: NodeId | null = null;
  const firstOpaque = stack.findIndex((entry) => entry.opacity >= 1);
  const used = firstOpaque === -1 ? stack : stack.slice(0, firstOpaque + 1);
  for (let i = used.length - 1; i >= 0; i--) {
    const entry = used[i] as { color: RGB; opacity: number; from: NodeId };
    color = composite(entry.color, entry.opacity, color);
    from = entry.from;
  }
  return { color, from, category: contrastCategoryOf(node) };
}

/** Text is judged as text of its size; everything else as graphics. */
export function contrastCategoryOf(node: LayerNode): ContrastCategory {
  return node.type === 'TEXT' ? textCategory(node.fontSize, node.fontWeight) : 'GRAPHICS';
}
