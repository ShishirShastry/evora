import { describe, expect, it } from 'vitest';
import {
  addLayer,
  bucketTarget,
  createDocument,
  cutLayers,
  cutLayersAt,
  eraseAlong,
  eraserSwath,
  fillsOfRegion,
  fillTarget,
  getChildIds,
  groupNodes,
  hitsShape,
  networkBounds,
  NetworkBuilder,
  networkGeometry,
  paintedRegions,
  patchNode,
  pointInNetworkFill,
  regionAt,
  regionsOf,
  solidPaint,
  type Document,
  type LayerPatch,
  type LayerType,
  type LineNode,
  type NodeId,
  type Paint,
  type Point,
  type VectorNetwork,
  type VectorNode,
} from './core';

const RED = solidPaint({ r: 1, g: 0, b: 0 });
const BLUE = solidPaint({ r: 0, g: 0, b: 1 });
const BLACK = solidPaint({ r: 0, g: 0, b: 0 });

function page(): { doc: Document; page: NodeId } {
  const doc = createDocument('x');
  return { doc, page: Object.values(doc.nodes).find((node) => node.type === 'PAGE')!.id };
}
function one(type: LayerType, props: LayerPatch): { doc: Document; page: NodeId; id: NodeId } {
  const start = page();
  const added = addLayer(start.doc, type, start.page, { x: 0, y: 0, width: 100, height: 100, fills: [BLUE], strokes: [], ...props });
  return { doc: added.doc, page: start.page, id: added.id };
}
const vector = (doc: Document, id: NodeId): VectorNode => doc.nodes[id] as VectorNode;
/** Whether a layer paints a page point, for layers that are not turned. */
const paints = (doc: Document, id: NodeId, x: number, y: number): boolean => {
  const node = vector(doc, id);
  const p = { x: x - node.x, y: y - node.y };
  const regions = paintedRegions(node);
  return regions ? regionAt(regions, p) !== null : pointInNetworkFill(node.network, p, node.windingRule);
};
const erase = (doc: Document, pageId: NodeId, path: Point[], width = 20, selection: NodeId[] = []) => eraseAlong(doc, pageId, selection, path, width);

describe('the eraser', () => {
  it('leaves the parts on both sides of any band, and nothing else', () => {
    // Bands of straight pieces once came out with handles thousands of units long, which lost whole parts.
    let seed = 1;
    const random = (from: number, to: number): number => from + ((seed = (seed * 16807) % 2147483647) / 2147483647) * (to - from);
    for (let t = 0; t < 150; t++) {
      const corners = [{ x: -10, y: random(20, 40) }, { x: random(90, 150), y: random(120, 140) }, { x: 250, y: random(5, 50) }];
      const steps = 1 + (t % 9);
      const path = corners.flatMap((b, k) => {
        const a = corners[k - 1];
        return a ? Array.from({ length: steps }, (_, i) => ({ x: a.x + ((b.x - a.x) * (i + 1)) / steps, y: a.y + ((b.y - a.y) * (i + 1)) / steps })) : [b];
      });
      const { doc, page, id } = one('RECTANGLE', { width: 230, height: 160 });
      const out = erase(doc, page, path, 30)!;
      expect(regionsOf(vector(out.doc, id)), `band ${t}`).toHaveLength(2);
    }
  });

  it('covers a round dot for a press and a band for a drag', () => {
    const dot = networkBounds(eraserSwath([{ x: 10, y: 10 }], 20)!)!;
    expect([dot.x, dot.y, dot.width, dot.height].map((n) => Math.round(n) + 0)).toEqual([0, 0, 20, 20]);
    const band = networkBounds(eraserSwath([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }], 20)!)!;
    expect([band.width, band.height].map((n) => Math.round(n))).toEqual([120, 20]);
    expect(eraserSwath([], 20)).toBeNull();
  });

  it('cuts a hole in a shape, which becomes a vector with its look', () => {
    const { doc, page: p, id } = one('RECTANGLE', { cornerRadius: 10, name: 'Box' });
    const out = erase(doc, p, [{ x: 50, y: 50 }])!;
    expect(out.ids).toEqual([id]);
    expect(vector(out.doc, id)).toMatchObject({ type: 'VECTOR', name: 'Box', width: 100, height: 100, fills: [BLUE] });
    expect(paints(out.doc, id, 50, 50)).toBe(false);
    expect(paints(out.doc, id, 50, 62)).toBe(true);
    // The corners stay round.
    expect(paints(out.doc, id, 1, 1)).toBe(false);
  });

  it('takes a bite from an edge, and splits a shape it goes across in one layer', () => {
    const { doc, page: p, id } = one('RECTANGLE', {});
    const bite = erase(doc, p, [{ x: 0, y: 50 }])!;
    expect(paints(bite.doc, id, 5, 50)).toBe(false);
    expect(paints(bite.doc, id, 15, 50)).toBe(true);
    const across = erase(doc, p, [{ x: 50, y: -20 }, { x: 50, y: 120 }])!;
    expect(across.ids).toEqual([id]);
    expect(paints(across.doc, id, 50, 50)).toBe(false);
    expect([paints(across.doc, id, 20, 50), paints(across.doc, id, 80, 50)]).toEqual([true, true]);
    expect(networkGeometry(vector(across.doc, id).network).closed).toBe(true);
  });

  it('keeps a hole that was there, and the shape on the page', () => {
    const { doc, page: p, id } = one('ELLIPSE', { arcRatio: 0.5 });
    const out = erase(doc, p, [{ x: 100, y: 50 }, { x: 95, y: 50 }], 10)!;
    expect(paints(out.doc, id, 50, 50)).toBe(false);
    expect(paints(out.doc, id, 10, 50)).toBe(true);
    expect(paints(out.doc, id, 97, 50)).toBe(false);
  });

  it('removes what is covered whole, and its empty group', () => {
    const { doc, page: p, id } = one('RECTANGLE', { width: 10, height: 10 });
    const grouped = groupNodes(doc, [id])!;
    const out = erase(grouped.doc, p, [{ x: 5, y: 5 }], 40)!;
    expect(getChildIds(out.doc, p)).toEqual([]);
  });

  it('breaks a line without a fill where it passes', () => {
    const { doc, page: p, id } = one('ELLIPSE', { fills: [], strokes: [BLACK] });
    const out = erase(doc, p, [{ x: 100, y: 50 }])!;
    const { chains } = networkGeometry(vector(out.doc, id).network);
    expect(chains.map((chain) => chain.closed)).toEqual([false]);
    // Inside the line there is nothing to rub out.
    expect(erase(doc, p, [{ x: 50, y: 50 }])).toBeNull();
  });

  it('leaves arrowheads at the ends that were there', () => {
    const { doc, page: p, id } = one('LINE', { height: 0, y: 50, strokes: [BLACK], startCap: 'ROUND', endArrow: 'TRIANGLE' });
    const out = erase(doc, p, [{ x: 50, y: 50 }])!;
    expect(out.ids).toHaveLength(2);
    const [left, right] = out.ids.map((each) => vector(out.doc, each)).sort((a, b) => a.x - b.x) as [VectorNode, VectorNode];
    expect(left).toMatchObject({ x: 0, startCap: 'ROUND', endArrow: 'NONE' });
    expect(left.width).toBeCloseTo(40, 1);
    expect(right).toMatchObject({ endArrow: 'TRIANGLE' });
    expect(right.startCap).toBeUndefined();
    expect(right.x).toBeCloseTo(60, 1);
    expect(out.doc.nodes[id]).toBeDefined();
  });

  it('keeps the fills of regions', () => {
    const cross = new NetworkBuilder().moveTo(0, 0).lineTo(100, 0).lineTo(100, 100).lineTo(0, 100).close().moveTo(50, 0).lineTo(50, 100).build();
    const { doc, page: p, id } = one('VECTOR', { network: cross });
    const painted = fillTarget(doc, bucketTarget(doc, p, [], { x: 20, y: 20 })!, RED);
    const out = erase(painted, p, [{ x: -20, y: 50 }, { x: 120, y: 50 }])!;
    const node = vector(out.doc, id);
    const at = (x: number, y: number): Paint[] | null => fillsOfRegion(node, regionAt(regionsOf(node), { x, y })!);
    expect([at(20, 20), at(20, 80), at(80, 20)]).toEqual([[RED], [RED], null]);
    expect(regionAt(paintedRegions(node)!, { x: 20, y: 50 })).toBeNull();
  });

  it('works on what is selected first, and on nothing that is locked or in an instance', () => {
    const { doc, page: p, id } = one('RECTANGLE', {});
    const two = addLayer(doc, 'RECTANGLE', p, { x: 0, y: 0, width: 100, height: 100, fills: [RED], strokes: [] });
    expect(erase(two.doc, p, [{ x: 50, y: 50 }], 20, [id])!.ids).toEqual([id]);
    expect(erase(two.doc, p, [{ x: 50, y: 50 }])!.ids.sort()).toEqual([id, two.id].sort());
    const far = patchNode(two.doc, id, { x: 500 });
    expect(erase(far, p, [{ x: 50, y: 50 }], 20, [id])!.ids).toEqual([two.id]);
    expect(erase(patchNode(doc, id, { locked: true }), p, [{ x: 50, y: 50 }])).toBeNull();
    expect(erase(patchNode(doc, id, { sourceId: 'x' } as LayerPatch), p, [{ x: 50, y: 50 }])).toBeNull();
  });

  it('finds the place on a turned layer', () => {
    const { doc, page: p, id } = one('RECTANGLE', { width: 100, height: 20, y: 40, rotation: 90 });
    const out = erase(doc, p, [{ x: 50, y: 0 }], 10)!;
    // Turned a quarter, the top of the page's side is the start of the layer's own.
    const node = vector(out.doc, id);
    expect(node.rotation).toBe(90);
    expect(hitsShape(node, { x: 2, y: 10 }, 0)).toBe(false);
    expect(hitsShape(node, { x: 50, y: 10 }, 0)).toBe(true);
  });
});

describe('the knife', () => {
  it('cuts a shape in two layers along a line', () => {
    const { doc, page: p, id } = one('RECTANGLE', { name: 'Box' });
    const out = cutLayers(doc, p, [], { x: 30, y: -10 }, { x: 30, y: 110 })!;
    expect(out.ids).toHaveLength(2);
    expect(out.ids[0]).toBe(id);
    expect(getChildIds(out.doc, p)).toEqual(out.ids);
    expect(out.ids.map((each) => [vector(out.doc, each).x, vector(out.doc, each).width, vector(out.doc, each).name])).toEqual([[30, 70, 'Box'], [0, 30, 'Box']]);
    expect(networkGeometry(vector(out.doc, id).network).closed).toBe(true);
  });

  it('cuts nothing when it does not go through', () => {
    const { doc, page: p } = one('RECTANGLE', {});
    expect(cutLayers(doc, p, [], { x: 30, y: -10 }, { x: 30, y: 50 })).toBeNull();
    expect(cutLayers(doc, p, [], { x: 300, y: -10 }, { x: 300, y: 50 })).toBeNull();
    expect(cutLayers(doc, p, [], { x: 0, y: -10 }, { x: 0, y: 110 })).toBeNull();
  });

  it('takes a ring apart in two halves, each without the hole filled', () => {
    const { doc, page: p } = one('ELLIPSE', { arcRatio: 0.5 });
    const out = cutLayers(doc, p, [], { x: -10, y: 50 }, { x: 110, y: 50 })!;
    expect(out.ids).toHaveLength(2);
    for (const id of out.ids) expect([paints(out.doc, id, 50, 45), paints(out.doc, id, 50, 55)]).toEqual([false, false]);
    expect(out.ids.filter((id) => paints(out.doc, id, 50, 10))).toHaveLength(1);
  });

  it('makes a piece of each arm it goes through', () => {
    const comb = new NetworkBuilder().moveTo(0, 0).lineTo(100, 0).lineTo(100, 100).lineTo(80, 100).lineTo(80, 20).lineTo(20, 20).lineTo(20, 100).lineTo(0, 100).close().build();
    const { doc, page: p } = one('VECTOR', { network: comb });
    expect(cutLayers(doc, p, [], { x: -10, y: 60 }, { x: 110, y: 60 })!.ids).toHaveLength(3);
    // Through one arm only, the other stays with the rest.
    expect(cutLayers(doc, p, [], { x: -10, y: 60 }, { x: 50, y: 60 })!.ids).toHaveLength(2);
  });

  it('keeps the fills of regions on both sides', () => {
    const cross = new NetworkBuilder().moveTo(0, 0).lineTo(100, 0).lineTo(100, 100).lineTo(0, 100).close().moveTo(50, 0).lineTo(50, 100).build();
    const { doc, page: p } = one('VECTOR', { network: cross });
    const painted = fillTarget(doc, bucketTarget(doc, p, [], { x: 20, y: 20 })!, RED);
    const out = cutLayers(painted, p, [], { x: -10, y: 30 }, { x: 110, y: 30 })!;
    expect(out.ids.map((id) => vector(out.doc, id).regionFills?.map((each) => each.fills))).toEqual([[[RED]], [[RED]]]);
  });

  it('cuts lines where it crosses them, and at a point that is there already', () => {
    const { doc, page: p } = one('LINE', { height: 0, y: 50, strokes: [BLACK], endArrow: 'LINE' });
    const out = cutLayers(doc, p, [], { x: 40, y: 0 }, { x: 40, y: 100 })!;
    expect(out.ids.map((id) => [vector(out.doc, id).x, vector(out.doc, id).width, (out.doc.nodes[id] as unknown as LineNode).endArrow])).toEqual([[0, 40, 'NONE'], [40, 60, 'LINE']]);
    const bent = one('VECTOR', { fills: [], strokes: [BLACK], network: new NetworkBuilder().moveTo(0, 0).lineTo(50, 50).lineTo(100, 0).build() });
    expect(cutLayers(bent.doc, bent.page, [], { x: 50, y: 0 }, { x: 50, y: 100 })!.ids).toHaveLength(2);
    // Past the end of the line there is nothing to cut.
    expect(cutLayers(bent.doc, bent.page, [], { x: 0, y: -10 }, { x: 0, y: 10 })).toBeNull();
  });

  it('opens a path at a press', () => {
    const { doc, page: p, id } = one('ELLIPSE', { fills: [], strokes: [BLACK] });
    const out = cutLayersAt(doc, p, [], { x: 85, y: 15 }, 5)!;
    expect(out.ids).toEqual([id]);
    expect(networkGeometry(vector(out.doc, id).network).closed).toBe(false);
    expect(cutLayersAt(doc, p, [], { x: 50, y: 50 }, 5)).toBeNull();
    const line = one('LINE', { height: 0, y: 50, strokes: [BLACK] });
    expect(cutLayersAt(line.doc, line.page, [], { x: 30, y: 52 }, 5)!.ids).toHaveLength(2);
    expect(cutLayersAt(line.doc, line.page, [], { x: 0, y: 50 }, 5)).toBeNull();
  });
});

describe('the paint bucket', () => {
  /** Two crossing squares drawn as one vector, by the rule given. */
  const crossing = (): VectorNetwork => {
    const b = new NetworkBuilder();
    for (const o of [0, 40]) b.moveTo(o, o).lineTo(o + 60, o).lineTo(o + 60, o + 60).lineTo(o, o + 60).close();
    return b.build();
  };

  it('fills one area between lines that cross, and leaves the others as they looked', () => {
    const { doc, page: p, id } = one('VECTOR', { network: crossing(), windingRule: 'EVENODD' });
    const target = bucketTarget(doc, p, [], { x: 10, y: 10 })!;
    const out = fillTarget(doc, target, RED);
    const node = vector(out, id);
    const fills = (x: number, y: number): Paint[] | null => fillsOfRegion(node, regionAt(regionsOf(node), { x, y })!);
    expect(fills(10, 10)).toEqual([RED]);
    expect(fills(90, 90)).toBeNull();
    // Where both squares are, the even-odd rule leaves a hole, as before.
    expect(paints(doc, id, 50, 50)).toBe(false);
    expect(paints(out, id, 50, 50)).toBe(false);
    expect(paints(out, id, 90, 90)).toBe(true);
    // The hole can be filled too.
    const filled = fillTarget(out, bucketTarget(out, p, [], { x: 50, y: 50 })!, RED);
    expect(paints(filled, id, 50, 50)).toBe(true);
  });

  it('changes nothing the second time, and takes a fill away', () => {
    const { doc, page: p, id } = one('VECTOR', { network: crossing() });
    const target = bucketTarget(doc, p, [], { x: 10, y: 10 })!;
    const red = fillTarget(doc, target, RED);
    expect(fillTarget(red, bucketTarget(red, p, [], { x: 10, y: 10 })!, RED)).toBe(red);
    const none = fillTarget(red, bucketTarget(red, p, [], { x: 10, y: 10 })!, null);
    expect(paints(none, id, 10, 10)).toBe(false);
    // Given the fill of the layer, a region follows it again.
    const back = fillTarget(red, bucketTarget(red, p, [], { x: 10, y: 10 })!, BLUE);
    expect(vector(back, id).regionFills).toBeUndefined();
  });

  it('fills the inside of a drawing that has only lines, and any other shape as a whole', () => {
    const { doc, page: p, id } = one('VECTOR', { network: crossing(), fills: [], strokes: [BLACK] });
    const out = fillTarget(doc, bucketTarget(doc, p, [], { x: 50, y: 50 })!, RED);
    expect(paints(out, id, 50, 50)).toBe(true);
    expect(paints(out, id, 10, 10)).toBe(false);
    const box = one('RECTANGLE', {});
    expect(fillTarget(box.doc, bucketTarget(box.doc, box.page, [], { x: 50, y: 50 })!, RED).nodes[box.id]).toMatchObject({ type: 'RECTANGLE', fills: [RED] });
    expect(bucketTarget(box.doc, box.page, [], { x: 200, y: 50 })).toBeNull();
    // A vector with a single area takes it as its fill.
    const plain = one('VECTOR', { network: new NetworkBuilder().moveTo(0, 0).lineTo(100, 0).lineTo(100, 100).close().build() });
    const filled = vector(fillTarget(plain.doc, bucketTarget(plain.doc, plain.page, [], { x: 80, y: 40 })!, RED), plain.id);
    expect(filled.fills).toEqual([RED]);
    expect(filled.regionFills).toBeUndefined();
  });

  it('takes the selected layer first, else the one on top', () => {
    const { doc, page: p, id } = one('RECTANGLE', {});
    const two = addLayer(doc, 'ELLIPSE', p, { x: 0, y: 0, width: 100, height: 100 });
    expect(bucketTarget(two.doc, p, [], { x: 50, y: 50 })!.id).toBe(two.id);
    expect(bucketTarget(two.doc, p, [id], { x: 50, y: 50 })!.id).toBe(id);
    expect(bucketTarget(two.doc, p, [], { x: 2, y: 2 })!.id).toBe(id);
  });
});
