import { describe, expect, it } from 'vitest';
import { addLayer, createDocument, networkBounds, repairDocument, selectionTargetAt, shapeNetwork, type Document, type LayerNode, type NodeId, type VectorNode } from './core';
import { displayNetworkOf, offsetNetwork, simplifyNetwork } from './core/vector/pathEffects';
import { roundedPolygonNetwork, boxPoints } from './core/vector/corners';
import { luminanceToAlpha, maskComposite, maskTypeOf } from './engine/render/maskModes';
import { pageMasks } from './engine/render/maskOutlines';
import { getRenderBounds } from './engine/render/scene';
import { getCommand, runCommand, type AppActions } from './state/commands';
import { createEditorStore } from './state/editorStore';

const square = {
  vertices: [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ],
  segments: [0, 1, 2, 3].map((i) => ({ start: i, end: (i + 1) % 4, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } })),
};

function page(doc: Document): NodeId {
  return Object.values(doc.nodes).find((n) => n.type === 'PAGE')!.id;
}

describe('mask types', () => {
  it('luminance turns brightness into coverage', () => {
    const data = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 128]);
    luminanceToAlpha(data);
    expect([data[3], data[7], data[11]]).toEqual([255, 0, 128]);
  });

  it('reads the type and inversion, and validation keeps them', () => {
    let doc = createDocument('T');
    const out = addLayer(doc, 'RECTANGLE', page(doc), { isMask: true } as never);
    doc = out.doc;
    const raw = JSON.parse(JSON.stringify(doc));
    raw.nodes[out.id].maskType = 'LUMINANCE';
    raw.nodes[out.id].maskInverted = true;
    const node = repairDocument(raw).doc.nodes[out.id] as LayerNode;
    expect(maskTypeOf(node)).toBe('LUMINANCE');
    expect(maskComposite(node)).toBe('destination-out');
    raw.nodes[out.id].maskType = 'BOGUS';
    expect(maskTypeOf(repairDocument(raw).doc.nodes[out.id] as LayerNode)).toBe('ALPHA');
  });

  it('mask outlines: the view lists masks and makes them clickable', () => {
    let doc = createDocument('T');
    const mask = addLayer(doc, 'RECTANGLE', page(doc), { x: 0, y: 0, width: 100, height: 100, isMask: true } as never);
    doc = mask.doc;
    const above = addLayer(doc, 'RECTANGLE', page(doc), { x: 20, y: 20, width: 60, height: 60 } as never);
    doc = above.doc;
    expect(pageMasks(doc, page(doc))).toEqual([mask.id]);
    // Normally the masked layer is picked; masks are not.
    expect(selectionTargetAt(doc, page(doc), { x: 50, y: 50 }, [])).toBe(above.id);
    const store = createEditorStore(doc);
    runCommand(getCommand('view.maskOutlines')!, { store, app: {} as AppActions });
    expect(store.getState().showMaskOutlines).toBe(true);
    // The mask's own outline can be clicked.
    expect(selectionTargetAt(doc, page(doc), { x: 5, y: 50 }, [], { tolerance: 2, masks: true })).toBe(mask.id);
    expect(selectionTargetAt(doc, page(doc), { x: 5, y: 50 }, [], { tolerance: 2 })).toBeNull();
  });
});

describe('live path effects', () => {
  it('offset grows and shrinks a closed shape', () => {
    const grown = networkBounds(offsetNetwork(square, 10))!;
    // Within a unit (the outline is fitted with curves).
    expect(Math.abs(grown.x + 10)).toBeLessThan(1.5);
    expect(Math.abs(grown.width - 120)).toBeLessThan(3);
    const shrunk = networkBounds(offsetNetwork(square, -10))!;
    expect(shrunk.x).toBeCloseTo(10, 0);
    expect(shrunk.width).toBeCloseTo(80, 0);
  });

  it('simplify reduces many points to few curves', () => {
    const circleish = roundedPolygonNetwork(
      Array.from({ length: 64 }, (_, i) => ({ x: 50 + 50 * Math.cos((i / 64) * Math.PI * 2), y: 50 + 50 * Math.sin((i / 64) * Math.PI * 2) })),
      [],
      0,
    );
    expect(circleish.segments.length).toBe(64);
    const simple = simplifyNetwork(circleish, 1);
    expect(simple.segments.length).toBeLessThan(16);
    const b = networkBounds(simple)!;
    expect(b.width).toBeCloseTo(100, -1);
  });

  it('is live on a vector layer: shown and exported, but the points stay; render bounds reach out', () => {
    let doc = createDocument('T');
    const out = addLayer(doc, 'VECTOR', page(doc), { x: 0, y: 0, width: 100, height: 100, network: square, pathEffects: { offset: 8 } } as never);
    doc = out.doc;
    const node = doc.nodes[out.id] as VectorNode;
    expect(node.network.vertices.length).toBe(4);
    expect(Math.abs(networkBounds(displayNetworkOf(node))!.width - 116)).toBeLessThan(3);
    expect(Math.abs(networkBounds(shapeNetwork(node)!)!.width - 116)).toBeLessThan(3);
    expect(getRenderBounds(doc, out.id).width).toBeGreaterThanOrEqual(116);
    const raw = JSON.parse(JSON.stringify(doc));
    raw.nodes[out.id].pathEffects = { offset: 'x', simplify: 2 };
    expect((repairDocument(raw).doc.nodes[out.id] as VectorNode).pathEffects).toEqual({ simplify: 2 });
  });

  it('a box of a rounded network is unchanged by a zero offset', () => {
    const net = roundedPolygonNetwork(boxPoints(10, 10), [2, 2, 2, 2], 0);
    expect(offsetNetwork(net, 0)).toBe(net);
  });
});
