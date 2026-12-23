// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addLayer, createComponents, createDocument, createSetFromLayers, getPages, type Document, type FrameNode, type LayerNode, type LayerPatch, type LayerType, type NodeId } from './core';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { drawPixelGrid } from './engine/render/pixelGrid';
import { DEFAULT_PREFERENCES, loadPreferences } from './persistence/prefs';
import { commandForKey, getCommand, runCommand, type AppActions } from './state/commands';
import { createEditorStore } from './state/editorStore';
import { setNudgeAmounts } from './state/nudge';
import { NumberField } from './ui/components/Fields';

afterEach(cleanup);

const app = { cancelInteraction: () => false } as unknown as AppActions;
const at = (x: number, y: number, ctrlKey = false): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey, detail: 1 });

function page() {
  let doc: Document = createDocument('Tools');
  const pageId = getPages(doc)[0]?.id as NodeId;
  const add = (type: LayerType, parentId: NodeId, props: LayerPatch): NodeId => {
    const out = addLayer(doc, type, parentId, props);
    doc = out.doc;
    return out.id;
  };
  const editor = () => {
    const store = createEditorStore(doc);
    store.getState().setCanvasSize({ width: 1000, height: 800 });
    const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
    return { store, controller, get: (id: NodeId) => store.getState().doc.nodes[id] as LayerNode };
  };
  return { pageId, add, editor, doc: () => doc };
}

describe('Ctrl while dragging', () => {
  it('pauses snapping while moving, also when pressed or let go without a move', () => {
    const { pageId, add, editor } = page();
    add('RECTANGLE', pageId, { x: 300, y: 100, width: 100, height: 100 });
    const a = add('RECTANGLE', pageId, { x: 100, y: 100, width: 100, height: 100 });
    const { controller, get } = editor();
    controller.pointerDown(at(150, 150));
    controller.pointerMove(at(245, 153));
    expect(get(a)).toMatchObject({ x: 200, y: 100 });
    controller.setCtrlDown(true);
    expect(get(a)).toMatchObject({ x: 195, y: 103 });
    expect(controller.guides).toEqual([]);
    controller.setCtrlDown(false);
    expect(get(a)).toMatchObject({ x: 200, y: 100 });
    controller.pointerMove(at(244, 154, true));
    controller.pointerUp(at(244, 154, true));
    expect(get(a)).toMatchObject({ x: 194, y: 104 });
  });

  it('pauses it while resizing', () => {
    const { pageId, add, editor } = page();
    add('RECTANGLE', pageId, { x: 300, y: 100, width: 100, height: 100 });
    const a = add('RECTANGLE', pageId, { x: 100, y: 300, width: 100, height: 100 });
    const { store, controller, get } = editor();
    store.getState().setSelection([a]);
    controller.pointerDown(at(200, 400));
    controller.pointerMove(at(297, 450));
    expect(get(a).width).toBe(200);
    controller.pointerMove(at(297, 450, true));
    expect(get(a).width).toBe(197);
    controller.pointerUp(at(297, 450, true));
  });
});

describe('the pixel grid', () => {
  const lines = (zoom: number): number => {
    let count = 0;
    drawPixelGrid({ beginPath: () => undefined, fill: () => undefined, rect: () => count++ } as unknown as CanvasRenderingContext2D, { x: 0.5, y: 0.5, zoom }, { width: 800, height: 400 }, 1);
    return count;
  };

  it('is drawn from 400%, a line for each pixel in view', () => {
    expect(lines(3.99)).toBe(0);
    expect(lines(4)).toBe(200 + 100);
    expect(lines(100)).toBe(8 + 4);
  });

  it("is switched with Shift+', on to begin with and remembered per person", () => {
    const { store } = page().editor();
    expect(store.getState().showPixelGrid).toBe(true);
    const command = commandForKey({ code: 'Quote', shiftKey: true, ctrlKey: false, metaKey: false, altKey: false })!;
    expect(command.id).toBe('view.pixelGrid');
    runCommand(command, { store, app });
    expect(store.getState().showPixelGrid).toBe(false);
    expect(store.getState().undoStack).toHaveLength(0);
    expect(DEFAULT_PREFERENCES.showPixelGrid).toBe(true);
    const storage = { getItem: () => '{"showPixelGrid":false}' } as unknown as Storage;
    expect(loadPreferences(storage).showPixelGrid).toBe(false);
  });
});

describe('several components at once', () => {
  it('makes each layer a component named after it, skipping what cannot be one', () => {
    const { pageId, add, doc } = page();
    const a = add('FRAME', pageId, { name: 'Card', x: 0, y: 0, width: 50, height: 50 });
    const b = add('RECTANGLE', pageId, { name: 'Dot', x: 100, y: 0, width: 50, height: 50 });
    const c = add('FRAME', pageId, { kind: 'SECTION', name: 'S', x: 200, y: 0 });
    const out = createComponents(doc(), [a, b, c])!;
    expect(out.ids.map((id) => [out.doc.nodes[id]?.name, (out.doc.nodes[id] as FrameNode).kind])).toEqual([['Card', 'COMPONENT'], ['Dot', 'COMPONENT']]);
    expect(out.doc.nodes[b]).toMatchObject({ parentId: out.ids[1], x: 0, y: 0 });
    expect((out.doc.nodes[c] as FrameNode).kind).toBe('SECTION');
    expect(createComponents(doc(), [a])).toBeNull();
  });

  it('makes a component set from plain layers and components together', () => {
    const { pageId, add, doc } = page();
    const a = add('FRAME', pageId, { name: 'Card', x: 0, y: 0, width: 50, height: 50, kind: 'COMPONENT' });
    const b = add('RECTANGLE', pageId, { name: 'Dot', x: 100, y: 0, width: 50, height: 50 });
    const out = createSetFromLayers(doc(), [a, b])!;
    expect((out.doc.nodes[out.id] as FrameNode).kind).toBe('COMPONENT_SET');
    const variants = Object.values(out.doc.nodes).filter((node): node is FrameNode => node.type === 'FRAME' && node.parentId === out.id);
    expect(variants.map((node) => node.variantProps['Property 1']).sort()).toEqual(['Card', 'Dot']);
  });

  it('is one undo step each, offered when several layers can become components', () => {
    const { pageId, add, editor } = page();
    const a = add('RECTANGLE', pageId, { x: 0, y: 0 });
    const b = add('RECTANGLE', pageId, { x: 200, y: 0 });
    const { store, get } = editor();
    store.getState().setSelection([a]);
    expect(getCommand('object.createComponents')!.enabled!(store.getState())).toBe(false);
    for (const id of ['object.createComponents', 'object.createSet']) {
      store.getState().setSelection([a, b]);
      expect(runCommand(getCommand(id)!, { store, app })).toBe(true);
      expect(store.getState().selection).toHaveLength(id === 'object.createSet' ? 1 : 2);
      expect(get(a).parentId).not.toBe(pageId);
      store.getState().undo();
      expect(get(a).parentId).toBe(pageId);
    }
  });
});

describe('number fields', () => {
  it('step by the nudge amounts of this device', () => {
    const values: number[] = [];
    render(<NumberField label="Width" value={10} onCommit={(value) => values.push(value)} />);
    const field = screen.getByLabelText('Width');
    fireEvent.focus(field);
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    setNudgeAmounts({ small: 0.1, big: 8 });
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    fireEvent.keyDown(field, { key: 'ArrowDown', shiftKey: true });
    setNudgeAmounts({ small: 1, big: 10 });
    expect(values).toEqual([11, 11.1, 11.2, 3.2]);
  });
});
