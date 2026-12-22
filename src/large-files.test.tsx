// @vitest-environment jsdom
import { act as settled, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flatKit } from '../bench/documents';
import {
  addLayer,
  countInstances,
  createDocument,
  deleteNodes,
  getChildIds,
  getPages,
  instancesOf,
  isFrame,
  isLayer,
  listComponents,
  nodesThat,
  patchNode,
  reparentNodes,
  shownInPaintOrder,
  solidPaint,
  type Document,
  type NodeId,
} from './core';
import { ImageCache } from './engine/images/imageCache';
import { TileCache, TILE_SIZE } from './engine/render/tiles';
import { createAutosaver } from './persistence/autosave';
import { MemoryStorage } from './persistence/storage';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { ComponentPicker } from './ui/components/ComponentPicker';
import { EditorContext } from './ui/editor/EditorContext';
import { ComponentsPanel } from './ui/panels/ComponentSections';

afterEach(cleanup);

const pageOf = (doc: Document): NodeId => (getPages(doc)[0] as { id: NodeId }).id;
const editor = (store: EditorStore) => ({ store, app: {} as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null });

describe('what is known of a document from one edit to the next', () => {
  it('finds the layers a test holds for, as a walk of the page does', () => {
    let doc = createDocument('Kept');
    const pageId = pageOf(doc);
    const walked = (d: Document): NodeId[] => {
      const out: NodeId[] = [];
      const walk = (parentId: NodeId): void => {
        for (const id of getChildIds(d, parentId)) {
          const node = d.nodes[id];
          if (!isLayer(node) || !node.visible) continue;
          if (node.type === 'RECTANGLE') out.push(id);
          walk(id);
        }
      };
      walk(pageId);
      return out;
    };
    const kept = (d: Document): NodeId[] => shownInPaintOrder(d, pageId, nodesThat(d.nodes, 'test rectangles', (node) => node.type === 'RECTANGLE'));
    let seed = 5;
    const random = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const ids: NodeId[] = [];
    const versions: Document[] = [];
    for (let i = 0; i < 300; i++) {
      const alive = ids.filter((id) => doc.nodes[id]);
      const some = alive[random(Math.max(1, alive.length))];
      const frames = alive.filter((id) => isFrame(doc.nodes[id]));
      const what = random(10);
      if (what < 5 || !some) {
        const made = addLayer(doc, random(2) ? 'RECTANGLE' : 'FRAME', frames[random(frames.length + 2)] ?? pageId, { x: i, y: i });
        doc = made.doc;
        ids.push(made.id);
      } else if (what < 7) doc = patchNode(doc, some, { visible: random(3) > 0 });
      else if (what < 9) doc = reparentNodes(doc, [some], frames.filter((id) => id !== some)[0] ?? pageId, 0);
      else doc = deleteNodes(doc, [some]);
      expect(kept(doc)).toEqual(walked(doc));
      versions.push(doc);
    }
    // And of versions gone back to, as undo does.
    for (const version of [versions[10], versions[250], versions[100]] as Document[]) expect(kept(version)).toEqual(walked(version));
  });

  it('keeps the list of components while no component changes, and brings it up to date when one does', () => {
    const { doc, components, instances } = flatKit(40);
    const list = listComponents(doc);
    expect(list).toHaveLength(40);
    const moved = patchNode(doc, instances[0] as NodeId, { x: 5000 });
    expect(listComponents(moved)).toBe(list);
    const first = components[0] as NodeId;
    const renamed = patchNode(moved, first, { name: 'Zebra' });
    expect(listComponents(renamed).at(-1)?.id).toBe(first);
    expect(listComponents(patchNode(renamed, first, { width: 77 })).at(-1)?.width).toBe(77);
    expect(listComponents(deleteNodes(renamed, [first]))).toHaveLength(39);
    expect(listComponents(doc).map((each) => each.id)).toEqual(list.map((each) => each.id));
    expect(countInstances(doc, first)).toBe(1);
    expect(instancesOf(doc, first)).toEqual([instances[0]]);
    expect(countInstances(deleteNodes(doc, [instances[0] as NodeId]), first)).toBe(0);
  });
});

describe('a kit of more than ten thousand components in the panels', () => {
  const kit = flatKit(10_240);

  it('lists them all and makes only the rows in view', () => {
    const store = createEditorStore(kit.doc);
    render(<EditorContext.Provider value={editor(store)}><ComponentsPanel /></EditorContext.Provider>);
    const rows = (): string[] => screen.queryAllByRole('button', { name: /^Go to component/ }).map((row) => row.getAttribute('aria-label') as string);
    expect(rows().length).toBeGreaterThan(16);
    expect(rows().length).toBeLessThan(200);
    expect(rows()[0]).toContain('Set 0/');
    const list = screen.getByRole('list', { name: 'Components' });
    Object.defineProperty(list, 'clientHeight', { value: 600 });
    list.scrollTop = 640 * 28 + 10_240 * 28 - 600;
    fireEvent.scroll(list);
    expect(rows().length).toBeLessThan(200);
    // (Sets are in the order in which the first of their components is listed.)
    const sets = [...new Set(listComponents(kit.doc).map((component) => kit.doc.nodes[component.parentId as NodeId]?.name))];
    expect(rows().at(-1)).toContain(`${sets.at(-1)}/`);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Set 512' } });
    expect(rows()).toHaveLength(16);
  }, 60_000);

  it('shows a new name in the list', () => {
    const store = createEditorStore(kit.doc);
    render(<EditorContext.Provider value={editor(store)}><ComponentsPanel /></EditorContext.Provider>);
    settled(() => store.getState().apply('Rename', (doc) => patchNode(doc, kit.components[0] as NodeId, { name: 'A new name' })));
    expect(screen.getByRole('button', { name: 'Go to component Set 0/A new name' })).toBeTruthy();
  }, 60_000);

  it('makes the rows of the picker as they are scrolled to', () => {
    const store = createEditorStore(kit.doc);
    render(<EditorContext.Provider value={editor(store)}><ComponentPicker mode="insert" onClose={() => undefined} onPick={() => undefined} /></EditorContext.Provider>);
    const list = screen.getByRole('listbox');
    const count = (): number => within(list).getAllByRole('option').length;
    const first = count();
    expect(first).toBeLessThan(200);
    fireEvent.scroll(list);
    Object.defineProperty(list, 'clientHeight', { value: 600 });
    Object.defineProperty(list, 'scrollHeight', { value: 1000 });
    list.scrollTop = 400;
    fireEvent.scroll(list);
    expect(count()).toBeGreaterThan(first);
  }, 60_000);
});

describe('drawing a part of a tile', () => {
  /** A canvas that notes the size of what is copied onto it. */
  function noting(copies: number[][]) {
    return (width: number, height: number): HTMLCanvasElement => {
      const ctx = new Proxy({ measureText: (text: string) => ({ width: text.length * 8 }), drawImage: (...args: number[]) => copies.push(args.slice(3, 5)) } as Record<string, unknown>, {
        get: (obj, prop: string) => (prop in obj ? obj[prop] : () => undefined),
        set: (obj, prop: string, value) => ((obj[prop] = value), true),
      });
      return { width, height, getContext: () => ctx } as unknown as HTMLCanvasElement;
    };
  }
  const view = { size: { width: TILE_SIZE - 1, height: TILE_SIZE - 1 }, dpr: 1, viewport: { x: 0, y: 0, zoom: 1 } };

  it('copies only the part over a small change, and the whole of a tile with much changed', () => {
    const copies: number[][] = [];
    const make = noting(copies);
    const screenCtx = make(TILE_SIZE, TILE_SIZE).getContext('2d') as CanvasRenderingContext2D;
    const start = createDocument('Parts');
    const pageId = pageOf(start);
    const small = addLayer(start, 'RECTANGLE', pageId, { x: 100, y: 100, width: 40, height: 20 });
    const large = addLayer(small.doc, 'RECTANGLE', pageId, { x: 0, y: 200, width: 400, height: 300 });
    const cache = new TileCache(make);
    cache.draw(screenCtx, large.doc, pageId, view);
    copies.length = 0;
    const red = patchNode(large.doc, small.id, { fills: [solidPaint({ r: 1, g: 0, b: 0 })] });
    expect(cache.draw(screenCtx, red, pageId, view)).toMatchObject({ drawn: 1, reused: 0 });
    expect(copies).toHaveLength(2);
    expect((copies[0] as number[])[0]).toBeLessThan(60);
    copies.length = 0;
    cache.draw(screenCtx, patchNode(red, large.id, { opacity: 0.5 }), pageId, view);
    expect(copies).toEqual([[TILE_SIZE, TILE_SIZE]]);
  });
});

it('waits longer between saves of a file that takes long to save, and still saves at once when asked', async () => {
  vi.useFakeTimers();
  try {
    const store = createEditorStore(createDocument('Slow'));
    const storage = new MemoryStorage();
    const save = vi.spyOn(storage, 'save').mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 700)));
    const saver = createAutosaver(store, storage, { createdAt: 0, updatedAt: 0 } as never);
    const edit = (x: number): void => store.getState().apply('Add', (doc) => addLayer(doc, 'RECTANGLE', pageOf(doc), { x }).doc);
    edit(1);
    await vi.advanceTimersByTimeAsync(400);
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(700);
    edit(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(700);
    edit(3);
    void saver.flush();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});
