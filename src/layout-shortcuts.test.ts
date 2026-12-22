import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addLayer, createDocument, getChildIds, getPages, getWorldBounds, type Document, type LayerNode, type LayerPatch, type NodeId } from './core';
import { DEFAULT_PREFERENCES, loadPreferences } from './persistence/prefs';
import { commandForKey, getCommand, nudgeSelection, runCommand, type CommandEnv } from './state/commands';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { DEFAULT_NUDGE, nudgeAmounts, setNudgeAmounts } from './state/nudge';
import { actionIndex } from './ui/editor/actions';
import { layerMenu, mainMenu } from './ui/editor/menus';
import type { MenuItem } from './ui/components/Menu';

/** Resize to fit, Frame selection, Tidy up and the nudge amount. */

type Box = [x: number, y: number, width: number, height: number];

class Sheet {
  doc: Document = createDocument('Test');
  page = getPages(this.doc)[0]!.id;
  add(type: 'RECTANGLE' | 'FRAME', [x, y, width, height]: Box, parent: NodeId = this.page, extra: LayerPatch = {}): NodeId {
    const out = addLayer(this.doc, type, parent, { x, y, width, height, ...extra });
    this.doc = out.doc;
    return out.id;
  }
  open(...selection: NodeId[]): EditorStore {
    const store = createEditorStore(this.doc);
    store.getState().setSelection(selection);
    return store;
  }
}

const node = (store: EditorStore, id: NodeId): LayerNode => store.getState().doc.nodes[id] as LayerNode;
const box = (store: EditorStore, id: NodeId): Box => {
  const { x, y, width, height } = getWorldBounds(store.getState().doc, id);
  const round = (value: number): number => Math.round(value * 100) / 100 + 0;
  return [round(x), round(y), round(width), round(height)];
};
const envOf = (store: EditorStore): CommandEnv => ({ store, app: {} as never });
const run = (store: EditorStore, id: string): boolean => runCommand(getCommand(id)!, envOf(store));
/** Runs a command and checks that it was one undo step that undo takes back whole. */
function runAsOneStep(store: EditorStore, id: string): void {
  const before = store.getState().doc.nodes;
  expect(run(store, id)).toBe(true);
  expect(store.getState().undoStack).toHaveLength(1);
  store.getState().undo();
  expect(store.getState().doc.nodes).toEqual(before);
  store.getState().redo();
}

describe('Resize to fit', () => {
  it('fits a frame to its visible children, which stay in place whatever their constraints', () => {
    const sheet = new Sheet();
    const frame = sheet.add('FRAME', [100, 100, 400, 300]);
    const a = sheet.add('RECTANGLE', [50, 40, 60, 20], frame, { constraints: { horizontal: 'STRETCH', vertical: 'SCALE' } });
    const b = sheet.add('RECTANGLE', [150, 100, 50, 50], frame, { constraints: { horizontal: 'MAX', vertical: 'MAX' } });
    sheet.add('RECTANGLE', [390, 290, 100, 100], frame, { visible: false });
    const store = sheet.open(frame);
    runAsOneStep(store, 'object.resizeToFit');
    expect(box(store, frame)).toEqual([150, 140, 150, 110]);
    expect(box(store, a)).toEqual([150, 140, 60, 20]);
    expect(box(store, b)).toEqual([250, 200, 50, 50]);
  });

  it('grows to children outside the frame, and keeps a turned frame’s children in place', () => {
    const sheet = new Sheet();
    const frame = sheet.add('FRAME', [0, 0, 100, 100], sheet.page, { rotation: 90 });
    const child = sheet.add('RECTANGLE', [-20, 10, 150, 30], frame);
    const store = sheet.open(frame);
    const before = box(store, child);
    run(store, 'object.resizeToFit');
    expect(node(store, frame)).toMatchObject({ width: 150, height: 30, rotation: 90 });
    expect(box(store, child)).toEqual(before);
    expect(box(store, frame)).toEqual(before);
  });

  it('fits nested selected frames from the inside out', () => {
    const sheet = new Sheet();
    const outer = sheet.add('FRAME', [0, 0, 500, 500]);
    const inner = sheet.add('FRAME', [100, 100, 300, 300], outer);
    sheet.add('RECTANGLE', [10, 10, 40, 40], inner);
    const store = sheet.open(outer);
    // The layers panel can select both.
    store.getState().setSelection([outer, inner]);
    run(store, 'object.resizeToFit');
    expect(box(store, inner)).toEqual([110, 110, 40, 40]);
    if (store.getState().selection.includes(outer)) expect(box(store, outer)).toEqual([110, 110, 40, 40]);
  });

  it('sets an Auto Layout frame to hug, and keeps the space round a section’s layers', () => {
    const sheet = new Sheet();
    const row = sheet.add('FRAME', [0, 0, 400, 200], sheet.page, { layoutMode: 'HORIZONTAL', itemSpacing: 10, paddingLeft: 5 });
    sheet.add('RECTANGLE', [0, 0, 40, 40], row);
    sheet.add('RECTANGLE', [0, 0, 40, 40], row);
    const section = sheet.add('FRAME', [1000, 0, 900, 900], sheet.page, { kind: 'SECTION' });
    sheet.add('RECTANGLE', [100, 100, 50, 50], section);
    const store = sheet.open(row, section);
    run(store, 'object.resizeToFit');
    expect(node(store, row)).toMatchObject({ width: 95, height: 40, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' });
    expect(box(store, section)).toEqual([1060, 60, 130, 130]);
  });

  it('is off for shapes and empty frames', () => {
    const sheet = new Sheet();
    const store = sheet.open(sheet.add('RECTANGLE', [0, 0, 10, 10]), sheet.add('FRAME', [50, 0, 10, 10]));
    expect(run(store, 'object.resizeToFit')).toBe(false);
  });
});

describe('Frame selection', () => {
  it('wraps layers in a plain frame of their bounds, in the place of the top one', () => {
    const sheet = new Sheet();
    const a = sheet.add('RECTANGLE', [10, 20, 50, 50]);
    const between = sheet.add('RECTANGLE', [0, 0, 5, 5]);
    const b = sheet.add('RECTANGLE', [100, 60, 40, 40]);
    const above = sheet.add('RECTANGLE', [0, 0, 5, 5]);
    const store = sheet.open(a, b);
    runAsOneStep(store, 'object.frameSelection');
    const { doc } = store.getState();
    const frame = node(store, a).parentId;
    expect(node(store, frame)).toMatchObject({ type: 'FRAME', layoutMode: 'NONE', fills: [], clipsContent: false, x: 10, y: 20, width: 130, height: 80 });
    expect(getChildIds(doc, sheet.page)).toEqual([between, frame, above]);
    expect(getChildIds(doc, frame)).toEqual([a, b]);
    expect(box(store, a)).toEqual([10, 20, 50, 50]);
    expect(box(store, b)).toEqual([100, 60, 40, 40]);
  });

  it('selects the new frame, also inside another frame', () => {
    const sheet = new Sheet();
    const outer = sheet.add('FRAME', [200, 200, 300, 300]);
    const a = sheet.add('RECTANGLE', [10, 10, 50, 50], outer);
    const store = sheet.open(a);
    run(store, 'object.frameSelection');
    const [made] = store.getState().selection as [NodeId];
    expect(node(store, made)).toMatchObject({ type: 'FRAME', parentId: outer, x: 10, y: 10 });
    expect(node(store, a)).toMatchObject({ parentId: made, x: 0, y: 0 });
  });

  it('is off for a section, which cannot sit in a frame', () => {
    const sheet = new Sheet();
    const store = sheet.open(sheet.add('FRAME', [0, 0, 100, 100], sheet.page, { kind: 'SECTION' }));
    expect(run(store, 'object.frameSelection')).toBe(false);
  });
});

describe('Tidy up', () => {
  function tidied(...boxes: Box[]): Box[] {
    const sheet = new Sheet();
    const ids = boxes.map((b) => sheet.add('RECTANGLE', b));
    const store = sheet.open(...ids);
    runAsOneStep(store, 'arrange.tidyUp');
    const out = ids.map((id) => box(store, id));
    // Tidying what is tidy changes nothing.
    run(store, 'arrange.tidyUp');
    expect(ids.map((id) => box(store, id))).toEqual(out);
    expect(store.getState().undoStack).toHaveLength(1);
    return out;
  }

  it('makes a row with the average gap', () => {
    expect(tidied([0, 0, 50, 50], [60, 8, 50, 50], [140, 4, 50, 50])).toEqual([[0, 0, 50, 50], [70, 0, 50, 50], [140, 0, 50, 50]]);
  });

  it('makes a column', () => {
    expect(tidied([5, 0, 50, 20], [0, 30, 80, 20], [9, 70, 30, 20])).toEqual([[0, 0, 50, 20], [0, 35, 80, 20], [0, 70, 30, 20]]);
  });

  it('makes a grid of boxes of different sizes, the last row unfinished', () => {
    expect(tidied([0, 0, 40, 40], [55, 5, 60, 30], [3, 60, 50, 40], [70, 62, 40, 40], [2, 122, 40, 40])).toEqual([
      [0, 0, 40, 40],
      [52, 0, 60, 30],
      [0, 60, 50, 40],
      [52, 60, 40, 40],
      [0, 120, 40, 40],
    ]);
  });

  it('spreads a pile out, and lays a wide diagonal out as a row', () => {
    expect(tidied([0, 0, 50, 50], [5, 5, 50, 50])).toEqual([[0, 0, 50, 50], [60, 0, 50, 50]]);
    expect(tidied([0, 0, 50, 50], [200, 60, 50, 50])).toEqual([[0, 0, 50, 50], [200, 0, 50, 50]]);
  });

  it('needs two layers that no Auto Layout places', () => {
    const sheet = new Sheet();
    const row = sheet.add('FRAME', [0, 0, 400, 200], sheet.page, { layoutMode: 'HORIZONTAL' });
    const a = sheet.add('RECTANGLE', [0, 0, 40, 40], row);
    const b = sheet.add('RECTANGLE', [0, 0, 40, 40], row);
    expect(run(sheet.open(a, b), 'arrange.tidyUp')).toBe(false);
    expect(run(sheet.open(row), 'arrange.tidyUp')).toBe(false);
  });
});

describe('Nudge amount', () => {
  const memory = new Map<string, string>();
  beforeEach(() => {
    memory.clear();
    const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value) };
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  });
  afterEach(() => {
    setNudgeAmounts(DEFAULT_NUDGE);
    Reflect.deleteProperty(globalThis, 'localStorage');
  });

  it('is 1 and 10 until changed, then moves by the amounts set, one undo step each', () => {
    const sheet = new Sheet();
    const a = sheet.add('RECTANGLE', [0, 0, 50, 50]);
    const store = sheet.open(a);
    run(store, 'edit.nudgeRight');
    run(store, 'edit.bigNudgeDown');
    expect(box(store, a)).toEqual([1, 10, 50, 50]);
    setNudgeAmounts({ small: 0.5, big: 8 });
    run(store, 'edit.nudgeLeft');
    run(store, 'edit.bigNudgeUp');
    expect(box(store, a)).toEqual([0.5, 2, 50, 50]);
    expect(store.getState().undoStack).toHaveLength(4);
    nudgeSelection(store, 3, 0);
    expect(box(store, a)[0]).toBe(3.5);
  });

  it('is remembered on this device, and refuses what is not a distance', () => {
    setNudgeAmounts({ big: 8 });
    expect(loadPreferences()).toMatchObject({ nudgeSmall: 1, nudgeBig: 8, theme: DEFAULT_PREFERENCES.theme });
    setNudgeAmounts({ small: -4, big: Number.NaN });
    expect(nudgeAmounts.getState()).toEqual({ small: 1, big: 8 });
    memory.set('evora:preferences', JSON.stringify({ nudgeSmall: 'x', nudgeBig: 1e9 }));
    expect(loadPreferences()).toMatchObject({ nudgeSmall: 1, nudgeBig: 1000 });
  });
});

describe('where they are found', () => {
  const labels = (items: readonly MenuItem[]): string[] => items.flatMap((item) => (item.type === 'separator' ? [] : item.type === 'submenu' ? labels(item.items) : [item.label]));

  it('has shortcuts, menu items and Actions entries', () => {
    const key = (code: string, shiftKey: boolean): string | undefined => commandForKey({ code, ctrlKey: true, altKey: true, shiftKey, metaKey: false })?.id;
    expect([key('KeyG', false), key('KeyR', true), key('KeyT', true)]).toEqual(['object.frameSelection', 'object.resizeToFit', 'arrange.tidyUp']);

    const sheet = new Sheet();
    const store = sheet.open(sheet.add('RECTANGLE', [0, 0, 10, 10]));
    const main = labels(mainMenu(envOf(store), store.getState(), { renameFile: () => undefined }));
    expect(main).toEqual(expect.arrayContaining(['Frame selection', 'Resize to fit', 'Tidy up', 'Nudge amount…']));
    expect(labels(layerMenu(envOf(store), store.getState()))).toEqual(expect.arrayContaining(['Frame selection', 'Resize to fit', 'Tidy up']));
    const actions = actionIndex(envOf(store), store.getState()).map((entry) => entry.id);
    expect(actions).toEqual(expect.arrayContaining(['object.frameSelection', 'object.resizeToFit', 'arrange.tidyUp', 'edit.nudgeAmount']));
  });
});
