import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateNKeysBetween } from 'fractional-indexing';
import { addLayer, createDocument, createLayer, getPages, patchNode, type Document, type LayerNode, type NodeId } from './core';
import { createComponentsSelection, createSetSelection, deleteSelection, getCommand, groupSelection, nudgeSelection, runCommand, setZoom, ungroupSelection } from './state/commands';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { reader, readerOn, setReaderDetected, viewShowing } from './state/reader';
import { loadPreferences, savePreferences } from './persistence/prefs';
import { describeChange, describeLayer, focusFor, mirrorItems, NEAR } from './ui/reader/describe';
import { LONGEST_MS, SETTLE_MS, SpeechQueue } from './ui/reader/say';

/** What a screen reader is told of the canvas (src/ui/reader), without a page. */

function sample(): { doc: Document; page: NodeId; frame: NodeId; title: NodeId; photo: NodeId; box: NodeId } {
  const start = createDocument('Test');
  const page = getPages(start)[0]!.id;
  const frame = addLayer(start, 'FRAME', page, { name: 'Card', width: 300, height: 200 });
  const title = addLayer(frame.doc, 'TEXT', frame.id, { name: 'Title', characters: 'Hello\nworld' });
  const photo = addLayer(title.doc, 'RECTANGLE', frame.id, { name: 'Sunset', locked: true, visible: false });
  const box = addLayer(photo.doc, 'RECTANGLE', page, { name: 'Box', x: 400, y: 10 });
  return { doc: box.doc, page, frame: frame.id, title: title.id, photo: photo.id, box: box.id };
}

const layerOf = (doc: Document, id: NodeId): LayerNode => doc.nodes[id] as LayerNode;

describe('what is read of a layer', () => {
  it('says its name, what it is, its text and its state', () => {
    const { doc, frame, title, photo } = sample();
    expect(describeLayer(doc, layerOf(doc, frame))).toBe('Card, frame');
    expect(describeLayer(doc, layerOf(doc, title))).toBe('Title, text, Hello world');
    expect(describeLayer(doc, layerOf(doc, photo))).toBe('Sunset, rectangle, locked, hidden');
    // A text named after itself is read once.
    const named = patchNode(doc, title, { name: 'Hello world' });
    expect(describeLayer(named, layerOf(named, title))).toBe('Hello world, text');
    const noted = patchNode(doc, frame, { annotations: [{ id: 'n', text: 'Opens the menu' }] });
    expect(describeLayer(noted, layerOf(noted, frame), 2)).toBe('Card, frame, 1 annotation: Opens the menu, 2 comments');
  });

  it('lists the page, the way to the layer, what is beside it and in it, with places as in the layers panel', () => {
    const { doc, page, frame, title } = sample();
    const items = mirrorItems(doc, page, title, [title]);
    expect(items.map((item) => [item.label, item.level, item.position, item.count, item.selected, item.expanded])).toEqual([
      ['Page 1, page, 2 layers', 1, 1, 1, false, true],
      ['Card, frame', 2, 2, 2, false, true],
      ['Sunset, rectangle, locked, hidden', 3, 1, 2, false, undefined],
      ['Title, text, Hello world', 3, 2, 2, true, undefined],
    ]);
    expect(mirrorItems(doc, page, frame, []).map((item) => item.id)).toHaveLength(5);
  });

  it('stays small, and quick, on a page of 300,000 layers', () => {
    const start = createDocument('Large');
    const page = getPages(start)[0]!.id;
    const nodes = { ...start.nodes };
    const keys = generateNKeysBetween(null, null, 300_000);
    const template = createLayer('RECTANGLE', page, keys[0]!);
    for (let index = 0; index < keys.length; index++) nodes[`l${index}`] = { ...template, id: `l${index}`, name: `Layer ${index}`, order: keys[index]! };
    const doc = { ...start, nodes };
    mirrorItems(doc, page, 'l0', []);
    const began = performance.now();
    const items = mirrorItems(doc, page, 'l150000', ['l150000']);
    const took = performance.now() - began;
    expect(items).toHaveLength(2 + NEAR * 2);
    expect(items.find((item) => item.selected)).toMatchObject({ position: 150_000, count: 300_000 });
    expect(took).toBeLessThan(50);
  }, 60_000);

  it('keeps the place when the layer is deselected or deleted', () => {
    const { doc, page, frame, title } = sample();
    const last = { id: title, parents: [frame, page] };
    expect(focusFor(doc, page, [title, frame], last)).toBe(title);
    expect(focusFor(doc, page, [frame], last)).toBe(frame);
    expect(focusFor(doc, page, [], last)).toBe(title);
    const { [title]: _gone, ...nodes } = doc.nodes;
    expect(focusFor({ ...doc, nodes }, page, [], last)).toBe(frame);
    expect(focusFor(doc, page, [], null)).toBe(page);
  });
});

describe('what is said when something happens', () => {
  function watch(store: EditorStore, run: () => void): Record<string, string> {
    const said: Record<string, string> = {};
    const stop = store.subscribe((state, previous) => void Object.assign(said, describeChange(state, previous, (tool) => tool)));
    run();
    stop();
    return said;
  }

  it('says moves, sizes, deletions, undo and redo, selection and zoom', () => {
    const { doc, box, frame } = sample();
    const store = createEditorStore(doc);
    store.getState().setCanvasSize({ width: 800, height: 600 });
    expect(watch(store, () => store.getState().setSelection([box]))).toEqual({ selection: 'Selected Box, rectangle' });
    expect(watch(store, () => nudgeSelection(store, 10, 5))).toEqual({ step: 'Moved Box to x 410, y 15' });
    expect(watch(store, () => store.getState().apply('Resize', (d) => patchNode(d, box, { width: 50 })))).toEqual({ step: 'Resized Box to 50 by 100' });
    expect(watch(store, () => store.getState().undo())).toEqual({ step: 'Undid: Resize' });
    expect(watch(store, () => store.getState().redo())).toEqual({ step: 'Redid: Resize' });
    expect(watch(store, () => deleteSelection(store)).step).toBe('Deleted Box');
    expect(watch(store, () => store.getState().undo()).step).toMatch(/^Undid: Delete/);
    expect(watch(store, () => store.getState().setSelection([frame, box]))).toEqual({ selection: '2 layers selected' });
    expect(watch(store, () => store.getState().setSelection([]))).toEqual({ selection: 'Nothing selected' });
    expect(watch(store, () => setZoom(store, 2))).toEqual({ zoom: 'Zoom 200%' });
    expect(watch(store, () => store.getState().setTool('rectangle'))).toEqual({ tool: 'rectangle tool' });
    // A drag is one step, said where it ended.
    store.getState().setSelection([box]);
    expect(
      watch(store, () => {
        store.getState().beginGesture();
        for (let x = 1; x <= 20; x++) store.getState().updateGesture((d) => patchNode(d, box, { x }));
        store.getState().commitGesture('Move');
      }),
    ).toEqual({ step: 'Moved Box to x 20, y 15' });
  });

  it('names the step when layers are put into something new or taken out of it, though their own numbers change', () => {
    const { doc, page, box } = sample();
    const other = addLayer(doc, 'RECTANGLE', page, { name: 'Other', x: 600, y: 10 });
    const store = createEditorStore(other.doc);
    const both = (): void => store.getState().setSelection([box, other.id]);
    both();
    expect(watch(store, () => groupSelection(store)).step).toBe('Group: 2 layers');
    expect(watch(store, () => ungroupSelection(store)).step).toBe('Ungroup');
    both();
    expect(watch(store, () => createComponentsSelection(store)).step).toBe('Create multiple components: 2 layers');
    store.getState().undo();
    both();
    expect(watch(store, () => createSetSelection(store)).step).toBe('Create component set: 2 layers');
  });

  it('says one thing for many alike, and never waits for long', () => {
    vi.useFakeTimers();
    const said: string[] = [];
    const queue = new SpeechQueue((text) => said.push(text));
    for (let x = 1; x <= 10; x++) {
      queue.add(`Moved to x ${x}`, 'step');
      vi.advanceTimersByTime(100);
    }
    queue.add('Zoom 50%', 'zoom');
    expect(said).toEqual([]);
    vi.advanceTimersByTime(SETTLE_MS);
    expect(said).toEqual(['Moved to x 10. Zoom 50%']);
    queue.add('Selected A', 'selection');
    queue.add('', 'selection');
    vi.advanceTimersByTime(SETTLE_MS);
    expect(said).toHaveLength(1);
    for (let time = 0; time < LONGEST_MS * 2; time += 100) {
      queue.add(`Zoom ${time}%`, 'zoom');
      vi.advanceTimersByTime(100);
    }
    expect(said.length).toBeGreaterThan(1);
    vi.useRealTimers();
  });
});

describe('the setting', () => {
  afterEach(() => reader.setState({ choice: 'AUTO', detected: false }));

  it('is off until chosen or, in the desktop app, detected; a choice wins', () => {
    const store = createEditorStore(createDocument('Test'));
    const env = { store, app: {} as never };
    const command = getCommand('view.screenReader')!;
    expect(readerOn()).toBe(false);
    setReaderDetected(true);
    expect(command.checked?.(store.getState())).toBe(true);
    runCommand(command, env);
    expect(readerOn()).toBe(false);
    setReaderDetected(false);
    runCommand(command, env);
    expect(readerOn()).toBe(true);
  });

  it('is remembered, and anything unknown is "automatic"', () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) } as unknown as Storage;
    savePreferences({ screenReader: 'ON' }, storage);
    expect(loadPreferences(storage).screenReader).toBe('ON');
    kept.set('evora:preferences', '{"screenReader":true}');
    expect(loadPreferences(storage).screenReader).toBe('AUTO');
  });
});

it('the view goes to what the keyboard reaches, and stays when it is there already', () => {
  const { doc, page, box, frame } = sample();
  const size = { width: 300, height: 200 };
  expect(viewShowing(doc, page, [box], { x: 380, y: 0, zoom: 1 }, size)).toBeNull();
  const moved = viewShowing(doc, page, [box], { x: 0, y: 0, zoom: 1 }, size)!;
  expect(moved).toEqual({ x: 240, y: 0, zoom: 1 });
  // Larger than the view with its margin: its top left.
  expect(viewShowing(doc, page, [frame], { x: 1000, y: 0, zoom: 1 }, size)).toEqual({ x: -40, y: 0, zoom: 1 });
  // Tab does it, too.
  const store = createEditorStore(doc);
  store.getState().setCanvasSize(size);
  store.getState().setSelection([frame]);
  store.getState().setViewport({ x: 0, y: 0, zoom: 1 });
  runCommand(getCommand('edit.selectNextSibling')!, { store, app: {} as never });
  expect(store.getState().selection).toEqual([box]);
  expect(store.getState().viewport.x).toBeGreaterThan(200);
});
