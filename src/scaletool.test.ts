import { describe, expect, it } from 'vitest';
import { addLayer, createDocument, rescaleNodes, setLayerBox, type Document, type LayerNode, type NodeId } from './core';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { commandForKey, runCommand, type AppActions } from './state/commands';
import { createEditorStore } from './state/editorStore';

const stroke = { type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1, visible: true, blendMode: 'NORMAL' };
const shadow = { type: 'DROP_SHADOW', visible: true, color: { r: 0, g: 0, b: 0, a: 0.5 }, offsetX: 2, offsetY: 4, radius: 8, spread: 1, blendMode: 'NORMAL', showShadowBehindNode: false };

function scene(): { doc: Document; page: NodeId; frame: NodeId; rect: NodeId; text: NodeId } {
  let doc = createDocument('T');
  const page = Object.values(doc.nodes).find((n) => n.type === 'PAGE')!.id;
  const add = (type: 'FRAME' | 'RECTANGLE' | 'TEXT', parent: NodeId, props: Record<string, unknown>): NodeId => {
    const out = addLayer(doc, type, parent, props as never);
    doc = out.doc;
    return out.id;
  };
  const frame = add('FRAME', page, { x: 100, y: 100, width: 200, height: 200 });
  const rect = add('RECTANGLE', frame, {
    x: 20,
    y: 20,
    width: 100,
    height: 50,
    strokes: [stroke],
    strokeWeight: 2,
    cornerRadius: 6,
    effects: [shadow],
    dashPattern: [4, 2],
    constraints: { horizontal: 'MAX', vertical: 'MAX' },
  });
  const text = add('TEXT', frame, { x: 10, y: 150, width: 80, height: 20, characters: 'Hi', fontSize: 16, letterSpacing: 1 });
  return { doc, page, frame, rect, text };
}

const get = (doc: Document, id: NodeId) => doc.nodes[id] as LayerNode & Record<string, unknown>;

describe('rescaleNodes (the Scale tool)', () => {
  it('scales the box, strokes, radii, dashes, effects, text and children', () => {
    const s = scene();
    const doc = rescaleNodes(s.doc, [s.frame], 2);
    expect([get(doc, s.frame).width, get(doc, s.frame).x]).toEqual([400, 100]);
    const rect = get(doc, s.rect);
    expect([rect.x, rect.y, rect.width, rect.height]).toEqual([40, 40, 200, 100]);
    expect(rect.strokeWeight).toBe(4);
    expect(rect.cornerRadius).toBe(12);
    expect(rect.dashPattern).toEqual([8, 4]);
    expect(rect.effects[0]).toMatchObject({ offsetX: 4, offsetY: 8, radius: 16, spread: 2 });
    const text = get(doc, s.text);
    expect([text.fontSize, text.letterSpacing]).toEqual([32, 2]);
  });

  it('K picks the Scale tool, and dragging a corner scales proportionally', () => {
    const s = scene();
    const store = createEditorStore(s.doc);
    store.getState().setCanvasSize({ width: 1000, height: 800 });
    const app = { cancelInteraction: () => false } as unknown as AppActions;
    runCommand(commandForKey({ code: 'KeyK', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false })!, { store, app });
    expect(store.getState().tool).toBe('scale');
    store.getState().setSelection([s.frame]);
    const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
    const p = (x: number, y: number): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1 });
    // Bottom-right corner of the frame, dragged out by 200 horizontally (and less vertically: aspect is kept).
    controller.pointerDown(p(300, 300));
    controller.pointerMove(p(400, 320));
    controller.pointerMove(p(500, 340));
    controller.pointerUp(p(500, 340));
    const doc = store.getState().doc;
    expect(get(doc, s.frame).width).toBeCloseTo(400);
    expect(get(doc, s.frame).height).toBeCloseTo(400);
    expect(get(doc, s.rect).strokeWeight).toBeCloseTo(4);
    expect(get(doc, s.text).fontSize).toBeCloseTo(32);
  });
});

describe('Ctrl while resizing a frame', () => {
  it('ignores the children’s constraints', () => {
    const s = scene();
    const normal = setLayerBox(s.doc, s.frame, { width: 300 });
    expect(get(normal, s.rect).x).toBe(120); // MAX constraint follows the right edge
    const ignored = setLayerBox(s.doc, s.frame, { width: 300 }, { ignoreConstraints: true });
    expect(get(ignored, s.rect).x).toBe(20);
    // Resized from the left, the children stay put on the canvas.
    const fromLeft = setLayerBox(s.doc, s.frame, { x: 50, width: 250 }, { ignoreConstraints: true });
    expect(get(fromLeft, s.rect).x).toBe(70);
  });

  it('with Ctrl held on the canvas', () => {
    const s = scene();
    const store = createEditorStore(s.doc);
    store.getState().setCanvasSize({ width: 1000, height: 800 });
    store.getState().setSelection([s.frame]);
    const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
    const p = (x: number, y: number): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: true, detail: 1 });
    controller.pointerDown(p(300, 300));
    controller.pointerMove(p(350, 300));
    controller.pointerMove(p(400, 300));
    controller.pointerUp(p(400, 300));
    expect(get(store.getState().doc, s.frame).width).toBe(300);
    expect(get(store.getState().doc, s.rect).x).toBe(20);
  });
});
