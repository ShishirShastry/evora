import { addLayer, deleteNodes, getChildIds, imagePaint, isLayer, placementInParent, rectCenter, reparentNodes, type Document, type NodeId, type Rect } from '../core';

/**
 * Rasterize: a layer is replaced by an image-filled rectangle showing the
 * picture of it, the same size and in the same place, parent and depth. The
 * picture is made by the exporter; this is the document side of it.
 */
export function replaceWithImage(doc: Document, id: NodeId, hash: string, bounds: Rect): { doc: Document; id: NodeId | null } {
  const node = doc.nodes[id];
  if (!isLayer(node)) return { doc, id: null };
  const parentId = node.parentId;
  const index = getChildIds(doc, parentId).indexOf(id);
  const placed = placementInParent(doc, parentId, rectCenter(bounds), bounds.width, bounds.height, 0);
  const out = addLayer(doc, 'RECTANGLE', parentId, {
    name: node.name,
    x: placed.x,
    y: placed.y,
    rotation: placed.rotation,
    width: bounds.width,
    height: bounds.height,
    opacity: 1,
    fills: [imagePaint(hash)],
    strokes: [],
    constraints: node.constraints,
    layoutPositioning: node.layoutPositioning,
  });
  let next = reparentNodes(out.doc, [out.id], parentId, index);
  next = deleteNodes(next, [id]);
  return { doc: next, id: out.id };
}
