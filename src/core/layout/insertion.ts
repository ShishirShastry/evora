import { isLayer, type Document, type FrameNode, type NodeId } from '../document/schema';
import { applyToPoint } from '../math/matrix';
import { getWorldMatrix } from '../scene/tree';
import { flowChildren, isAutoLayout, isInFlow } from './autoLayout';

/** A line on the page, from one point to another. */
export interface InsertionLine {
  from: { x: number; y: number };
  to: { x: number; y: number };
  /** The Auto Layout frame the line is in. */
  frameId: NodeId;
}

/**
 * Where the layers being dragged about inside an Auto Layout frame go in its
 * flow, as a line to draw on the canvas: across the layout, in the middle of
 * the gap before the first of them (at the padding when it is first), as long
 * as that line of the layout is tall or wide. Null when they are not in a flow.
 */
export function flowInsertionLine(doc: Document, ids: readonly NodeId[]): InsertionLine | null {
  const first = ids.map((id) => doc.nodes[id]).find(isLayer);
  if (!first || !isInFlow(doc, first)) return null;
  const frame = doc.nodes[first.parentId] as FrameNode;
  // A grid shows the cell a layer goes to instead (see the controller's `gridDrop`).
  if (!isAutoLayout(frame) || frame.layoutMode === 'GRID') return null;
  const flow = flowChildren(doc, frame);
  const moving = new Set(ids);
  const index = flow.findIndex((child) => moving.has(child.id));
  if (index === -1) return null;
  const child = flow[index] as (typeof flow)[number];
  const before = flow
    .slice(0, index)
    .reverse()
    .find((other) => !moving.has(other.id));
  const column = frame.layoutMode === 'VERTICAL';
  // On the same line of a wrapping layout, the neighbour before; otherwise the line starts at the padding.
  const sameLine = before && (column ? Math.abs(before.x - child.x) < 0.5 || before.y < child.y : Math.abs(before.y - child.y) < 0.5 || before.x < child.x);
  let along: number;
  if (before && sameLine) along = column ? (before.y + before.height + child.y) / 2 : (before.x + before.width + child.x) / 2;
  else along = column ? Math.min(child.y, frame.paddingTop) : Math.min(child.x, frame.paddingLeft);
  const from = column ? { x: child.x, y: along } : { x: along, y: child.y };
  const to = column ? { x: child.x + child.width, y: along } : { x: along, y: child.y + child.height };
  const matrix = getWorldMatrix(doc, frame.id);
  return { from: applyToPoint(matrix, from), to: applyToPoint(matrix, to), frameId: frame.id };
}
