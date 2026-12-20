import { isFrame, isLayer, type Document, type NodeId } from '../document/schema';
import { getChildIds } from '../scene/tree';

/**
 * The children of a container in the order they are painted, bottom first.
 * That is their stacking order, except in an Auto Layout frame with canvas
 * stacking "first on top" (`itemReverseZIndex`): there the children in its
 * flow are painted the other way round, and those taken out of it stay above
 * them all. The layers panel still lists the stacking order. A frame with a
 * mask among its children keeps the stacking order, as what a mask covers
 * follows it.
 */
export function paintOrderChildIds(doc: Document, parentId: NodeId): readonly NodeId[] {
  const ids = getChildIds(doc, parentId);
  const parent = doc.nodes[parentId];
  if (!isFrame(parent) || !parent.itemReverseZIndex || parent.layoutMode === 'NONE') return ids;
  const flow: NodeId[] = [];
  const rest: NodeId[] = [];
  for (const id of ids) {
    const child = doc.nodes[id];
    if (isLayer(child) && child.isMask) return ids;
    if (isLayer(child) && child.layoutPositioning === 'ABSOLUTE') rest.push(id);
    else flow.push(id);
  }
  return [...flow.reverse(), ...rest];
}
