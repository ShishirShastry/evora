import { expect, it } from 'vitest';
import { addLayer, applyAutoLayout, approximateMeasurer, createDocument, getPages, patchNodes, type Document, type LayerPatch, type NodeId } from './core';

/**
 * Laying out many frames at once (a file being opened, fonts arriving) works
 * on small documents of one frame each after the first few; the result must
 * be the same as laying each out on the whole document.
 */

/** Frames beside each other and inside each other, out of the flow, with a grid, wrapping rows and layers held by constraints. */
function build(count: number): Document {
  let doc = createDocument('Many');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const add = (type: 'FRAME' | 'RECTANGLE' | 'TEXT', parentId: NodeId, patch: LayerPatch): NodeId => {
    const out = addLayer(doc, type, parentId, patch);
    doc = out.doc;
    return out.id;
  };
  const section = add('FRAME', pageId, { name: 'Section', width: 4000, height: 4000 });
  for (let i = 0; i < count; i++) {
    const outer = add('FRAME', i % 2 ? pageId : section, { x: i * 210, width: 200, height: 100 });
    const pinned = add('FRAME', outer, { width: 50, height: 20 });
    add('RECTANGLE', pinned, { x: 5, y: 5, width: 40, height: 10, constraints: { horizontal: 'STRETCH', vertical: 'STRETCH' } });
    const inner = add('FRAME', outer, { width: 80, height: 80 });
    for (let k = 0; k < 4; k++) add('RECTANGLE', inner, { width: 20 + k * 5, height: 10 });
    add('TEXT', inner, { characters: `Text ${i}` });
    doc = patchNodes(doc, {
      [inner]: i % 3 ? { layoutMode: 'HORIZONTAL', layoutWrap: 'WRAP', itemSpacing: 3, counterAxisSpacing: i, paddingLeft: 4, layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'HUG' } : { layoutMode: 'GRID', itemSpacing: 2, layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'HUG' },
      [outer]: { layoutMode: 'VERTICAL', itemSpacing: 7, paddingTop: i, layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'HUG', counterAxisAlignItems: 'CENTER' },
      [pinned]: { layoutMode: i % 2 ? 'HORIZONTAL' : 'NONE', layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'FIXED', ...(i % 5 === 0 ? { layoutPositioning: 'ABSOLUTE' as const } : {}) },
    } as Record<NodeId, LayerPatch>);
  }
  return doc;
}

it('lays out many frames as it lays out each alone', () => {
  const doc = build(24);
  const all = applyAutoLayout(doc, approximateMeasurer);
  // One frame at a time: the others are as laid out already, so that each run changes no more than one.
  let one = doc;
  const tops = Object.values(doc.nodes).filter((node) => node.type === 'FRAME' && node.layoutMode === 'VERTICAL');
  for (const top of tops) {
    const inside = new Set<NodeId>([top.id]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const node of Object.values(one.nodes)) if (node.type !== 'PAGE' && inside.has(node.parentId) && !inside.has(node.id)) grew = inside.add(node.id) !== undefined;
    }
    const ancestors = Object.values(one.nodes).filter((node) => node.type === 'PAGE' || node.name === 'Section' || inside.has(node.id));
    const part = applyAutoLayout({ ...one, nodes: Object.fromEntries(ancestors.map((node) => [node.id, node])) }, approximateMeasurer);
    one = { ...one, nodes: { ...one.nodes, ...part.nodes } };
  }
  expect(all).not.toBe(doc);
  expect(all.nodes).toEqual(one.nodes);
  // Nothing is left to do, and nothing is changed when there is nothing to do.
  expect(applyAutoLayout(all, approximateMeasurer)).toBe(all);
});
