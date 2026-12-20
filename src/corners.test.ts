import { describe, expect, it } from 'vitest';
import { addLayer, createDocument, flattenNodes, getWorldMatrix, applyToPoint, shapeNetwork, repairDocument, type Document, type LayerNode, type NodeId } from './core';
import { roundCorner, roundNetworkCorners, roundedPolygonNetwork, smoothingAt, boxPoints, IOS_SMOOTHING } from './core/vector/corners';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { dragRadiusHandle, radiusHandles } from './engine/input/radiusHandles';
import { traceLayerPath } from './engine/render/paint';
import { createEditorStore } from './state/editorStore';
import { worldToScreen } from './engine/viewport';

function withLayer(type: 'STAR' | 'POLYGON' | 'RECTANGLE' | 'VECTOR', props: Record<string, unknown>): { doc: Document; id: NodeId } {
  const doc = createDocument('T');
  const page = Object.values(doc.nodes).find((n) => n.type === 'PAGE')!.id;
  return addLayer(doc, type, page, props as never);
}

function recorder() {
  const calls: string[] = [];
  const ctx = new Proxy({}, { get: (_t, name: string) => (..._args: unknown[]) => void calls.push(name) });
  return { ctx: ctx as unknown as Parameters<typeof traceLayerPath>[0], calls };
}

describe('corner rounding geometry', () => {
  it('rounds a right angle with a circular arc of the given radius', () => {
    const c = roundCorner({ x: 0, y: 100 }, { x: 0, y: 0 }, { x: 100, y: 0 }, 10, 0, 50, 50)!;
    expect(c.from.y).toBeCloseTo(10);
    expect(c.to.x).toBeCloseTo(10);
    // Circular quarter arc: handles 0.5523·r from the tangent points.
    expect(10 - c.c1.y).toBeCloseTo(10 * 0.5523, 2);
  });

  it('smoothing cuts further back and pulls the handles in (squircle)', () => {
    const plain = roundCorner({ x: 0, y: 100 }, { x: 0, y: 0 }, { x: 100, y: 0 }, 10, 0, 50, 50)!;
    const smooth = roundCorner({ x: 0, y: 100 }, { x: 0, y: 0 }, { x: 100, y: 0 }, 10, IOS_SMOOTHING, 50, 50)!;
    expect(smooth.from.y).toBeCloseTo(16);
    expect(smooth.c1.y).toBeLessThan(plain.c1.y);
  });

  it('clamps the radius to half of each edge', () => {
    const c = roundCorner({ x: 0, y: 10 }, { x: 0, y: 0 }, { x: 10, y: 0 }, 100, 0, 5, 5)!;
    expect(c.from.y).toBeCloseTo(5);
  });

  it('per-corner smoothing', () => {
    expect(smoothingAt([0, 0.5, 1, 0.2], 2)).toBe(1);
    expect(smoothingAt(0.6, 3)).toBe(0.6);
    expect(smoothingAt(undefined, 0)).toBe(0);
  });

  it('a rounded polygon network is closed, with a curve per corner', () => {
    const net = roundedPolygonNetwork(boxPoints(100, 50), [10, 10, 10, 10], 0);
    expect(net.vertices.length).toBe(8);
    expect(net.segments.length).toBe(8);
    expect(net.segments.filter((s) => s.tangentStart.x !== 0 || s.tangentStart.y !== 0).length).toBe(4);
  });

  it('rounds the straight corners of a network, with per-point radii', () => {
    const network = {
      vertices: [{ x: 0, y: 0 }, { x: 100, y: 0, cornerRadius: 20 }, { x: 100, y: 100 }],
      segments: [
        { start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
        { start: 1, end: 2, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
      ],
    };
    const out = roundNetworkCorners(network, 0, 0);
    expect(out.vertices.length).toBe(4);
    expect(out.vertices[1]).toMatchObject({ x: 80, y: 0 });
    // Open-path end points have one segment and stay sharp.
    expect(out.vertices[0]).toEqual({ x: 0, y: 0 });
  });
});

describe('corner radius on polygons, stars and vectors', () => {
  it('a star with a radius draws curves and flattens to a rounded outline', () => {
    const { doc, id } = withLayer('STAR', { width: 100, height: 100, cornerRadius: 6 });
    const star = doc.nodes[id] as LayerNode;
    const { ctx, calls } = recorder();
    traceLayerPath(ctx, star);
    expect(calls.filter((c) => c === 'bezierCurveTo').length).toBe(10);
    const network = shapeNetwork(star)!;
    expect(network.segments.length).toBe(20);
    const flat = flattenNodes(doc, [id])!;
    expect((flat.doc.nodes[id] as { network: { segments: unknown[] } }).network.segments.length).toBe(20);
  });

  it('a smoothed rectangle draws squircle curves', () => {
    const { doc, id } = withLayer('RECTANGLE', { width: 100, height: 100, cornerRadius: 20, cornerSmoothing: 0.6 });
    const { ctx, calls } = recorder();
    traceLayerPath(ctx, doc.nodes[id] as LayerNode);
    expect(calls.filter((c) => c === 'bezierCurveTo').length).toBe(4);
    expect(calls).not.toContain('arcTo');
  });

  it('validation keeps the new optional fields and drops bad ones', () => {
    const { doc, id } = withLayer('POLYGON', { width: 100, height: 100 });
    const raw = JSON.parse(JSON.stringify(doc));
    raw.nodes[id].cornerRadius = 8;
    raw.nodes[id].cornerSmoothing = [0.2, 2, -1];
    const ok = repairDocument(raw).doc;
    const node = ok.nodes[id] as LayerNode & { cornerRadius?: number; cornerSmoothing?: number[] };
    expect(node.cornerRadius).toBe(8);
    expect(node.cornerSmoothing).toEqual([0.2, 1, 0]);
    raw.nodes[id].cornerRadius = 'big';
    raw.nodes[id].cornerSmoothing = undefined;
    const again = repairDocument(raw).doc.nodes[id] as LayerNode & { cornerRadius?: number; cornerSmoothing?: number };
    expect(again.cornerRadius).toBeUndefined();
    expect('cornerSmoothing' in again).toBe(false);
  });
});

describe('on-canvas radius handles', () => {
  it('dragging a rectangle’s corner dot sets the radius; with Alt only that corner', () => {
    const { doc, id } = withLayer('RECTANGLE', { x: 0, y: 0, width: 200, height: 100 });
    expect(dragRadiusHandle(doc, id, 0, { x: 30, y: 30 }, false)).toEqual({ cornerRadius: 30, cornerRadii: null });
    expect(dragRadiusHandle(doc, id, 2, { x: 180, y: 80 }, true)).toEqual({ cornerRadii: [0, 0, 20, 0] });
  });

  it('a drag on the canvas rounds the corners as one undo step', () => {
    const { doc, id } = withLayer('RECTANGLE', { x: 100, y: 100, width: 200, height: 200 });
    const store = createEditorStore(doc);
    store.getState().setCanvasSize({ width: 1000, height: 800 });
    store.getState().setSelection([id]);
    const shown = radiusHandles(store.getState().doc, [id], store.getState().viewport)!;
    const tl = shown.points[0]!.screen;
    const target = worldToScreen(store.getState().viewport, applyToPoint(getWorldMatrix(doc, id), { x: 40, y: 40 }));
    const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
    const p = (x: number, y: number): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1 });
    controller.pointerDown(p(tl.x, tl.y));
    controller.pointerMove(p(target.x, target.y));
    controller.pointerUp(p(target.x, target.y));
    expect((store.getState().doc.nodes[id] as { cornerRadius: number }).cornerRadius).toBe(40);
    store.getState().undo();
    expect((store.getState().doc.nodes[id] as { cornerRadius: number }).cornerRadius).toBe(0);
  });

  it('a star’s dot moves its corners’ radius', () => {
    const { doc, id } = withLayer('STAR', { x: 0, y: 0, width: 100, height: 100 });
    expect(dragRadiusHandle(doc, id, 0, { x: 50, y: 10 }, false)).toEqual({ cornerRadius: 10 });
  });
});
