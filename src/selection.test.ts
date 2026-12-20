import { describe, expect, it } from 'vitest';
import {
  addLayer,
  createDocument,
  deepNodesInRect,
  invertSelection,
  layersAtPoint,
  selectAllWithSame,
  selectChildren,
  selectParents,
  selectSibling,
  type Document,
  type NodeId,
} from './core';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { commandForKey, getCommand, runCommand, type AppActions } from './state/commands';
import { createEditorStore } from './state/editorStore';
import { layerMenu } from './ui/editor/menus';

const red = { type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1, visible: true, blendMode: 'NORMAL' };
const blue = { type: 'SOLID', color: { r: 0, g: 0, b: 1 }, opacity: 1, visible: true, blendMode: 'NORMAL' };

function scene(): { doc: Document; page: NodeId; frame: NodeId; a: NodeId; b: NodeId; c: NodeId; top: NodeId } {
  let doc = createDocument('T');
  const page = Object.values(doc.nodes).find((n) => n.type === 'PAGE')!.id;
  const add = (type: 'FRAME' | 'RECTANGLE' | 'ELLIPSE', parent: NodeId, props: Record<string, unknown>): NodeId => {
    const out = addLayer(doc, type, parent, props as never);
    doc = out.doc;
    return out.id;
  };
  const frame = add('FRAME', page, { x: 0, y: 0, width: 400, height: 400, fills: [] });
  const a = add('RECTANGLE', frame, { x: 10, y: 10, width: 50, height: 50, fills: [red] });
  const b = add('ELLIPSE', frame, { x: 100, y: 10, width: 50, height: 50, fills: [blue] });
  const c = add('RECTANGLE', frame, { x: 200, y: 10, width: 50, height: 50, fills: [red] });
  const top = add('RECTANGLE', page, { x: 600, y: 0, width: 50, height: 50, fills: [red] });
  return { doc, page, frame, a, b, c, top };
}

describe('selection helpers', () => {
  it('selects all with the same fill across the page, and the same type', () => {
    const s = scene();
    expect(selectAllWithSame(s.doc, s.page, [s.a], 'fill').sort()).toEqual([s.a, s.c, s.top].sort());
    expect(selectAllWithSame(s.doc, s.page, [s.b], 'type')).toEqual([s.b]);
    expect(selectAllWithSame(s.doc, s.page, [s.a], 'type').sort()).toEqual([s.a, s.c, s.top].sort());
  });

  it('inverts the selection among siblings', () => {
    const s = scene();
    expect(invertSelection(s.doc, s.page, [s.a]).sort()).toEqual([s.b, s.c].sort());
    expect(invertSelection(s.doc, s.page, []).sort()).toEqual([s.frame, s.top].sort());
  });

  it('walks the tree: children, parent, siblings', () => {
    const s = scene();
    expect(selectChildren(s.doc, [s.frame])).toEqual([s.a, s.b, s.c]);
    expect(selectParents(s.doc, [s.a, s.b])).toEqual([s.frame]);
    expect(selectParents(s.doc, [s.top])).toEqual([s.top]);
    // "Next" is the layer below in the layers panel (behind it).
    expect(selectSibling(s.doc, [s.c], 1)).toEqual([s.b]);
    expect(selectSibling(s.doc, [s.a], 1)).toEqual([s.c]);
    expect(selectSibling(s.doc, [s.a], -1)).toEqual([s.b]);
  });

  it('deep marquee reaches nested layers', () => {
    const s = scene();
    expect(deepNodesInRect(s.doc, s.page, { x: 0, y: 0, width: 160, height: 100 }).sort()).toEqual([s.a, s.b].sort());
  });

  it('lists the layers under a point', () => {
    const s = scene();
    expect(layersAtPoint(s.doc, s.page, { x: 20, y: 20 })).toEqual([s.frame, s.a]);
  });
});

const app = { cancelInteraction: () => false } as unknown as AppActions;
const key = (code: string, shift = false, ctrl = false) => ({ code, shiftKey: shift, ctrlKey: ctrl, metaKey: false, altKey: false });

describe('selection commands', () => {
  it('Enter, Shift+Enter, Tab and Ctrl+Shift+A', () => {
    const s = scene();
    const store = createEditorStore(s.doc);
    store.getState().setSelection([s.frame]);
    const env = { store, app };
    runCommand(commandForKey(key('Enter'))!, env);
    expect(store.getState().selection).toEqual([s.a, s.b, s.c]);
    store.getState().setSelection([s.b]);
    runCommand(commandForKey(key('Tab'))!, env);
    expect(store.getState().selection).toEqual([s.a]);
    runCommand(commandForKey(key('Tab', true))!, env);
    expect(store.getState().selection).toEqual([s.b]);
    runCommand(commandForKey(key('Enter', true))!, env);
    expect(store.getState().selection).toEqual([s.frame]);
    store.getState().setSelection([s.a]);
    runCommand(commandForKey(key('KeyA', true, true))!, env);
    expect(store.getState().selection.sort()).toEqual([s.b, s.c].sort());
    runCommand(getCommand('edit.selectSame.fill')!, env);
    expect(store.getState().selection.length).toBeGreaterThan(0);
  });

  it('Enter on a polygon edits its points without a separate flatten; leaving untouched undoes the conversion', () => {
    let doc = createDocument('T');
    const page = Object.values(doc.nodes).find((n) => n.type === 'PAGE')!.id;
    const out = addLayer(doc, 'STAR', page, { width: 100, height: 100 } as never);
    doc = out.doc;
    const store = createEditorStore(doc);
    store.getState().setSelection([out.id]);
    runCommand(commandForKey(key('Enter'))!, { store, app });
    expect(store.getState().doc.nodes[out.id]?.type).toBe('VECTOR');
    expect(store.getState().vectorEdit?.id).toBe(out.id);
    runCommand(commandForKey(key('Enter'))!, { store, app });
    expect(store.getState().vectorEdit).toBeNull();
    expect(store.getState().doc.nodes[out.id]?.type).toBe('STAR');
  });

  it('right-click lists "Select layer" and "Select all with same"', () => {
    const s = scene();
    const store = createEditorStore(s.doc);
    store.getState().setSelection([s.a]);
    const items = layerMenu({ store, app }, store.getState(), [s.frame, s.a]);
    const sub = items.find((i) => 'label' in i && i.label === 'Select layer');
    expect(sub && sub.type === 'submenu' ? sub.items.length : 0).toBe(2);
    expect(items.some((i) => 'label' in i && i.label === 'Select all with same')).toBe(true);
  });

  it('Ctrl-drag draws a marquee over nested layers', () => {
    const s = scene();
    const store = createEditorStore(s.doc);
    store.getState().setCanvasSize({ width: 1000, height: 800 });
    const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
    const p = (x: number, y: number): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: true, detail: 1 });
    controller.pointerDown(p(5, 200));
    controller.pointerMove(p(80, 100));
    controller.pointerMove(p(160, 5));
    controller.pointerUp(p(160, 5));
    expect([...store.getState().selection].sort()).toEqual([s.a, s.b].sort());
  });
});
