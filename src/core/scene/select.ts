/**
 * Selection helpers beyond click and marquee: select all with the same
 * property, invert, walk the tree (Enter, Shift+Enter, Tab), deep marquee
 * and the "Select layer" list of everything under the pointer.
 */
import { isFrame, isLayer, type Document, type LayerNode, type NodeId } from '../document/schema';
import { applyToPoint, invert } from '../math/matrix';
import { rectContainsRect, rectsIntersect, type Point, type Rect } from '../math/geometry';
import { getAncestorIds, getChildIds, getDescendantIds, getPageIdOf, getWorldBounds, getWorldMatrix } from './tree';
import { hitsShape, inFrame } from './hitTest';

export type SameProperty = 'fill' | 'stroke' | 'effect' | 'font' | 'type' | 'instance' | 'style';

export const SAME_PROPERTY_LABELS: Record<SameProperty, string> = {
  fill: 'Same fill',
  stroke: 'Same stroke',
  effect: 'Same effect',
  font: 'Same font',
  type: 'Same layer type',
  instance: 'Same instance',
  style: 'Same style or variable',
};

function selectable(node: unknown): node is LayerNode {
  return isLayer(node as LayerNode) && (node as LayerNode).visible && !(node as LayerNode).locked;
}

/** A canonical key for a property; layers with equal keys are "the same". */
function keyOf(doc: Document, layer: LayerNode, property: SameProperty): string | null {
  const json = (v: unknown): string => JSON.stringify(v);
  switch (property) {
    case 'fill':
      return layer.fills.length ? json(layer.fills.filter((p) => p.visible !== false)) : null;
    case 'stroke':
      return layer.strokes.length && layer.strokeWeight > 0 ? json([layer.strokes, layer.strokeWeight]) : null;
    case 'effect':
      return layer.effects.length ? json(layer.effects) : null;
    case 'font': {
      if (layer.type !== 'TEXT') return null;
      const t = layer as LayerNode & { fontFamily?: string; fontSize?: number; fontWeight?: number; fontStyle?: string };
      return json([t.fontFamily, t.fontSize, t.fontWeight ?? null, t.fontStyle ?? null]);
    }
    case 'type':
      return layer.type + (isFrame(layer) ? `:${layer.kind}` : '');
    case 'instance': {
      if (!isFrame(layer)) return null;
      if (layer.kind === 'INSTANCE') return `instance:${layer.componentId}`;
      if (layer.kind === 'COMPONENT') return `instance:${layer.id}`;
      return null;
    }
    case 'style': {
      const styles = (layer as { styles?: unknown }).styles;
      const vars = (layer as { boundVariables?: unknown }).boundVariables;
      const hasAny = (o: unknown): boolean => o != null && typeof o === 'object' && Object.keys(o as object).length > 0;
      if (!hasAny(styles) && !hasAny(vars)) return null;
      return json([styles ?? null, vars ?? null]);
    }
  }
  void doc;
  return null;
}

/** Every visible, unlocked layer of the page (in tree order). */
export function pageLayers(doc: Document, pageId: NodeId): LayerNode[] {
  const out: LayerNode[] = [];
  for (const id of getDescendantIds(doc, pageId)) {
    const node = doc.nodes[id];
    if (!selectable(node)) continue;
    // Not inside an instance: what is in one is its component's.
    if (getAncestorIds(doc, id).some((a) => isFrame(doc.nodes[a]) && (doc.nodes[a] as { kind: string }).kind === 'INSTANCE')) continue;
    if (getAncestorIds(doc, id).some((a) => !selectable(doc.nodes[a]) && isLayer(doc.nodes[a]))) continue;
    out.push(node);
  }
  return out;
}

/**
 * Layers of the page that share `property` with any of the selected layers
 * (Figma: Edit ▸ Select all with same fill / stroke / effect / font /
 * instance). Evora adds the layer type and "same style or variable".
 */
export function selectAllWithSame(doc: Document, pageId: NodeId, selection: readonly NodeId[], property: SameProperty): NodeId[] {
  const keys = new Set<string>();
  for (const id of selection) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    const key = keyOf(doc, node, property);
    if (key !== null) keys.add(key);
  }
  if (keys.size === 0) return [...selection];
  return pageLayers(doc, pageId)
    .filter((layer) => {
      const key = keyOf(doc, layer, property);
      return key !== null && keys.has(key);
    })
    .map((layer) => layer.id);
}

/** The unselected siblings of the selected layers (Figma: Invert selection). Nothing selected: everything at the top of the page. */
export function invertSelection(doc: Document, pageId: NodeId, selection: readonly NodeId[]): NodeId[] {
  const chosen = new Set(selection);
  const parents = new Set<NodeId>();
  for (const id of selection) {
    const node = doc.nodes[id];
    if (isLayer(node)) parents.add(node.parentId);
  }
  if (parents.size === 0) parents.add(pageId);
  const out: NodeId[] = [];
  for (const parent of parents) for (const id of getChildIds(doc, parent)) if (!chosen.has(id) && selectable(doc.nodes[id])) out.push(id);
  return out;
}

/** Enter: the children of each selected container (or the layers themselves where they have none). */
export function selectChildren(doc: Document, selection: readonly NodeId[]): NodeId[] {
  const out: NodeId[] = [];
  for (const id of selection) {
    const node = doc.nodes[id];
    const kids = isFrame(node) && node.kind === 'INSTANCE' ? [] : getChildIds(doc, id).filter((c) => selectable(doc.nodes[c]));
    if (kids.length) out.push(...kids);
    else out.push(id);
  }
  return [...new Set(out)];
}

/** Whether Enter has children to go into. */
export function hasSelectableChildren(doc: Document, selection: readonly NodeId[]): boolean {
  return selection.some((id) => {
    const node = doc.nodes[id];
    if (isFrame(node) && node.kind === 'INSTANCE') return false;
    return getChildIds(doc, id).some((c) => selectable(doc.nodes[c]));
  });
}

/** Shift+Enter: the parents of the selected layers (layers at the top of the page stay). */
export function selectParents(doc: Document, selection: readonly NodeId[]): NodeId[] {
  const out: NodeId[] = [];
  for (const id of selection) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    out.push(isLayer(doc.nodes[node.parentId]) ? node.parentId : id);
  }
  return [...new Set(out)];
}

/**
 * Tab and Shift+Tab: the next (or previous) sibling of each selected layer,
 * wrapping round. "Next" is the layer listed below it in the layers panel,
 * which is the one behind it, as in Figma.
 */
export function selectSibling(doc: Document, selection: readonly NodeId[], direction: 1 | -1): NodeId[] {
  const out: NodeId[] = [];
  for (const id of selection) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    const siblings = getChildIds(doc, node.parentId).filter((c) => selectable(doc.nodes[c]) || c === id);
    const index = siblings.indexOf(id);
    // The layers panel lists the topmost (last painted) first, so "next" goes back in paint order.
    const next = siblings[(index - direction + siblings.length) % siblings.length];
    if (next) out.push(next);
  }
  return [...new Set(out)];
}

/**
 * Ctrl-marquee: the deepest layers touched by the rectangle, whatever frames
 * or groups they are in (Figma selects nested layers this way).
 */
export function deepNodesInRect(doc: Document, pageId: NodeId, rect: Rect): NodeId[] {
  const out: NodeId[] = [];
  const visit = (parentId: NodeId): void => {
    for (const id of getChildIds(doc, parentId)) {
      const node = doc.nodes[id];
      if (!selectable(node)) continue;
      const bounds = getWorldBounds(doc, id);
      if (!rectsIntersect(bounds, rect)) continue;
      const kids = getChildIds(doc, id);
      const instance = isFrame(node) && node.kind === 'INSTANCE';
      if (kids.length > 0 && !instance && (node.type === 'FRAME' || node.type === 'GROUP' || node.type === 'BOOLEAN_OPERATION')) {
        const before = out.length;
        visit(id);
        // A frame whose children are all outside, but which is itself enclosed, is picked whole.
        if (out.length === before && node.type === 'FRAME' && rectContainsRect(rect, bounds)) out.push(id);
      } else out.push(id);
    }
  };
  visit(pageId);
  return out;
}

/**
 * Every layer under a point, topmost first, for the right-click
 * "Select layer" list (Figma lists the stack under the pointer).
 */
export function layersAtPoint(doc: Document, pageId: NodeId, point: Point, tolerance = 0): NodeId[] {
  const out: NodeId[] = [];
  const visit = (parentId: NodeId): void => {
    const children = getChildIds(doc, parentId);
    for (let i = children.length - 1; i >= 0; i--) {
      const id = children[i] as NodeId;
      const node = doc.nodes[id];
      if (!selectable(node)) continue;
      const local = applyToPoint(invert(getWorldMatrix(doc, id)), point);
      if (node.type === 'FRAME') {
        const inside = inFrame(node, local);
        if (node.clipsContent && !inside) continue;
        const before = out.length;
        visit(id);
        if (inside || out.length > before) out.splice(before, 0, id);
        continue;
      }
      if (node.type === 'GROUP' || node.type === 'BOOLEAN_OPERATION') {
        const before = out.length;
        visit(id);
        if (out.length > before) out.splice(before, 0, id);
        continue;
      }
      if (hitsShape(node, local, tolerance)) out.push(id);
    }
  };
  visit(pageId);
  // Topmost stack first; within it, parents before what they hold, as the layers panel reads.
  return out;
}

/** Whether `id` lies on `pageId`. */
export function onPage(doc: Document, pageId: NodeId, id: NodeId): boolean {
  return getPageIdOf(doc, id) === pageId;
}
