import { describe, expect, it } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  createDocument,
  getPages,
  getWorldBounds,
  hitTestDeepest,
  patchNode,
  repairDocument,
  strokeOutline,
  type Document,
  type NodeId,
  type Point,
  type TextNode,
  type VectorNetwork,
  type VectorNode,
} from './core';
import { BUILT_IN_BRUSHES, brushPolygons, brushReach, cleanBrush, seededRandom, strokeBrushOf } from './core/vector/brushes';
import { glyphEdges, hitsTextOnPath, pathLayout, textPathLayout } from './core/text/textOnPath';
import { attachTextToPath, detachTextFromPath, textPathPair } from './core/ops/textPath';
import { applyShapeBuilder, buildRegions, regionAt, shapeBuilderSession } from './core/ops/shapeBuilder';
import { applyRepeat, expandRepeats, repeatMatrices } from './core/ops/repeat';
import { cleanRepeat, cleanTextPath } from './core/document/validateDraw';
import { applyToPoint } from './core/math/matrix';
import { pointInNetworkFill } from './core/vector/network';
import { buildVectorScene } from './engine/export/vector';
import { exportSvg } from './engine/export/svg';
import { exportPdf } from './engine/export/pdf';
import { getRenderBounds } from './engine/render/scene';
import { pointInPolygon } from './engine/input/lasso';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { rotationOriginFor, setRotationOrigin } from './engine/input/rotationOrigin';
import { commandForKey, getCommand, runCommand, type AppActions } from './state/commands';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { setCurrentBrush } from './state/drawSettings';

const line = (points: readonly Point[]): VectorNetwork => ({
  vertices: points.map((p) => ({ ...p })),
  segments: points.slice(1).map((_, i) => ({ start: i, end: i + 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } })),
});
const straight = line([
  { x: 0, y: 0 },
  { x: 200, y: 0 },
]);

function page(doc: Document): NodeId {
  return (getPages(doc)[0] as { id: NodeId }).id;
}

function vectorDoc(network: VectorNetwork, props: Record<string, unknown> = {}): { doc: Document; id: NodeId } {
  const doc = createDocument('Draw');
  const made = addLayer(doc, 'VECTOR', page(doc), { x: 0, y: 0, width: 200, height: 1, network, strokeWeight: 10, ...props } as never);
  return made;
}

describe('brushes', () => {
  it('has original stretch and scatter brushes', () => {
    expect(BUILT_IN_BRUSHES.filter((b) => b.kind === 'STRETCH').length).toBeGreaterThanOrEqual(4);
    expect(BUILT_IN_BRUSHES.filter((b) => b.kind === 'SCATTER').length).toBeGreaterThanOrEqual(4);
    expect(new Set(BUILT_IN_BRUSHES.map((b) => b.id)).size).toBe(BUILT_IN_BRUSHES.length);
  });

  it('cleans brush settings: unknown ids dropped, numbers clamped', () => {
    expect(cleanBrush({ id: 'nope' })).toBeNull();
    expect(cleanBrush(null)).toBeNull();
    expect(cleanBrush({ id: 'dots', size: 1000, spacing: 0, jitter: 3, angle: 45, rotate: false, seed: 7.4 })).toEqual({ id: 'dots', size: 50, spacing: 0.1, jitter: 1, angle: 45, rotate: false, seed: 7 });
  });

  it('stretches a stretch brush along the path, one polygon per strand, within the weight', () => {
    const polygons = brushPolygons(straight, 10, { id: 'ink' });
    expect(polygons).toHaveLength(1);
    const ys = (polygons[0] as Point[]).map((p) => p.y);
    expect(Math.max(...ys)).toBeLessThanOrEqual(5.01);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-5.01);
    // Tapered at the start: thin there, full in the middle.
    const nearStart = (polygons[0] as Point[]).filter((p) => p.x < 1).map((p) => Math.abs(p.y));
    expect(Math.max(...nearStart)).toBeLessThan(1);
    expect(brushPolygons(straight, 10, { id: 'dry' })).toHaveLength(5);
  });

  it('follows pen pressure through the width profile', () => {
    const thin = brushPolygons(straight, 10, { id: 'marker' }, [
      { position: 0, width: 0.2 },
      { position: 1, width: 0.2 },
    ]);
    expect(Math.max(...(thin[0] as Point[]).map((p) => Math.abs(p.y)))).toBeLessThan(1.1);
  });

  it('scatters stamps at the spacing, the same way every time for a seed', () => {
    const a = brushPolygons(straight, 10, { id: 'dots', size: 1, spacing: 2, jitter: 0 });
    // A 200-unit path, stamps 10 wide every 20 units: 11 of them, ends included.
    expect(a).toHaveLength(11);
    const centre = (poly: Point[]): Point => ({ x: poly.reduce((s, p) => s + p.x, 0) / poly.length, y: poly.reduce((s, p) => s + p.y, 0) / poly.length });
    expect(centre(a[0] as Point[]).x).toBeCloseTo(0, 5);
    expect(centre(a[10] as Point[]).x).toBeCloseTo(200, 5);
    const j1 = brushPolygons(straight, 10, { id: 'stars', jitter: 1, seed: 3 });
    const j2 = brushPolygons(straight, 10, { id: 'stars', jitter: 1, seed: 3 });
    const j3 = brushPolygons(straight, 10, { id: 'stars', jitter: 1, seed: 4 });
    expect(j1).toEqual(j2);
    expect(j1).not.toEqual(j3);
    expect(seededRandom(1)()).toBeGreaterThanOrEqual(0);
    expect(brushReach({ id: 'leaves' }, null)).toBeGreaterThan(1);
  });

  it('is a stroke property: validated, painted, outlined and exported as paths', () => {
    const { doc, id } = vectorDoc(straight, { strokeBrush: { id: 'ribbon' } });
    const node = doc.nodes[id] as VectorNode;
    expect(strokeBrushOf(node)).toEqual({ id: 'ribbon' });
    const repaired = repairDocument(JSON.parse(JSON.stringify({ ...doc, nodes: { ...doc.nodes, [id]: { ...node, strokeBrush: { id: 'ribbon', size: -4 } } } })));
    expect((repaired.doc.nodes[id] as VectorNode).strokeBrush).toEqual({ id: 'ribbon', size: 0.05 });
    const bad = repairDocument(JSON.parse(JSON.stringify({ ...doc, nodes: { ...doc.nodes, [id]: { ...node, strokeBrush: { id: 'x' } } } })));
    expect((bad.doc.nodes[id] as VectorNode).strokeBrush).toBeUndefined();
    // Outline stroke flattens the brush to a filled shape.
    const outline = strokeOutline(node);
    expect(outline?.segments.length).toBeGreaterThan(4);
    // The path itself is untouched (still editable).
    expect(node.network).toEqual(straight);
    // The render bounds reach as far as the brush.
    expect(getRenderBounds(doc, id).height).toBeGreaterThanOrEqual(10);
    const scene = buildVectorScene(doc, [id], { measurer: approximateMeasurer, origin: { x: -10, y: -10 } });
    const { svg } = exportSvg(scene, { width: 220, height: 30 });
    expect(svg).toContain('<path');
    expect(svg).not.toContain('stroke-width="10"');
  });

  it('the Brush tool (B) draws an editable path with the chosen brush', () => {
    const { store, controller, app } = editor();
    runCommand(commandForKey({ code: 'KeyB', shiftKey: false, ctrlKey: false, altKey: false, metaKey: false } as never)!, { store, app } as never);
    expect(store.getState().tool).toBe('brush');
    setCurrentBrush({ id: 'leaves' }, 8);
    controller.pointerDown(ptr(100, 100));
    for (let i = 1; i <= 40; i++) controller.pointerMove(ptr(100 + i * 5, 100 + Math.sin(i / 5) * 30));
    controller.pointerUp(ptr(300, 100));
    const vectors = Object.values(store.getState().doc.nodes).filter((n): n is VectorNode => n.type === 'VECTOR');
    expect(vectors).toHaveLength(1);
    expect(vectors[0]?.strokeBrush).toEqual({ id: 'leaves' });
    expect(vectors[0]?.strokeWeight).toBe(8);
    expect(store.getState().undoStack.at(-1)?.label).toBe('Draw with brush');
    store.getState().undo();
    expect(Object.values(store.getState().doc.nodes).some((n) => n.type === 'VECTOR')).toBe(false);
  });
});

const ptr = (x: number, y: number, extra: Partial<PointerInput> = {}): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1, ...extra });

function editor(doc: Document = createDocument('Draw')): { store: EditorStore; controller: InteractionController; app: AppActions } {
  const store = createEditorStore(doc);
  store.getState().setCanvasSize({ width: 800, height: 600 });
  const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
  const app: AppActions = {
    cancelInteraction: () => controller.cancel(),
    openShortcuts: () => undefined,
    saveNow: () => undefined,
    saveAs: () => undefined,
    placeImage: () => undefined,
    goHome: () => undefined,
  };
  return { store, controller, app };
}

describe('text on a path', () => {
  it('places glyphs along the path, with offset, alignment and side', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ];
    const start = pathLayout(points, false, { pathId: 'p' }, 40, 10);
    expect(start?.place(0, 10, 10)).toEqual({ x: 0, y: 0, angle: 0 });
    // A second line sits below the first (away from the path on the glyphs' downward side).
    expect(start?.place(0, 10, 30)?.y).toBeCloseTo(20);
    const centred = pathLayout(points, false, { pathId: 'p', align: 'CENTER' }, 40, 10);
    expect(centred?.place(0, 10, 10)?.x).toBeCloseTo(30);
    const end = pathLayout(points, false, { pathId: 'p', align: 'END' }, 40, 10);
    expect(end?.place(30, 10, 10)?.x).toBeCloseTo(90);
    const offset = pathLayout(points, false, { pathId: 'p', offset: 0.5 }, 40, 10);
    expect(offset?.place(0, 10, 10)?.x).toBeCloseTo(50);
    // Below: the path is followed the other way, so glyphs read upside down on the other side.
    const below = pathLayout(points, false, { pathId: 'p', side: 'BELOW' }, 40, 10);
    const glyph = below?.place(0, 10, 10);
    expect(glyph?.x).toBeCloseTo(100);
    expect(Math.abs(glyph?.angle ?? 0)).toBeCloseTo(Math.PI);
    // Off the end of an open path a glyph is not drawn; on a closed one it wraps round.
    expect(start?.place(96, 10, 10)).toBeNull();
    const ring = pathLayout([...points, { x: 100, y: 100 }, { x: 0, y: 100 }, { x: 0, y: 0 }], true, { pathId: 'p' }, 0, 0);
    expect(ring?.place(400, 0, 0)?.x).toBeCloseTo(0);
    // Turning a corner, the glyph turns with the path.
    expect(ring?.place(150, 0, 0)?.angle).toBeCloseTo(Math.PI / 2);
    expect(glyphEdges('ab', 5, (prefix) => prefix.length * 10)).toEqual([
      { char: 'a', x: 5, advance: 10 },
      { char: 'b', x: 15, advance: 10 },
    ]);
  });

  function textOnPathDoc() {
    let doc = createDocument('Text path');
    const pageId = page(doc);
    const path = addLayer(doc, 'VECTOR', pageId, { x: 100, y: 100, width: 300, height: 1, network: line([{ x: 0, y: 0 }, { x: 300, y: 0 }]) } as never);
    doc = path.doc;
    const text = addLayer(doc, 'TEXT', pageId, { x: 600, y: 600, characters: 'Hello path', fontSize: 20 } as never);
    return { doc: text.doc, textId: text.id, pathId: path.id };
  }

  it('attaches and detaches, keeps the path editable, and hit tests along the path', () => {
    const { doc, textId, pathId } = textOnPathDoc();
    expect(textPathPair(doc, [textId, pathId])).toEqual({ textId, pathId });
    expect(textPathPair(doc, [textId])).toBeNull();
    const on = attachTextToPath(doc, textId, pathId, { offset: 0.1 });
    const text = on.nodes[textId] as TextNode;
    expect(text.textPath).toEqual({ pathId, offset: 0.1 });
    // Clicking on the path (where the glyphs are) finds the text; its old box does not.
    expect(hitTestDeepest(on, page(on), { x: 150, y: 95 }, 1)).toBe(textId);
    expect(hitTestDeepest(on, page(on), { x: 610, y: 610 }, 1)).not.toBe(textId);
    expect(hitsTextOnPath(on, text, { x: 0, y: 0 }, 0)).not.toBeNull();
    // Editing the path moves the text with it.
    const layout = textPathLayout(on, text, [{ width: 100, baseline: 20 }]);
    expect(layout?.points[0]).toEqual({ x: 100 - 600, y: 100 - 600 });
    const moved = patchNode(on, pathId, { y: 300 });
    expect(textPathLayout(moved, moved.nodes[textId] as TextNode, [{ width: 100, baseline: 20 }])?.points[0]?.y).toBeCloseTo(-300);
    // Render bounds cover the path, not the text's box.
    const bounds = getRenderBounds(on, textId);
    expect(bounds.x).toBeLessThan(110);
    const off = detachTextFromPath(on, textId);
    expect((off.nodes[textId] as TextNode).textPath).toBeUndefined();
    expect(getWorldBounds(off, textId).x).toBe(600);
  });

  it('is validated and written to SVG as textPath and to PDF with turned glyphs', async () => {
    const { doc, textId, pathId } = textOnPathDoc();
    const on = attachTextToPath(doc, textId, pathId, { align: 'CENTER', side: 'BELOW' });
    expect(cleanTextPath({ pathId: 'x', offset: 4, side: 'BELOW', align: 'MIDDLE' })).toEqual({ pathId: 'x', offset: 1, side: 'BELOW' });
    expect(cleanTextPath({ offset: 1 })).toBeNull();
    const repaired = repairDocument(JSON.parse(JSON.stringify(on)));
    expect((repaired.doc.nodes[textId] as TextNode).textPath).toEqual({ pathId, side: 'BELOW', align: 'CENTER' });
    const scene = buildVectorScene(on, { pageId: page(on) }, { measurer: approximateMeasurer, origin: { x: 0, y: 0 } });
    const { svg } = exportSvg(scene, { width: 800, height: 800 });
    expect(svg).toMatch(/<textPath href="#textpath\d+" startOffset="[\d.]+">/);
    expect(svg).toContain('Hello path');
    // Upright text along a horizontal line flipped below: the path runs right to left.
    expect(svg).toMatch(/<path id="textpath\d+" d="M-200 -500 L-500 -500"\/>/);
    const { bytes } = await exportPdf([{ width: 800, height: 800, scene }], { measurer: approximateMeasurer });
    const pdf = new TextDecoder('latin1').decode(bytes);
    // Glyphs turned half a turn: cos = -1.
    expect(pdf).toMatch(/-1 0 0 1 -?[\d.]+ -?[\d.]+ Tm \(H\) Tj/);
  });
});

function overlapping(): { doc: Document; a: NodeId; b: NodeId } {
  let doc = createDocument('Builder');
  const pageId = page(doc);
  const a = addLayer(doc, 'RECTANGLE', pageId, { x: 0, y: 0, width: 100, height: 100 } as never);
  doc = a.doc;
  const b = addLayer(doc, 'RECTANGLE', pageId, { x: 50, y: 0, width: 100, height: 100 } as never);
  return { doc: b.doc, a: a.id, b: b.id };
}

describe('shape builder', () => {
  it('cuts overlapping shapes into regions', () => {
    const { doc, a, b } = overlapping();
    const session = shapeBuilderSession(doc, [a, b]);
    expect(session?.regions.map((r) => r.mask).sort()).toEqual([1, 2, 3]);
    expect(session && regionAt(session, { x: 25, y: 50 })).toBe(session?.regions.findIndex((r) => r.mask === 1));
    expect(session && session.regions[regionAt(session, { x: 75, y: 50 })]?.mask).toBe(3);
    expect(session && regionAt(session, { x: 500, y: 50 })).toBe(-1);
    expect(shapeBuilderSession(doc, [a])).toBeNull();
    expect(buildRegions([])).toEqual([]);
  });

  it('merges picked regions into one shape and cuts them from the others', () => {
    const { doc, a, b } = overlapping();
    const session = shapeBuilderSession(doc, [a, b])!;
    const left = session.regions.findIndex((r) => r.mask === 1);
    const middle = session.regions.findIndex((r) => r.mask === 3);
    const out = applyShapeBuilder(doc, session, [left, middle], false)!;
    // A is used up; B keeps its right part; the merged shape covers 0..100.
    expect(out.doc.nodes[a]).toBeUndefined();
    const merged = out.doc.nodes[out.ids[0] as NodeId] as VectorNode;
    expect(getWorldBounds(out.doc, merged.id)).toMatchObject({ x: 0, y: 0, width: 100, height: 100 });
    const rest = out.doc.nodes[b] as VectorNode;
    expect(rest.type).toBe('VECTOR');
    expect(getWorldBounds(out.doc, b)).toMatchObject({ x: 100, width: 50 });
  });

  it('removes regions with Alt, and every action is one undo step through the tool', () => {
    const { doc, a, b } = overlapping();
    const { store, controller } = editor(doc);
    store.getState().setSelection([a, b]);
    store.getState().setTool('shapeBuilder');
    controller.pointerMove(ptr(75, 50));
    expect(controller.vectorOverlay()?.draw?.regions?.length).toBeGreaterThan(0);
    controller.pointerDown(ptr(75, 50, { altKey: true }));
    controller.pointerUp(ptr(75, 50, { altKey: true }));
    const after = store.getState().doc;
    expect(getWorldBounds(after, a)).toMatchObject({ x: 0, width: 50 });
    expect(getWorldBounds(after, b)).toMatchObject({ x: 100, width: 50 });
    expect(store.getState().undoStack.at(-1)?.label).toBe('Shape builder: remove');
    store.getState().undo();
    expect(store.getState().doc.nodes[a]?.type).toBe('RECTANGLE');
    // A drag across regions merges them all.
    store.getState().setSelection([a, b]);
    controller.pointerDown(ptr(25, 50));
    controller.pointerMove(ptr(75, 50));
    controller.pointerMove(ptr(125, 50));
    controller.pointerUp(ptr(125, 50));
    const vectors = Object.values(store.getState().doc.nodes).filter((n) => n.type === 'VECTOR' || n.type === 'RECTANGLE');
    expect(vectors).toHaveLength(1);
    expect(getWorldBounds(store.getState().doc, (vectors[0] as VectorNode).id)).toMatchObject({ x: 0, width: 150 });
    expect(commandForKey({ code: 'KeyM', shiftKey: true, ctrlKey: false, altKey: false, metaKey: false } as never)?.id).toBe('tool.shapeBuilder');
  });
});

describe('lasso and rotation origin', () => {
  it('lasso picks points inside a freehand shape (Alt-drag while editing points)', () => {
    expect(
      pointInPolygon(
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 0, y: 10 },
        ],
        { x: 2, y: 2 },
      ),
    ).toBe(true);
    expect(pointInPolygon([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }], { x: 8, y: 8 })).toBe(false);
    const { doc, id } = vectorDoc(
      line([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 200, y: 0 },
      ]),
      { x: 100, y: 100, width: 200, height: 0 },
    );
    const { store, controller } = editor(doc);
    store.getState().setSelection([id]);
    store.getState().setVectorEdit({ id, vertices: [] });
    controller.pointerDown(ptr(90, 80, { altKey: true }));
    for (const p of [
      { x: 250, y: 80 },
      { x: 250, y: 120 },
      { x: 90, y: 120 },
    ])
      controller.pointerMove(ptr(p.x, p.y, { altKey: true }));
    expect(controller.vectorOverlay()?.draw?.lasso?.length).toBeGreaterThan(2);
    controller.pointerUp(ptr(90, 120));
    expect([...(store.getState().vectorEdit?.vertices ?? [])].sort()).toEqual([0, 1]);
  });

  it('rotates about a placed rotation origin', () => {
    let doc = createDocument('Rotate');
    const made = addLayer(doc, 'RECTANGLE', page(doc), { x: 100, y: 100, width: 100, height: 100 } as never);
    doc = made.doc;
    const { store, controller } = editor(doc);
    store.getState().setSelection([made.id]);
    // Ctrl+Alt-drag places the origin at the rectangle's top-left corner.
    controller.pointerDown(ptr(150, 150, { ctrlKey: true, altKey: true }));
    controller.pointerMove(ptr(100, 100, { ctrlKey: true, altKey: true }));
    controller.pointerUp(ptr(100, 100));
    expect(rotationOriginFor([made.id])).toEqual({ x: 100, y: 100 });
    expect(store.getState().doc).toBe(doc);
    expect(controller.vectorOverlay()?.draw?.origin).toEqual({ x: 100, y: 100 });
    expect(getCommand('object.resetRotationOrigin')?.enabled?.(store.getState())).toBe(true);
    setRotationOrigin([made.id], null);
    expect(rotationOriginFor([made.id])).toBeNull();
  });
});

describe('repeat', () => {
  function repeated(repeat: object): { doc: Document; id: NodeId } {
    const doc = createDocument('Repeat');
    return addLayer(doc, 'RECTANGLE', page(doc), { x: 0, y: 0, width: 20, height: 10, repeat } as never);
  }

  it('makes live linear and radial copies', () => {
    const { doc, id } = repeated({ kind: 'LINEAR', count: 4, dx: 30, dy: 5 });
    const node = doc.nodes[id] as VectorNode;
    const ms = repeatMatrices(node as never, node.repeat!);
    expect(ms).toHaveLength(3);
    expect(applyToPoint(ms[2]!, { x: 0, y: 0 })).toEqual({ x: 90, y: 15 });
    const expanded = expandRepeats(doc);
    expect(Object.keys(expanded.nodes).length).toBe(Object.keys(doc.nodes).length + 3);
    expect(expandRepeats(doc)).toBe(expanded);
    expect(getWorldBounds(expanded, `${id}~r3`)).toMatchObject({ x: 90, y: 15 });
    expect(getRenderBounds(doc, id).width).toBeGreaterThanOrEqual(110);
    // Radial: 4 copies around a centre 50 above, each turned a quarter more.
    const radial = repeated({ kind: 'RADIAL', count: 4, cx: 0, cy: -50 });
    const out = expandRepeats(radial.doc);
    expect(out.nodes[`${radial.id}~r1`]).toMatchObject({ rotation: 90 });
    const c1 = getWorldBounds(out, `${radial.id}~r2`);
    expect(c1.y + c1.height / 2).toBeCloseTo(-95);
    const upright = expandRepeats(repeated({ kind: 'RADIAL', count: 4, cy: -50, rotateCopies: false }).doc);
    expect(Object.values(upright.nodes).filter((n) => 'rotation' in n && (n as { rotation: number }).rotation !== 0)).toHaveLength(0);
  });

  it('is validated, exported as copies, and can be flattened into layers', () => {
    expect(cleanRepeat({ kind: 'LINEAR', count: 1 })).toBeNull();
    expect(cleanRepeat({ kind: 'SPIRAL', count: 3 })).toBeNull();
    expect(cleanRepeat({ kind: 'RADIAL', count: 9000.4, angle: 180, rotateCopies: false })).toEqual({ kind: 'RADIAL', count: 500, angle: 180, rotateCopies: false });
    const { doc, id } = repeated({ kind: 'LINEAR', count: 3, dx: 40 });
    const repaired = repairDocument(JSON.parse(JSON.stringify(doc)));
    expect(repaired.doc.nodes[id]).toMatchObject({ repeat: { kind: 'LINEAR', count: 3, dx: 40 } });
    const scene = buildVectorScene(doc, { pageId: page(doc) }, { measurer: approximateMeasurer, origin: { x: 0, y: 0 } });
    const { svg } = exportSvg(scene, { width: 200, height: 50 });
    expect(svg.match(/<path /g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    const flat = applyRepeat(doc, id)!;
    expect(flat.ids).toHaveLength(3);
    expect(flat.doc.nodes[id]).not.toHaveProperty('repeat', expect.anything());
    expect(getWorldBounds(flat.doc, flat.ids[2]!)).toMatchObject({ x: 80, y: 0 });
    const { store, app } = editor(doc);
    store.getState().setSelection([id]);
    runCommand(getCommand('object.flattenRepeat')!, { store, app } as never);
    expect(store.getState().selection).toHaveLength(3);
    store.getState().undo();
    expect(store.getState().doc.nodes[id]).toMatchObject({ repeat: { count: 3 } });
  });

  it('copies are painted from the same layer, so a change shows in all of them', () => {
    const { doc, id } = repeated({ kind: 'LINEAR', count: 2, dx: 50 });
    const changed = patchNode(doc, id, { width: 30 });
    expect((expandRepeats(changed).nodes[`${id}~r1`] as { width: number }).width).toBe(30);
    expect(pointInNetworkFill({ vertices: [], segments: [] }, { x: 0, y: 0 }, 'NONZERO')).toBe(false);
  });
});
