import { describe, expect, it } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  cleanProfile,
  createDocument,
  getPages,
  NetworkBuilder,
  networkBounds,
  patchNode,
  profileFromPressure,
  repairDocument,
  solidPaint,
  strokeOutline,
  variableStrokePolygons,
  widthAt,
  WIDTH_PROFILES,
  type NodeId,
  type VectorNode,
} from './core';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { exportSvg } from './engine/export/svg';
import { buildVectorScene } from './engine/export/vector';
import { getRenderBounds, renderScene } from './engine/render/scene';
import { createEditorStore } from './state/editorStore';
import { profileName } from './ui/panels/WidthProfileField';

function line(): { doc: ReturnType<typeof createDocument>; id: NodeId; pageId: NodeId } {
  const doc = createDocument('W');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const path = new NetworkBuilder();
  path.moveTo(0, 0);
  path.lineTo(100, 0);
  const out = addLayer(doc, 'VECTOR', pageId, { x: 0, y: 0, network: path.build(), strokeWeight: 10, strokes: [solidPaint({ r: 0, g: 0, b: 0 })], fills: [], strokeCap: 'NONE' } as never);
  return { doc: out.doc, id: out.id, pageId };
}

describe('width profiles', () => {
  it('eases between points and is kept in bounds', () => {
    const taper = WIDTH_PROFILES['Taper end']!;
    expect(widthAt(taper, 0)).toBe(1);
    expect(widthAt(taper, 1)).toBe(0);
    expect(widthAt(taper, 0.5)).toBeCloseTo(0.5);
    expect(cleanProfile([{ position: 2, width: -1 }, { position: 0, width: 50 }])).toEqual([
      { position: 0, width: 20 },
      { position: 1, width: 0 },
    ]);
    expect(cleanProfile([{ position: 0, width: 1 }])).toBeNull();
    expect(cleanProfile('nope')).toBeNull();
  });

  it('outlines a tapered stroke, wide at the start and a point at the end', () => {
    const { doc, id } = line();
    const node = patchNode(doc, id, { strokeWidthProfile: WIDTH_PROFILES['Taper end'] }).nodes[id] as VectorNode;
    const runs = variableStrokePolygons(node.network, node.strokeWeight, node.strokeWidthProfile!, 'NONE');
    expect(runs).toHaveLength(1);
    const polygon = runs[0]!.polygons[0]!;
    const ys = polygon.filter((p) => Math.abs(p.x) < 1e-6).map((p) => p.y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(10);
    const end = polygon.filter((p) => Math.abs(p.x - 100) < 1e-6).map((p) => p.y);
    expect(Math.max(...end) - Math.min(...end)).toBeCloseTo(0);
    // Outline stroke follows the profile.
    const outline = strokeOutline(node)!;
    const bounds = networkBounds(outline)!;
    expect(bounds.height).toBeCloseTo(10, 0);
    expect(bounds.width).toBeCloseTo(100, 0);
  });

  it('turns pen pressure into a profile, and ignores a mouse', () => {
    const points = Array.from({ length: 11 }, (_, i) => ({ x: i * 10, y: 0 }));
    expect(profileFromPressure(points, points.map(() => 0.5))).toBeNull();
    const profile = profileFromPressure(points, points.map((_, i) => 0.1 + i * 0.08))!;
    expect(profile[0]).toEqual({ position: 0, width: 0.2 });
    expect(profile.at(-1)!.position).toBe(1);
    expect(profile.at(-1)!.width).toBeCloseTo(1.8);
  });

  it('survives saving and loading, and a bad profile is dropped', () => {
    const { doc, id } = line();
    const withProfile = patchNode(doc, id, { strokeWidthProfile: WIDTH_PROFILES.Bulge });
    const repaired = repairDocument(JSON.parse(JSON.stringify(withProfile))).doc;
    expect((repaired.nodes[id] as VectorNode).strokeWidthProfile).toEqual(WIDTH_PROFILES.Bulge);
    const raw = JSON.parse(JSON.stringify(withProfile));
    raw.nodes[id].strokeWidthProfile = 42;
    expect((repairDocument(raw).doc.nodes[id] as VectorNode).strokeWidthProfile).toBeUndefined();
  });

  it('is painted as a filled shape on the canvas and in SVG, with bounds that reach its widest point', () => {
    const { doc, id, pageId } = line();
    const bulge = patchNode(doc, id, { strokeWidthProfile: WIDTH_PROFILES.Bulge });
    expect(getRenderBounds(bulge, id).height).toBeGreaterThanOrEqual(16 - 1e-6);
    const calls: string[] = [];
    const target: Record<string, unknown> = {};
    const ctx = new Proxy(target, {
      get: (obj, prop: string) => (prop in obj ? obj[prop] : () => calls.push(prop)),
      set: (obj, prop: string, value) => ((obj[prop] = value), true),
    }) as unknown as CanvasRenderingContext2D;
    renderScene(ctx, bulge, pageId, { size: { width: 300, height: 200 }, dpr: 1, viewport: { x: -50, y: -50, zoom: 1 } });
    expect(calls).toContain('fill');
    expect(calls).not.toContain('stroke');
    const scene = buildVectorScene(bulge, [id], { measurer: approximateMeasurer, origin: { x: 0, y: -10 } });
    const { svg } = exportSvg(scene, { width: 100, height: 20 });
    expect(svg).not.toContain('stroke-width');
    expect(svg).toContain('fill="#000000"');
  });

  it('names presets, and calls anything else custom', () => {
    expect(profileName(null)).toBe('Uniform');
    expect(profileName(WIDTH_PROFILES['Taper both'])).toBe('Taper both');
    expect(profileName([{ position: 0, width: 0.3 }, { position: 1, width: 1 }])).toBe('Custom');
  });

  it('records pen pressure with the Pencil', () => {
    const store = createEditorStore(createDocument('P'));
    store.getState().setCanvasSize({ width: 800, height: 600 });
    const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
    store.getState().setTool('pencil');
    const p = (x: number, pressure?: number): PointerInput => ({ x, y: 200, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1, pressure });
    controller.pointerDown(p(100, 0.1));
    for (let x = 110; x <= 300; x += 10) controller.pointerMove(p(x, 0.1 + (x - 100) / 300));
    controller.pointerUp(p(300, 0.8));
    const id = store.getState().selection[0] as NodeId;
    const node = store.getState().doc.nodes[id] as VectorNode;
    expect(node.type).toBe('VECTOR');
    expect(node.strokeWidthProfile?.length).toBeGreaterThan(2);
    expect(node.strokeWidthProfile![0]!.width).toBeLessThan(node.strokeWidthProfile!.at(-1)!.width);
    // A mouse draws an even line.
    store.getState().setTool('pencil');
    controller.pointerDown(p(100));
    for (let x = 110; x <= 300; x += 10) controller.pointerMove({ ...p(x), y: 300 });
    controller.pointerUp({ ...p(300), y: 300 });
    const plain = store.getState().doc.nodes[store.getState().selection[0] as NodeId] as VectorNode;
    expect(plain.strokeWidthProfile).toBeUndefined();
  });
});
