/**
 * Repeat (Figma Draw style, but live): a layer with `repeat` is drawn
 * `count` times, in a row (linear) or around a centre (radial). The copies
 * are not layers of the document; they are made when the page is painted or
 * exported (`expandRepeats`), so changing the original, or the repeat's
 * count, spacing or angle, changes every copy at once. "Flatten repeat"
 * (`applyRepeat`) turns them into ordinary layers.
 */
import { inOrderOf } from '../document/changes';
import { nodesThat } from '../scene/facts';
import { patchNodes, setNodes } from '../document/mutate';
import { isLayer, type DesignNode, type Document, type LayerNode, type NodeId, type NodeMap, type RepeatSettings } from '../document/schema';
import { applyToPoint, multiply, type Matrix } from '../math/matrix';
import type { Point, Rect } from '../math/geometry';
import { getChildIds, getDescendantIds } from '../scene/tree';
import { insertionKeys } from './ordering';
import { cloneSubtree } from './nodes';

export function repeatOf(node: DesignNode | undefined): RepeatSettings | null {
  if (!isLayer(node) || !node.repeat) return null;
  const r = node.repeat;
  return (r.kind === 'LINEAR' || r.kind === 'RADIAL') && r.count >= 2 ? r : null;
}

const rotationAbout = (c: Point, degrees: number): Matrix => {
  const a = (degrees * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return [cos, sin, -sin, cos, c.x - cos * c.x + sin * c.y, c.y - sin * c.x - cos * c.y];
};

/** The radial repeat's centre in the parent's space. */
export function repeatCenter(node: LayerNode, repeat: RepeatSettings): Point {
  const middle = { x: node.x + node.width / 2, y: node.y + node.height / 2 };
  return { x: middle.x + (repeat.cx ?? 0), y: middle.y + (repeat.cy ?? -Math.max(node.height, 1)) };
}

/**
 * The transforms, in the parent's space, that take the layer to each of its
 * copies (the layer itself, copy 0, is not included). Rigid: a move and a turn.
 */
export function repeatMatrices(node: LayerNode, repeat: RepeatSettings): Matrix[] {
  const out: Matrix[] = [];
  const middle = { x: node.x + node.width / 2, y: node.y + node.height / 2 };
  if (repeat.kind === 'LINEAR') {
    const dx = repeat.dx ?? node.width + 10;
    const dy = repeat.dy ?? 0;
    for (let i = 1; i < repeat.count; i++) {
      const turn = rotationAbout(middle, (repeat.angle ?? 0) * i);
      out.push(multiply([1, 0, 0, 1, dx * i, dy * i], turn));
    }
    return out;
  }
  const sweep = repeat.angle ?? 360;
  const full = Math.abs(Math.abs(sweep) - 360) < 1e-9;
  const step = full ? sweep / repeat.count : sweep / (repeat.count - 1);
  const center = repeatCenter(node, repeat);
  for (let i = 1; i < repeat.count; i++) {
    const turn = rotationAbout(center, step * i);
    if (repeat.rotateCopies === false) {
      const moved = applyToPoint(turn, middle);
      out.push([1, 0, 0, 1, moved.x - middle.x, moved.y - middle.y]);
    } else out.push(turn);
  }
  return out;
}

/** A layer moved by a rigid transform of its parent's space: a new place and rotation for its box. */
function placed(node: LayerNode, m: Matrix): Partial<LayerNode> {
  const middle = applyToPoint(m, { x: node.x + node.width / 2, y: node.y + node.height / 2 });
  const turn = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
  let rotation = node.rotation + turn;
  rotation = ((((rotation + 180) % 360) + 360) % 360) - 180;
  if (Math.abs(rotation) < 1e-9) rotation = 0;
  return { x: middle.x - node.width / 2, y: middle.y - node.height / 2, rotation };
}

/** The ids of copy `i` of a layer and the layers in it: the same ids with a suffix, so they are stable from one paint to the next. */
const copyId = (id: NodeId, i: number): NodeId => `${id}~r${i}`;

const expanded = new WeakMap<NodeMap, Document>();

/**
 * The document with every repeat's copies added as layers, for painting and
 * export. Copies sit directly above their original, in order. The same
 * document when nothing is repeated. Cached per document.
 */
export function expandRepeats(doc: Document): Document {
  const cached = expanded.get(doc.nodes);
  if (cached) return cached;
  let nodes: Record<NodeId, DesignNode> | null = null;
  const repeated = nodesThat(doc.nodes, 'repeats', (node) => repeatOf(node) !== null);
  for (const id of repeated.size < 2 ? repeated : inOrderOf(doc.nodes, [...repeated])) {
    const node = doc.nodes[id];
    const repeat = repeatOf(node);
    if (!repeat || !isLayer(node)) continue;
    nodes ??= { ...doc.nodes };
    const subtree = [id, ...getDescendantIds(doc, id)];
    repeatMatrices(node, repeat).forEach((m, k) => {
      const i = k + 1;
      for (const sourceId of subtree) {
        const source = doc.nodes[sourceId];
        if (!isLayer(source)) continue;
        const copy = { ...source, id: copyId(sourceId, i), parentId: sourceId === id ? source.parentId : copyId(source.parentId, i), repeat: null } as LayerNode;
        if (sourceId === id) Object.assign(copy, placed(node, m), { order: node.order });
        (nodes as Record<NodeId, DesignNode>)[copy.id] = copy;
      }
    });
  }
  const out = nodes ? { ...doc, nodes } : doc;
  expanded.set(doc.nodes, out);
  return out;
}

/** The box that a layer's repeat copies cover, in its parent's space, or null without a repeat. */
export function repeatBounds(node: LayerNode, corners: readonly Point[]): Rect | null {
  const repeat = repeatOf(node);
  if (!repeat) return null;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const m of repeatMatrices(node, repeat)) {
    for (const c of corners) {
      const p = applyToPoint(m, c);
      xs.push(p.x);
      ys.push(p.y);
    }
  }
  if (xs.length === 0) return null;
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

/**
 * Turns a layer's repeat into real layers ("Flatten repeat"): each copy
 * becomes a duplicate of the layer, directly above it, and the repeat is taken
 * off. Returns the new layers' ids (the original's first), or null.
 */
export function applyRepeat(doc: Document, id: NodeId): { doc: Document; ids: NodeId[] } | null {
  const node = doc.nodes[id];
  const repeat = repeatOf(node);
  if (!repeat || !isLayer(node)) return null;
  const matrices = repeatMatrices(node, repeat);
  const { keys, rekeyed } = insertionKeys(doc, node.parentId, getChildIds(doc, node.parentId).indexOf(id) + 1, matrices.length);
  let next = patchNodes(patchNodes(doc, rekeyed), { [id]: { repeat: undefined } });
  const ids: NodeId[] = [id];
  const changes: Record<NodeId, DesignNode> = {};
  matrices.forEach((m, k) => {
    const clones = cloneSubtree(next, id);
    const root = clones[0];
    if (!root) return;
    Object.assign(root, placed(node, m), { order: keys[k] as string });
    for (const clone of clones) changes[clone.id] = clone;
    ids.push(root.id);
  });
  next = setNodes(next, changes);
  return { doc: next, ids };
}
