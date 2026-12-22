import { describe, expect, it } from 'vitest';
import {
  createLayer,
  dashPolyline,
  endCapOf,
  hasOwnEnds,
  miterAngleOfLimit,
  miterLimitOf,
  miterLimitOfAngle,
  mirrorInPlace,
  networkBounds,
  NetworkBuilder,
  outlineStrokes,
  polygonNetwork,
  solidPaint,
  strokeCapOf,
  strokeOutline,
  strokePolygons,
  readSvg,
  repairDocument,
  approximateMeasurer,
  addLayer,
  createDocument,
  pathEnds,
  type LayerNode,
  type LayerPatch,
  type LayerType,
  type Rect,
  type VectorNode,
} from './core';
import { copyProperties, pasteProperties } from './core/ops/pasteSpecial';
import { parseDashPattern, strokeStyleOf, strokeStylePatch } from './ui/panels/StrokeStyleFields';
import { PathRecorder } from './engine/export/vector';
import { strokeIsFilled, traceVariableStroke } from './engine/render/variableStroke';
import { getRenderBounds } from './engine/render/scene';

const BLACK = solidPaint({ r: 0, g: 0, b: 0 });
const layer = (type: LayerType, props: LayerPatch): LayerNode => createLayer(type, 'p', 'a0', { strokes: [BLACK], ...props });
const line = (props: LayerPatch): LayerNode => layer('LINE', { width: 100, height: 0, strokeWeight: 10, ...props });
const spread = (node: LayerNode): Rect => networkBounds(polygonNetwork(strokePolygons(node)?.polygons ?? [])) as Rect;

/** A corner of 90, and one of about 20 degrees at (100, 10). */
const spike = new NetworkBuilder().moveTo(0, 0).lineTo(100, 10).lineTo(0, 20).close().build();

describe('miter angle', () => {
  it('is the angle a miter limit stands for', () => {
    expect(miterLimitOf(line({}))).toBe(10);
    expect(miterLimitOfAngle(28.955)).toBeCloseTo(4, 3);
    expect(miterAngleOfLimit(4)).toBeCloseTo(28.955, 3);
    expect(miterLimitOfAngle(180)).toBe(1);
  });

  it('cuts off corners sharper than it, in the outline as on the canvas', () => {
    const shape = (strokeMiterAngle?: number): LayerNode => layer('VECTOR', { network: spike, width: 100, height: 20, strokeWeight: 4, strokeAlign: 'CENTER', ...(strokeMiterAngle === undefined ? {} : { strokeMiterAngle }) });
    const reach = (node: LayerNode): number => {
      const box = networkBounds(strokeOutline(node)!) as Rect;
      return box.x + box.width;
    };
    // The tip has an angle of about 11.4 degrees: just below what a limit of 10 lets through.
    expect(reach(shape())).toBeLessThan(103);
    expect(reach(shape(10))).toBeGreaterThan(115);
    expect(reach(shape(30))).toBeLessThan(103);
  });

  it('is kept when a drawing says so', () => {
    const svg = (limit: string): LayerNode => {
      const out = readSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><path d="M0 0L50 10L0 20Z" stroke="#000" ${limit}/></svg>`, approximateMeasurer);
      return out.layers[0]!.props as LayerNode;
    };
    expect(svg('stroke-miterlimit="4"').strokeMiterAngle).toBeCloseTo(28.955, 3);
    expect('strokeMiterAngle' in svg('stroke-miterlimit="10"')).toBe(false);
  });
});

describe('ends of a stroke', () => {
  it('each end follows the stroke until it has one of its own', () => {
    expect(endCapOf(line({ strokeCap: 'ROUND' }), 'start')).toBe('ROUND');
    expect(hasOwnEnds(line({ strokeCap: 'ROUND', startCap: 'ROUND' }))).toBe(false);
    expect(hasOwnEnds(line({ startCap: 'ROUND' }))).toBe(true);
    const ring = layer('VECTOR', { network: spike, startCap: 'ROUND' });
    expect(hasOwnEnds(ring)).toBe(false);
  });

  it('draws a round start and a square end on one line', () => {
    const box = spread(line({ startCap: 'ROUND', endCap: 'SQUARE' }));
    expect(box.x).toBeCloseTo(-5, 1);
    expect(box.x + box.width).toBeCloseTo(105, 3);
    const flat = spread(line({ startCap: 'ROUND' }));
    expect(flat.x + flat.width).toBeCloseTo(100, 6);
  });

  it('is filled as one shape by the canvas and the exporters, arrowheads included', () => {
    const node = line({ startCap: 'ROUND', endArrow: 'TRIANGLE' });
    expect(strokeIsFilled(node)).toBe(true);
    const recorder = new PathRecorder();
    const rules: string[] = [];
    expect(traceVariableStroke(recorder, node, (rule) => rules.push(rule))).toBe(true);
    expect(rules).toEqual(['nonzero']);
    // The line and the head.
    expect(recorder.segments.filter((s) => s.op === 'Z')).toHaveLength(2);
    expect(traceVariableStroke(recorder, line({}), () => undefined)).toBe(false);
  });

  it('runs every piece the same way round, so that none cancels another', () => {
    const area = (points: readonly { x: number; y: number }[]): number => points.reduce((sum, p, i) => sum + p.x * points[(i + 1) % points.length]!.y - points[(i + 1) % points.length]!.x * p.y, 0);
    const node = line({ startArrow: 'TRIANGLE_REVERSED', endArrow: 'CIRCLE', dashPattern: [10, 5] });
    const signs = strokePolygons(node)!.polygons.map((polygon) => Math.sign(area(polygon)));
    expect(new Set(signs).size).toBe(1);
    expect(signs.length).toBeGreaterThan(5);
  });

  it('keeps the ends with their ends when a line is flipped, and takes them along when it is outlined or converted', () => {
    const doc = createDocument('x');
    const page = Object.values(doc.nodes).find((node) => node.type === 'PAGE')!;
    const added = addLayer(doc, 'LINE', page.id, { width: 100, strokeWeight: 10, strokes: [BLACK], startCap: 'ROUND' });
    const flipped = mirrorInPlace(added.doc, [added.id], 'horizontal').nodes[added.id] as LayerNode & { startCap?: string; endCap?: string };
    expect(flipped.startCap).toBeUndefined();
    expect(flipped.endCap).toBe('ROUND');
    const outlined = outlineStrokes(added.doc, [added.id]);
    const box = networkBounds((Object.values(outlined!.doc.nodes).find((node) => node.type === 'VECTOR') as VectorNode).network) as Rect;
    expect(box.width).toBeCloseTo(105, 1);
  });

  it('puts the flat side of a reversed triangle at the end', () => {
    const node = line({ strokeWeight: 2, endArrow: 'TRIANGLE_REVERSED', strokeCap: 'ROUND' });
    const box = spread(node);
    expect(box.x + box.width).toBeCloseTo(100, 6);
    expect(box.height).toBeCloseTo(10, 6);
  });

  it('puts arrowheads where the drawn path ends, rounded corners or not', () => {
    const elbow = new NetworkBuilder().moveTo(0, 0).lineTo(50, 0).lineTo(50, 50).build();
    const node = layer('VECTOR', { network: elbow, width: 50, height: 50, cornerRadius: 10, strokeWeight: 2, startArrow: 'TRIANGLE' });
    expect(node.type === 'VECTOR' && pathEnds(node).length).toBe(2);
    // The stroke stops short of the head's tip: with the corner rounded too.
    const start = strokePolygons(node)!.polygons[0]!;
    expect(Math.min(...start.map((p) => p.x))).toBeGreaterThan(5);
  });
});

describe('dashes', () => {
  it('makes dots of dashes of no length', () => {
    const node = line({ dashPattern: [0, 20], dashCap: 'ROUND' });
    expect(strokeCapOf(node)).toBe('ROUND');
    expect(strokeStyleOf(node)).toBe('DOTTED');
    const dots = strokePolygons(node)!.polygons;
    expect(dots.length).toBeGreaterThanOrEqual(5);
    const box = networkBounds(polygonNetwork([dots[1]!])) as Rect;
    expect(box.width).toBeCloseTo(10, 1);
    expect(box.x + box.width / 2).toBeCloseTo(20, 3);
  });

  it('turns square dots the way the path runs', () => {
    const slope = [{ x: 0, y: 0 }, { x: 100, y: 100 }];
    const dot = dashPolyline(slope, false, [0, 20])[1]!.points;
    expect(dot).toHaveLength(2);
    expect(dot[1]!.x - dot[0]!.x).toBeCloseTo(dot[1]!.y - dot[0]!.y, 12);
  });

  it('gives the ends of dashes their own shape, apart from the ends of the stroke', () => {
    const node = line({ strokeCap: 'ROUND', dashCap: 'NONE', dashPattern: [20, 20], startCap: 'ROUND' });
    const first = networkBounds(polygonNetwork([strokePolygons(node)!.polygons[0]!])) as Rect;
    expect(first.x).toBeCloseTo(-5, 1);
    expect(first.x + first.width).toBeCloseTo(20, 6);
  });

  it('reads a typed pattern', () => {
    expect(parseDashPattern('10 5, 2 5')).toEqual([10, 5, 2, 5]);
    expect(parseDashPattern('')).toEqual([]);
    expect(parseDashPattern('0 0')).toEqual([]);
    expect(parseDashPattern('10 x')).toBeNull();
    expect(parseDashPattern('-1 2')).toBeNull();
  });

  it('goes from one style to another', () => {
    const solid = line({ strokeWeight: 2 });
    const dotted = { ...solid, ...strokeStylePatch(solid, 'DOTTED') } as LayerNode;
    expect(strokeStyleOf(dotted)).toBe('DOTTED');
    const dashed = { ...dotted, ...strokeStylePatch(dotted, 'DASHED') } as LayerNode;
    expect(strokeStyleOf(dashed)).toBe('DASHED');
    expect(dashed.dashCap).toBeUndefined();
    const custom = { ...dashed, ...strokeStylePatch(dashed, 'CUSTOM') } as LayerNode;
    expect(strokeStyleOf(custom)).toBe('CUSTOM');
    expect(strokeStylePatch(custom, 'CUSTOM')).toEqual({});
    expect(strokeStyleOf({ ...custom, ...strokeStylePatch(custom, 'SOLID') } as LayerNode)).toBe('SOLID');
  });
});

describe('in files', () => {
  it('reads the new settings back, and leaves out what makes no sense', () => {
    const doc = createDocument('x');
    const page = Object.values(doc.nodes).find((node) => node.type === 'PAGE')!;
    const added = addLayer(doc, 'LINE', page.id, { width: 100, strokes: [BLACK], startCap: 'ROUND', endArrow: 'TRIANGLE_REVERSED', dashCap: 'SQUARE', strokeMiterAngle: 30 });
    const read = repairDocument(JSON.parse(JSON.stringify(added.doc)));
    expect(read.doc.nodes[added.id]).toMatchObject({ startCap: 'ROUND', endArrow: 'TRIANGLE_REVERSED', dashCap: 'SQUARE', strokeMiterAngle: 30 });
    const raw = JSON.parse(JSON.stringify(added.doc));
    Object.assign(raw.nodes[added.id], { startCap: 'WAVY', dashCap: 3, strokeMiterAngle: 'x' });
    const cleaned = repairDocument(raw).doc.nodes[added.id]!;
    for (const key of ['startCap', 'dashCap', 'strokeMiterAngle']) expect(key in cleaned).toBe(false);
  });

  it('copies them with the look of a layer, and takes them away with a look that has none', () => {
    const doc = createDocument('x');
    const page = Object.values(doc.nodes).find((node) => node.type === 'PAGE')!;
    const a = addLayer(doc, 'RECTANGLE', page.id, { strokeMiterAngle: 45 });
    const b = addLayer(a.doc, 'RECTANGLE', page.id, {});
    const there = pasteProperties(b.doc, [b.id], copyProperties(a.doc.nodes[a.id] as LayerNode));
    expect((there.nodes[b.id] as LayerNode).strokeMiterAngle).toBe(45);
    const back = pasteProperties(b.doc, [a.id], copyProperties(b.doc.nodes[b.id] as LayerNode));
    expect((back.nodes[a.id] as LayerNode).strokeMiterAngle).toBeUndefined();
  });

  it('counts a long point in what a layer covers', () => {
    const doc = createDocument('x');
    const page = Object.values(doc.nodes).find((node) => node.type === 'PAGE')!;
    const added = addLayer(doc, 'VECTOR', page.id, { network: spike, width: 100, height: 20, strokeWeight: 4, strokes: [BLACK], strokeAlign: 'CENTER', strokeMiterAngle: 2 });
    expect(getRenderBounds(added.doc, added.id).width).toBeGreaterThan(300);
  });
});
