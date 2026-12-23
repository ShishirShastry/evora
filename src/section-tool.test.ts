import { describe, expect, it } from 'vitest';
import { addLayer, createDocument, getPages, isSection, nodesInRect, selectionTargetAt, type Document, type FrameNode, type LayerNode, type LayerPatch, type LayerType, type NodeId } from './core';
import { InteractionController, type PointerInput } from './engine/input/controller';
import type { FrameLabel } from './engine/render/overlay';
import { commandForKey, runCommand, type AppActions } from './state/commands';
import { createEditorStore } from './state/editorStore';

const at = (x: number, y: number, more: Partial<PointerInput> = {}): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1, ...more });

function setup() {
  let doc: Document = createDocument('Sections');
  const pageId = getPages(doc)[0]?.id as NodeId;
  const add = (type: LayerType, parentId: NodeId, props: LayerPatch): NodeId => {
    const out = addLayer(doc, type, parentId, props);
    doc = out.doc;
    return out.id;
  };
  const start = () => {
    const store = createEditorStore(doc);
    store.getState().setCanvasSize({ width: 1000, height: 800 });
    store.getState().setSnapping(false);
    const renamed: FrameLabel[] = [];
    const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined, renameLabel: (label) => void renamed.push(label) });
    const drag = (from: [number, number], to: [number, number], more: Partial<PointerInput> = {}): void => {
      controller.pointerDown(at(...from, more));
      controller.pointerMove(at((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, more));
      controller.pointerMove(at(...to, more));
      controller.pointerUp(at(...to, more));
    };
    const get = (id: NodeId): LayerNode => store.getState().doc.nodes[id] as LayerNode;
    const shiftS = (): void => void runCommand(commandForKey({ code: 'KeyS', shiftKey: true, ctrlKey: false, metaKey: false, altKey: false })!, { store, app: { cancelInteraction: () => false } as unknown as AppActions });
    const sections = (): FrameNode[] => Object.values(store.getState().doc.nodes).filter((node): node is FrameNode => isSection(node));
    return { store, controller, drag, get, shiftS, sections, renamed };
  };
  return { pageId, add, start };
}

describe('the Section tool', () => {
  it('Shift+S picks the tool; a section drawn over whole layers takes them in, behind what is there, in one undo step', () => {
    const { pageId, add, start } = setup();
    const inside = add('RECTANGLE', pageId, { x: 100, y: 100, width: 50, height: 50 });
    const half = add('RECTANGLE', pageId, { x: 280, y: 100, width: 50, height: 50 });
    const locked = add('RECTANGLE', pageId, { x: 100, y: 200, width: 50, height: 50, locked: true });
    const { store, drag, get, shiftS, sections } = start();
    shiftS();
    expect(store.getState().tool).toBe('section');
    drag([50, 50], [300, 300]);
    const [section] = sections() as [FrameNode];
    expect(section).toMatchObject({ parentId: pageId, name: 'Section 1', x: 50, y: 50, width: 250, height: 250, clipsContent: false });
    expect(get(inside)).toMatchObject({ parentId: section.id, x: 50, y: 50 });
    expect(get(half).parentId).toBe(pageId);
    expect(get(locked).parentId).toBe(pageId);
    expect(section.order < get(half).order).toBe(true);
    expect(store.getState()).toMatchObject({ tool: 'move', selection: [section.id] });
    store.getState().undo();
    expect(sections()).toEqual([]);
    expect(get(inside)).toMatchObject({ parentId: pageId, x: 100, y: 100 });
  });

  it('Shift+S wraps a selection that can be wrapped', () => {
    const { pageId, add, start } = setup();
    const a = add('RECTANGLE', pageId, { x: 100, y: 100, width: 50, height: 50 });
    const { store, get, shiftS, sections } = start();
    store.getState().setSelection([a]);
    shiftS();
    expect(store.getState().tool).toBe('move');
    expect(get(a).parentId).toBe(sections()[0]?.id);
  });

  it('makes one of a usual size with a click, and never in a frame', () => {
    const { pageId, add, start } = setup();
    add('FRAME', pageId, { x: 100, y: 100, width: 300, height: 300 });
    const { store, controller, sections } = start();
    store.getState().setTool('section');
    controller.pointerDown(at(200, 200));
    controller.pointerUp(at(200, 200));
    expect(sections()[0]).toMatchObject({ parentId: pageId, x: 200, y: 200, width: 400, height: 300 });
  });
});

describe('dragging into and out of sections', () => {
  it('a layer goes in once it is wholly inside and out once it is dragged out', () => {
    const { pageId, add, start } = setup();
    const section = add('FRAME', pageId, { kind: 'SECTION', x: 300, y: 100, width: 300, height: 300, clipsContent: false });
    const a = add('RECTANGLE', pageId, { x: 100, y: 200, width: 100, height: 100 });
    const { drag, get } = start();
    // Over the section with the pointer, but with a corner still out.
    drag([180, 250], [330, 250]);
    expect(get(a)).toMatchObject({ parentId: pageId, x: 250 });
    drag([330, 250], [430, 250]);
    expect(get(a)).toMatchObject({ parentId: section, x: 50, y: 100 });
    // Sticking out a little it stays; dragged off it leaves.
    drag([430, 250], [360, 250]);
    expect(get(a)).toMatchObject({ parentId: section, x: -20 });
    drag([360, 250], [200, 250]);
    expect(get(a).parentId).toBe(pageId);
  });

  it('a section goes over a frame, not into it', () => {
    const { pageId, add, start } = setup();
    add('FRAME', pageId, { x: 400, y: 100, width: 400, height: 400 });
    const section = add('FRAME', pageId, { kind: 'SECTION', x: 100, y: 100, width: 100, height: 100, clipsContent: false });
    const { store, drag, get } = start();
    store.getState().setSelection([section]);
    drag([150, 150], [600, 300]);
    expect(get(section)).toMatchObject({ parentId: pageId, x: 550, y: 250 });
  });

  it('takes in what a resize makes it cover', () => {
    const { pageId, add, start } = setup();
    const section = add('FRAME', pageId, { kind: 'SECTION', x: 100, y: 100, width: 100, height: 100, clipsContent: false });
    const a = add('RECTANGLE', pageId, { x: 250, y: 120, width: 50, height: 50 });
    const { store, drag, get } = start();
    store.getState().setSelection([section]);
    drag([200, 200], [400, 300]);
    expect(get(a)).toMatchObject({ parentId: section, x: 150, y: 20 });
    store.getState().undo();
    expect(get(a).parentId).toBe(pageId);
  });
});

describe('picking what is in a section', () => {
  it('works as on the page', () => {
    const { pageId, add, start } = setup();
    const section = add('FRAME', pageId, { kind: 'SECTION', x: 100, y: 100, width: 500, height: 500, clipsContent: false });
    const frame = add('FRAME', section, { x: 50, y: 50, width: 200, height: 200 });
    const inner = add('RECTANGLE', frame, { x: 10, y: 10, width: 50, height: 50 });
    const { store } = start();
    const doc = store.getState().doc;
    expect(selectionTargetAt(doc, pageId, { x: 170, y: 170 }, [])).toBe(inner);
    expect(selectionTargetAt(doc, pageId, { x: 550, y: 550 }, [])).toBeNull();
    expect(nodesInRect(doc, pageId, { x: 155, y: 155, width: 40, height: 40 })).toEqual([inner]);
    expect(nodesInRect(doc, pageId, { x: 140, y: 140, width: 300, height: 300 })).toEqual([frame]);
  });

  it('a double-click on its name asks for a new one', () => {
    const { pageId, add, start } = setup();
    const section = add('FRAME', pageId, { kind: 'SECTION', x: 100, y: 100, width: 300, height: 300, clipsContent: false });
    const { store, controller, renamed } = start();
    controller.labels = [{ id: section, origin: { x: 100, y: 100 }, rotation: 0, width: 70, height: 24 }];
    controller.pointerDown(at(120, 90, { detail: 2 }));
    controller.pointerUp(at(120, 90, { detail: 2 }));
    expect(renamed.map((label) => label.id)).toEqual([section]);
    expect(store.getState().selection).toEqual([section]);
  });
});
