import { describe, expect, it } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  compileSchema,
  createDocument,
  decodeBinarySchema,
  flipNodes,
  getChildIds,
  gradientPaint,
  isLayer,
  readBlobStyles,
  readFig,
  readZip,
  regionAt,
  regionPainting,
  regionsOf,
  sha256Hex,
  solidPaint,
  splitRegionFills,
  withRegionFills,
  patchNode,
  writeFig,
  type Document,
  type FigEnvironment,
  type LayerNode,
  type LayerPatch,
  type LayerType,
  type LineNode,
  type Paint,
  type VectorNetwork,
  type VectorNode,
} from './core';

/** Vectors in `.fig` files (src/core/fig/figVectors.ts): arrowheads, ends, corners, and areas with fills of their own. */
const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array };
const fs = (await import('node:fs' as string)) as { readFileSync(path: string): Uint8Array };
const env: FigEnvironment = { inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)), deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)), sha256Hex, measurer: approximateMeasurer };

const BLUE = solidPaint({ r: 0, g: 0, b: 1 });
const RED = solidPaint({ r: 1, g: 0, b: 0 });
const BLACK = solidPaint({ r: 0, g: 0, b: 0 });

function one(type: LayerType, props: LayerPatch): { doc: Document; id: string } {
  const doc = createDocument('x');
  const page = Object.values(doc.nodes).find((node) => node.type === 'PAGE')!.id;
  return addLayer(doc, type, page, { x: 10, y: 20, width: 100, height: 100, name: 'It', fills: [], strokes: [BLACK], strokeWeight: 4, ...props });
}
async function again<T extends LayerNode>(doc: Document): Promise<T> {
  const read = await readFig((await writeFig(doc, {}, env)).bytes, 'again', env);
  return Object.values(read.doc.nodes).find((node) => isLayer(node) && node.name === 'It') as T;
}
/** A box with a line down its middle: two areas that share a side. */
const lines = (points: [number, number][], pairs: [number, number][]): VectorNetwork => ({
  vertices: points.map(([x, y]) => ({ x, y })),
  segments: pairs.map(([start, end]) => ({ start, end, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } })),
});
const halves = (): VectorNetwork =>
  lines(
    [[0, 0], [50, 0], [100, 0], [100, 100], [50, 100], [0, 100]],
    [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [1, 4]],
  );

describe('ends and corners of strokes', () => {
  it('keeps arrowheads the same at both ends', async () => {
    for (const arrow of ['LINE', 'TRIANGLE', 'TRIANGLE_REVERSED', 'CIRCLE', 'DIAMOND'] as const) {
      const { doc } = one('LINE', { height: 0, startArrow: arrow, endArrow: arrow });
      expect(await again<LineNode>(doc)).toMatchObject({ type: 'LINE', startArrow: arrow, endArrow: arrow, width: 100 });
    }
  });

  it('keeps ends that differ, of lines and of open paths', async () => {
    const line = one('LINE', { height: 0, startCap: 'ROUND', endArrow: 'TRIANGLE' });
    const read = await again<LineNode>(line.doc);
    expect(read).toMatchObject({ type: 'LINE', startCap: 'ROUND', startArrow: 'NONE', endArrow: 'TRIANGLE' });
    const path = one('VECTOR', { network: lines([[0, 0], [100, 0], [100, 100]], [[0, 1], [1, 2]]), startArrow: 'CIRCLE', endCap: 'SQUARE' });
    expect(await again<VectorNode>(path.doc)).toMatchObject({ startArrow: 'CIRCLE', endArrow: 'NONE', endCap: 'SQUARE' });
  });

  it('keeps how sharp corners may be, and the ends of dashes', async () => {
    const { doc } = one('RECTANGLE', { strokeMiterAngle: 45, dashPattern: [0, 8], dashCap: 'ROUND' });
    const read = await again<LayerNode>(doc);
    expect(read.strokeMiterAngle).toBeCloseTo(45);
    expect(read.dashCap).toBe('ROUND');
    expect(await again<LayerNode>(one('RECTANGLE', {}).doc)).not.toHaveProperty('strokeMiterAngle');
  });
});

describe('areas with fills of their own', () => {
  const coloured = (fills: Paint[] = [RED]): { doc: Document; id: string } => {
    const { doc, id } = one('VECTOR', { network: halves(), fills: [BLUE], cornerRadius: 12 });
    const node = doc.nodes[id] as VectorNode;
    const right = regionAt(regionsOf(node), { x: 75, y: 50 })!;
    return { doc: patchNode(doc, id, { regionFills: withRegionFills(node, right, fills) }), id };
  };
  const at = (node: VectorNode, x: number) => {
    const region = regionAt(regionsOf(node), { x, y: 50 })!;
    return regionPainting(node)?.own.find((each) => each.region === region)?.fills ?? null;
  };

  it('are written as styles of the regions, all of which are listed', async () => {
    const entries = await readZip((await writeFig(coloured().doc, {}, env)).bytes, env.inflateRaw);
    const canvas = entries.find((entry) => entry.name === 'canvas.fig')!.bytes;
    const view = new DataView(canvas.buffer, canvas.byteOffset, canvas.byteLength);
    const first = view.getUint32(12, true);
    const schema = decodeBinarySchema(new Uint8Array(zlib.inflateRawSync(canvas.subarray(16, 16 + first))));
    const message = compileSchema(schema).decode('Message', new Uint8Array(zlib.inflateRawSync(canvas.subarray(20 + first)))) as never as { nodeChanges: { name: string; vectorData: { styleOverrideTable: object[] } }[]; blobs: { bytes: Uint8Array }[] };
    expect(message.nodeChanges.find((change) => change.name === 'It')!.vectorData.styleOverrideTable).toMatchObject([{ styleID: 1, fillPaints: [{ type: 'SOLID', color: { r: 1 } }] }]);
    const { regions } = readBlobStyles(message.blobs[0]!.bytes);
    expect(regions.map((region) => region.style).sort()).toEqual([0, 1]);
    expect(regions.every((region) => region.rule === 'NONZERO' && region.loops[0]!.length === 4)).toBe(true);
  });

  it('come back the same, with rounded corners, and empty areas stay empty', async () => {
    const read = await again<VectorNode>(coloured().doc);
    expect(read.cornerRadius).toBe(12);
    expect(at(read, 75)).toMatchObject([{ color: { r: 1, g: 0, b: 0 } }]);
    expect(at(read, 25)).toBeNull();
    expect(at(await again<VectorNode>(coloured([]).doc), 75)).toEqual([]);
  });

  it('come back the same when their outline has a gap', async () => {
    // Two boxes side by side that do not touch, each open on one side.
    const network = lines(
      [[0, 0], [40, 0], [40, 100], [0, 100], [60, 0], [100, 0], [100, 100], [60, 100]],
      [[0, 1], [1, 2], [2, 3], [4, 5], [5, 6], [6, 7]],
    );
    const { doc, id } = one('VECTOR', { network, fills: [BLUE] });
    const node = doc.nodes[id] as VectorNode;
    const red = patchNode(doc, id, { regionFills: withRegionFills(node, regionAt(regionsOf(node), { x: 75, y: 50 })!, [RED]) });
    const read = await again<VectorNode>(red);
    expect(at(read, 75)).toMatchObject([{ color: { r: 1, g: 0, b: 0 } }]);
    expect(at(read, 25)).toBeNull();
  });

  it('turn over with a layer that is flipped', () => {
    const gradient = { ...gradientPaint('GRADIENT_LINEAR', { r: 1, g: 0, b: 0 }, { r: 0, g: 0, b: 1 }), from: { x: 0, y: 0 }, to: { x: 1, y: 0.25 } };
    const { doc, id } = coloured([gradient]);
    const flipped = flipNodes(doc, [id], 'horizontal').nodes[id] as VectorNode;
    expect(at(flipped, 25)).toMatchObject([{ type: 'GRADIENT_LINEAR', from: { x: 1 }, to: { x: 0 } }]);
    expect(at(flipped, 75)).toBeNull();
  });

  it('are read from a drawing made in Figma', async () => {
    const read = await readFig(new Uint8Array(fs.readFileSync('fixtures/fig/circle-text.fig')), 'circle', env);
    const icon = Object.values(read.doc.nodes).find((node) => node.type === 'VECTOR' && node.network.segments.length > 1000) as VectorNode;
    const painting = regionPainting(icon)!;
    const colours = new Set(painting.own.flatMap((each) => each.fills.map((fill) => JSON.stringify(fill))));
    expect(painting.own.length).toBeGreaterThan(20);
    expect(colours.size).toBeGreaterThan(1);
    const back = await readFig((await writeFig(read.doc, {}, env)).bytes, 'again', env);
    const same = Object.values(back.doc.nodes).find((node) => node.type === 'VECTOR' && node.network.segments.length > 1000) as VectorNode;
    expect(same.regionFills?.length).toBe(icon.regionFills?.length);
  });

  it('become a group of shapes for formats with one fill for each shape', () => {
    const { doc, id } = coloured();
    const out = splitRegionFills(doc);
    expect(out.nodes[id]).toMatchObject({ type: 'GROUP', name: 'It', x: 10, y: 20, width: 100 });
    const parts = getChildIds(out, id).map((child) => out.nodes[child] as VectorNode);
    expect(parts.map((part) => [part.name, Math.round(part.x), Math.round(part.width)])).toEqual([['Area', 0, 50], ['Area', 50, 50], ['Stroke', 0, 100]]);
    expect(parts[1]!.fills).toEqual([RED]);
    const plain = one('RECTANGLE', {});
    expect(splitRegionFills(plain.doc)).toBe(plain.doc);
  });
});
