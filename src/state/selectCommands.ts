import { getChildIds, isLayer, type Document, type LayerNode, type NodeId } from '../core';
import type { EditorStore } from './editorStore';

/**
 * Selecting by likeness: every layer on the page that matches the selection,
 * or every top-level frame. Locked and hidden layers are left out, as they
 * are from a marquee.
 */

/** Every visible, unlocked layer on a page, top-level first. */
function layersOf(doc: Document, pageId: NodeId): LayerNode[] {
  const out: LayerNode[] = [];
  const walk = (parent: NodeId): void => {
    for (const id of getChildIds(doc, parent)) {
      const node = doc.nodes[id];
      if (!isLayer(node) || !node.visible || node.locked) continue;
      out.push(node);
      walk(id);
    }
  };
  walk(pageId);
  return out;
}

const paintKey = (node: LayerNode, key: 'fills' | 'strokes'): string => JSON.stringify(node[key].filter((paint) => paint.visible));

/** What "matching" compares: the kind of layer and how it looks, but not its position, size or name. */
export function matchSignature(node: LayerNode): string {
  const parts: unknown[] = [node.type, paintKey(node, 'fills'), paintKey(node, 'strokes'), node.strokeWeight, JSON.stringify(node.effects.filter((e) => e.visible)), node.opacity, node.blendMode];
  if (node.type === 'TEXT') parts.push(node.fontFamily, node.fontSize, node.fontWeight, node.italic);
  if (node.type === 'FRAME') parts.push(node.kind, node.componentId ?? '', node.cornerRadius);
  if (node.type === 'RECTANGLE') parts.push(node.cornerRadius);
  return JSON.stringify(parts);
}

export type MatchKind = 'ALL' | 'FILL' | 'STROKE' | 'EFFECT' | 'FONT' | 'INSTANCE';

function keyFor(node: LayerNode, kind: MatchKind): string | null {
  switch (kind) {
    case 'ALL':
      return matchSignature(node);
    case 'FILL':
      return node.type === 'GROUP' || node.fills.every((p) => !p.visible) ? null : paintKey(node, 'fills');
    case 'STROKE':
      return node.strokeWeight <= 0 || node.strokes.every((p) => !p.visible) ? null : `${paintKey(node, 'strokes')}|${node.strokeWeight}`;
    case 'EFFECT':
      return node.effects.some((e) => e.visible) ? JSON.stringify(node.effects.filter((e) => e.visible)) : null;
    case 'FONT':
      return node.type === 'TEXT' ? JSON.stringify([node.fontFamily, node.fontSize, node.fontWeight, node.italic]) : null;
    case 'INSTANCE':
      return node.type === 'FRAME' && node.kind === 'INSTANCE' && node.componentId ? node.componentId : null;
  }
}

/** The layers on the page that match any selected layer in the way asked. */
export function matchingLayers(doc: Document, pageId: NodeId, selection: readonly NodeId[], kind: MatchKind = 'ALL'): NodeId[] {
  const keys = new Set<string>();
  for (const id of selection) {
    const node = doc.nodes[id];
    const key = isLayer(node) ? keyFor(node, kind) : null;
    if (key !== null) keys.add(key);
  }
  if (keys.size === 0) return [];
  return layersOf(doc, pageId)
    .filter((node) => {
      const key = keyFor(node, kind);
      return key !== null && keys.has(key);
    })
    .map((node) => node.id);
}

export function selectMatching(store: EditorStore, kind: MatchKind = 'ALL'): void {
  const { doc, pageId, selection, setSelection } = store.getState();
  const ids = matchingLayers(doc, pageId, selection, kind);
  if (ids.length > 0) setSelection(ids);
}

/** Every top-level frame on the page (components and instances included). */
export function topLevelFrames(doc: Document, pageId: NodeId): NodeId[] {
  return getChildIds(doc, pageId).filter((id) => {
    const node = doc.nodes[id];
    return node?.type === 'FRAME' && node.visible && !node.locked;
  });
}

export function selectAllFrames(store: EditorStore): void {
  const { doc, pageId, setSelection } = store.getState();
  setSelection(topLevelFrames(doc, pageId));
}

/** Swaps the selection for what is not selected among its siblings. */
export function selectInverse(store: EditorStore): void {
  const { doc, pageId, selection, setSelection } = store.getState();
  const parents = new Set(selection.map((id) => doc.nodes[id]?.parentId ?? pageId));
  if (parents.size === 0) parents.add(pageId);
  const chosen = new Set(selection);
  const out: NodeId[] = [];
  for (const parent of parents) {
    for (const id of getChildIds(doc, parent as NodeId)) {
      const node = doc.nodes[id];
      if (isLayer(node) && node.visible && !node.locked && !chosen.has(id)) out.push(id);
    }
  }
  setSelection(out);
}
