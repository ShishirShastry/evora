import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addLayer, createDocument, getPages, type NodeId } from './core';
import { indexedDbThumbnails, memoryThumbnails, onThumbnailChange } from './persistence/thumbnails';
import { createEditorStore } from './state/editorStore';
import { copyThumbnail, placeOnCard, setThumbnailFrame, startThumbnailWriter } from './ui/home/Thumbnail';

afterEach(() => {
  vi.useRealTimers();
});

function editor() {
  const doc = createDocument('Thumbs');
  const page = getPages(doc)[0]?.id as NodeId;
  const frame = addLayer(doc, 'FRAME', page, { x: 0, y: 0, width: 100, height: 100 });
  return { store: createEditorStore(frame.doc), page, frame: frame.id };
}

describe('file thumbnails', () => {
  it('keeps thumbnails in IndexedDB', async () => {
    const store = indexedDbThumbnails(indexedDB);
    await store.put({ id: 'f1', url: 'data:x', nodeId: null, updatedAt: 'now' });
    expect(await store.get('f1')).toMatchObject({ url: 'data:x' });
    await store.remove('f1');
    expect(await store.get('f1')).toBeNull();
  });

  it('draws one soon for a file without one, then again after changes settle, at most every so often', async () => {
    vi.useFakeTimers();
    let now = 0;
    const { store, page } = editor();
    const thumbs = memoryThumbnails();
    const drawn: (string | null)[] = [];
    const told: string[] = [];
    const stopTold = onThumbnailChange((id) => told.push(id));
    const writer = startThumbnailWriter(store, 'f1', async (_doc, nodeId) => (drawn.push(nodeId), new Uint8Array([1, 2, 3])), thumbs, { idleMs: 100, minIntervalMs: 1000, now: () => now });
    await vi.advanceTimersByTimeAsync(150);
    expect(drawn).toEqual([null]);
    expect((await thumbs.get('f1'))?.url).toBe('data:image/png;base64,AQID');
    expect(told).toEqual(['f1']);
    // A change right after waits for the minimum interval.
    now = 200;
    store.getState().apply('Rename', (doc) => ({ ...doc, nodes: { ...doc.nodes, [page]: { ...doc.nodes[page], name: 'P' } as never } }));
    await vi.advanceTimersByTimeAsync(500);
    expect(drawn).toHaveLength(1);
    now = 1200;
    await vi.advanceTimersByTimeAsync(600);
    expect(drawn).toHaveLength(2);
    writer.stop();
    stopTold();
  });

  it('shows all of a design on the card, whatever its shape, and gives a copy the same picture', async () => {
    expect(placeOnCard(400, 1000)).toEqual({ x: 150, y: 0, width: 100, height: 250 });
    expect(placeOnCard(400, 100)).toEqual({ x: 0, y: 75, width: 400, height: 100 });
    const thumbs = memoryThumbnails();
    await thumbs.put({ id: 'a', url: 'data:a', nodeId: null, updatedAt: 'now' });
    await copyThumbnail('a', 'b', thumbs);
    await copyThumbnail('none', 'c', thumbs);
    expect(await thumbs.get('b')).toMatchObject({ id: 'b', url: 'data:a' });
    expect(await thumbs.get('c')).toBeNull();
  });

  it('"Set as thumbnail" draws the chosen frame from then on, and can go back to the first page', async () => {
    const { store, frame } = editor();
    const thumbs = memoryThumbnails();
    const drawn: (string | null)[] = [];
    const writer = startThumbnailWriter(store, 'f2', async (_doc, nodeId) => (drawn.push(nodeId), new Uint8Array([9])), thumbs, { idleMs: 1e9, minIntervalMs: 1e9, now: () => 0 });
    await setThumbnailFrame('f2', frame, writer, thumbs);
    expect(drawn.at(-1)).toBe(frame);
    expect((await thumbs.get('f2'))?.nodeId).toBe(frame);
    await setThumbnailFrame('f2', null, writer, thumbs);
    expect(drawn.at(-1)).toBeNull();
    // A chosen frame that was deleted falls back to the first page.
    await setThumbnailFrame('f2', 'gone', writer, thumbs);
    expect(drawn.at(-1)).toBeNull();
    writer.stop();
  });
});
