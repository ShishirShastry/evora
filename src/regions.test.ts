import { describe, expect, it } from 'vitest';
import {
  addLayer,
  addSegment,
  createDocument,
  createLayer,
  flattenNodes,
  flipNodes,
  hitsShape,
  NetworkBuilder,
  networkRegions,
  paintedRegions,
  paintsArea,
  patchNode,
  regionAt,
  regionPainting,
  regionsOf,
  removeSegments,
  repairDocument,
  setNetwork,
  solidPaint,
  gradientPaint,
  splitAtCrossings,
  splitSegment,
  withRegionFills,
  type Document,
  type NodeId,
  type Paint,
  type VectorNetwork,
  type VectorNode,
} from './core';
import { fillRuleOf, traceLayerPath } from './engine/render/paint';
import { buildVectorScene, PathRecorder, type VectorFill } from './engine/export/vector';

const RED = solidPaint({ r: 1, g: 0, b: 0 });
const BLUE = solidPaint({ r: 0, g: 0, b: 1 });
const box = (path: NetworkBuilder, x: number, y: number, w: number, h: number): NetworkBuilder => path.moveTo(x, y).lineTo(x + w, y).lineTo(x + w, y + h).lineTo(x, y + h).close();
const square = (): VectorNetwork => box(new NetworkBuilder(), 0, 0, 100, 100).build();
/** A square cut in a left and a right half by a line down its middle. */
const halves = (): VectorNetwork => {
  const base = square();
  const network = { vertices: [...base.vertices, { x: 50, y: 0 }, { x: 50, y: 100 }], segments: [...base.segments, { start: 4, end: 5, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }] };
  return splitAtCrossings(network).network;
};
const areas = (network: VectorNetwork): number[] =>
  networkRegions(network, 'NONZERO')
    .map((region) => Math.abs(region.polygons.reduce((sum, polygon) => sum + polygon.reduce((s, p, i) => s + (p.x * polygon[(i + 1) % polygon.length]!.y - polygon[(i + 1) % polygon.length]!.x * p.y) / 2, 0), 0)))
    .sort((a, b) => a - b);

function start(network: VectorNetwork, props: Partial<VectorNode> = {}): { doc: Document; id: NodeId; node: (doc: Document) => VectorNode } {
  const doc = createDocument('x');
  const page = Object.values(doc.nodes).find((node) => node.type === 'PAGE')!;
  const added = addLayer(doc, 'VECTOR', page.id, { width: 100, height: 100, network, fills: [BLUE], strokes: [], ...props });
  return { ...added, node: (d) => d.nodes[added.id] as VectorNode };
}
function paintAt(node: VectorNode, x: number, y: number, fills: Paint[] | null): VectorNode {
  return { ...node, regionFills: withRegionFills(node, regionAt(regionsOf(node), { x, y })!, fills) } as VectorNode;
}
/** The first colour painted at a point of the layer's space: 'red', 'blue' or null. */
function colourAt(node: VectorNode, x: number, y: number): string | null {
  const painting = regionPainting(node);
  const own = painting?.own.find((each) => regionAt([each.region], { x, y }));
  const fills = own ? own.fills : regionAt(regionsOf(node).filter((region) => region.filled), { x, y }) ? node.fills : [];
  const paint = fills[0];
  return paint?.type === 'SOLID' ? (paint.color.r === 1 ? 'red' : 'blue') : null;
}

describe('the regions of a network', () => {
  it('finds each area, however the segments run', () => {
    expect(areas(square())).toEqual([10000]);
    expect(areas(halves())).toEqual([5000, 5000]);
    const reversed = { ...halves(), segments: halves().segments.map((s) => ({ ...s, start: s.end, end: s.start })) };
    expect(areas(reversed)).toEqual([5000, 5000]);
  });

  it('takes holes out, and finds what is in them', () => {
    const network = box(box(box(new NetworkBuilder(), 0, 0, 100, 100), 20, 20, 60, 60), 40, 40, 10, 10).build();
    expect(areas(network)).toEqual([100, 3500, 6400]);
    const ring = regionAt(networkRegions(network, 'EVENODD'), { x: 10, y: 10 })!;
    expect(ring.segments).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(networkRegions(network, 'EVENODD').filter((region) => region.filled)).toHaveLength(2);
  });

  it('leaves out lines that lead nowhere, and closes an open path with a straight line', () => {
    const base = square();
    const withTail = { vertices: [...base.vertices, { x: 50, y: 50 }], segments: [...base.segments, { start: 0, end: 4, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }] };
    expect(networkRegions(withTail, 'NONZERO').map((r) => r.segments)).toEqual([[0, 1, 2, 3]]);
    const open = new NetworkBuilder().moveTo(0, 0).lineTo(100, 0).lineTo(100, 100).build();
    expect(networkRegions(open, 'NONZERO')).toMatchObject([{ segments: [0, 1], filled: true }]);
    expect(networkRegions(new NetworkBuilder().moveTo(0, 0).lineTo(100, 0).build(), 'NONZERO')).toEqual([]);
  });

  it('puts its inside point inside, also for a thin crescent', () => {
    const crescent = new NetworkBuilder().moveTo(0, 0).curveTo(60, 0, 60, 100, 0, 100).curveTo(55, 100, 55, 0, 0, 0).build();
    const region = networkRegions(crescent, 'NONZERO')[0]!;
    expect(regionAt([region], region.inside)).toBe(region);
  });
});

describe('fills of a region', () => {
  it('shows them in place of the fills of the layer', () => {
    const { doc, node } = start(halves());
    const painted = paintAt(node(doc), 10, 50, [RED]);
    expect([colourAt(painted, 10, 50), colourAt(painted, 90, 50)]).toEqual(['red', 'blue']);
    const back = paintAt(painted, 10, 50, null);
    expect(back.regionFills).toBeUndefined();
  });

  it('follows rounded corners', () => {
    const { doc, node } = start(square(), { cornerRadius: 40 });
    const painted = paintAt(node(doc), 50, 50, [RED]);
    expect(painted.regionFills).toEqual([{ segments: [0, 1, 2, 3], fills: [RED] }]);
    const [own] = regionPainting(painted)!.own;
    // The corner itself is outside of what is painted.
    expect(regionAt([own!.region], { x: 3, y: 3 })).toBeNull();
    expect(regionAt([own!.region], { x: 50, y: 3 })).not.toBeNull();
    // The radius can change without the colour going.
    expect(colourAt({ ...painted, cornerRadius: 10 }, 50, 50)).toBe('red');
    expect(colourAt({ ...painted, cornerRadius: 0 }, 50, 50)).toBe('red');
  });

  it('follows a path effect, which gives the outline other segments', () => {
    const { doc, node } = start(halves());
    const painted = { ...paintAt(node(doc), 10, 50, [RED]), pathEffects: { simplify: 0.5 } };
    expect(regionPainting(painted)?.own).toHaveLength(1);
  });

  it('goes along when the layer is flipped, with its gradient', () => {
    const { doc, id, node } = start(halves());
    const gradient = { ...gradientPaint('GRADIENT_LINEAR', { r: 1, g: 0, b: 0 }, { r: 0, g: 0, b: 1 }), from: { x: 0, y: 0 }, to: { x: 0.5, y: 0 } };
    const red = patchNode(doc, id, { regionFills: paintAt(node(doc), 10, 50, [RED]).regionFills });
    const flipped = node(flipNodes(red, [id], 'horizontal'));
    expect([colourAt(flipped, 10, 50), colourAt(flipped, 90, 50)]).toEqual(['blue', 'red']);
    const graded = patchNode(doc, id, { regionFills: paintAt(node(doc), 10, 50, [gradient]).regionFills });
    expect(node(flipNodes(graded, [id], 'horizontal')).regionFills![0]!.fills[0]).toMatchObject({ from: { x: 1, y: 0 }, to: { x: 0.5, y: 0 } });
  });

  it('stays with its place when segments come and go', () => {
    const { doc, id, node } = start(halves());
    let now = patchNode(doc, id, { regionFills: paintAt(node(doc), 10, 50, [RED]).regionFills });
    // A point is added to the left side: every number after it changes.
    const left = node(now).network.segments.findIndex((s) => [s.start, s.end].every((v) => node(now).network.vertices[v]!.x === 0));
    now = setNetwork(now, id, splitSegment(node(now).network, left, 0.5).network);
    expect([colourAt(node(now), 10, 50), colourAt(node(now), 90, 50)]).toEqual(['red', 'blue']);
    // A line across cuts both halves in two: each piece keeps the colour of its half.
    const network = node(now).network;
    const n = network.vertices.length;
    const across = addSegment({ vertices: [...network.vertices, { x: 0, y: 30 }, { x: 100, y: 30 }], segments: network.segments }, n, n + 1).network;
    now = setNetwork(now, id, splitAtCrossings(across).network);
    expect(regionsOf(node(now))).toHaveLength(4);
    expect([colourAt(node(now), 10, 10), colourAt(node(now), 10, 90), colourAt(node(now), 90, 10)]).toEqual(['red', 'red', 'blue']);
  });

  it('keeps its place when the layer turns and its box changes at once', () => {
    const { doc, id, node } = start(halves(), { rotation: 30 });
    const now = patchNode(doc, id, { regionFills: paintAt(node(doc), 10, 50, [RED]).regionFills });
    const right = node(now).network.segments.findIndex((s) => [s.start, s.end].every((v) => node(now).network.vertices[v]!.x === 100));
    // The right half opens up: the box shrinks to the left one, if its other sides go too.
    const less = setNetwork(now, id, removeSegments(node(now).network, [right]));
    expect(colourAt(node(less), 10, 50)).toBe('red');
  });

  it('is kept when shapes are made into one', () => {
    const { doc, id, node } = start(halves());
    const painted = patchNode(doc, id, { regionFills: paintAt(node(doc), 10, 50, [RED]).regionFills });
    const other = addLayer(painted, 'RECTANGLE', painted.nodes[id]!.type === 'VECTOR' ? (painted.nodes[id] as VectorNode).parentId : '', { x: 300, y: 0, width: 50, height: 50 });
    const flat = flattenNodes(other.doc, [id, other.id])!;
    expect(colourAt(flat.doc.nodes[flat.id] as VectorNode, 10, 50)).toBe('red');
  });
});

describe('what is painted', () => {
  const { doc, id, node } = start(halves(), { fills: [] });
  const one = paintAt(node(doc), 10, 50, [RED]);

  it('is the painted regions, for clicks, shadows and masks', () => {
    expect(paintsArea(node(doc))).toBe(false);
    expect(paintsArea(one)).toBe(true);
    expect(paintedRegions(one)).toHaveLength(1);
    expect(hitsShape({ ...one, strokes: [RED], strokeWeight: 1 }, { x: 25, y: 50 }, 1)).toBe(true);
    expect(hitsShape({ ...one, strokes: [RED], strokeWeight: 1 }, { x: 75, y: 50 }, 1)).toBe(false);
    expect(fillRuleOf(one)).toBe('evenodd');
    const recorder = new PathRecorder();
    traceLayerPath(recorder, one);
    expect(Math.max(...recorder.segments.map((s) => ('x' in s ? s.x : 0)))).toBe(50);
  });

  it('is written to vector files region by region', () => {
    const filled = patchNode(doc, id, { fills: [BLUE], regionFills: one.regionFills });
    const scene = buildVectorScene(filled, [id], { measurer: {} as never, origin: { x: 0, y: 0 } });
    const items = (scene.items[0] as { items: VectorFill[] }).items;
    expect(items.map((item) => [item.kind, item.paint])).toEqual([['fill', BLUE], ['fill', RED]]);
    expect(Math.min(...items[0]!.path.map((s) => ('x' in s ? s.x : 99)))).toBe(50);
  });

  it('can leave a region empty', () => {
    const empty = { ...paintAt({ ...node(doc), fills: [BLUE] }, 10, 50, []) };
    expect(paintedRegions(empty)).toHaveLength(1);
    expect(colourAt(empty, 10, 50)).toBeNull();
  });
});

describe('in files', () => {
  it('reads the fills of regions, and drops what does not fit the network', () => {
    const { doc, id, node } = start(halves());
    const fills = paintAt(node(doc), 10, 50, [RED]).regionFills!;
    const raw = JSON.parse(JSON.stringify(patchNode(doc, id, { regionFills: fills })));
    expect(node(repairDocument(raw).doc).regionFills).toEqual(fills);
    raw.nodes[id].regionFills = [{ segments: [99], fills: [] }, { segments: 'x' }, null, { segments: [0, 1], fills: [{ type: 'NOPE' }] }, { segments: [1, 0], fills: [RED] }];
    expect(node(repairDocument(raw).doc).regionFills).toEqual([{ segments: [0, 1], fills: [] }]);
    raw.nodes[id].network.segments.push({ start: 77, end: 78 });
    expect(node(repairDocument(raw).doc).regionFills).toBeUndefined();
    expect('regionFills' in createLayer('VECTOR', 'p', 'a0', {})).toBe(false);
  });
});
