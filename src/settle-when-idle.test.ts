import { afterEach, describe, expect, it, vi } from 'vitest';
import { flatKit } from '../bench/documents';
import { addLayer, approximateMeasurer, getPages, knownInOrder, type Document, type NodeId } from './core';
import { createEditorStore } from './state/editorStore';
import { readyForEdits, settleWhenIdle } from './state/settleWhenIdle';

const { doc } = flatKit(1000);
const opened = (): Document => ({ ...doc, nodes: { ...doc.nodes } });
const draw = (from: Document): Document => addLayer(from, 'RECTANGLE', (getPages(from)[0] as { id: NodeId }).id, { name: 'Drawn', width: 50, height: 50 }).doc;

afterEach(() => vi.unstubAllGlobals());

describe('a large file just opened', () => {
  it('is made ready for its first edit while nothing else happens', async () => {
    const store = createEditorStore(opened());
    const start = store.getState().doc;
    settleWhenIdle(store, approximateMeasurer);
    expect(knownInOrder(start, approximateMeasurer)).toBe(false);
    await readyForEdits(store);
    expect(knownInOrder(start, approximateMeasurer)).toBe(true);
    expect(store.getState().doc).toBe(start);
  });

  it('is ready at once when it is edited before, and says so when it is closed', async () => {
    // A window that is never idle.
    const waiting: IdleRequestCallback[] = [];
    vi.stubGlobal('requestIdleCallback', (callback: IdleRequestCallback) => waiting.push(callback));
    vi.stubGlobal('cancelIdleCallback', () => undefined);
    const store = createEditorStore(opened());
    const start = store.getState().doc;
    const stop = settleWhenIdle(store, approximateMeasurer);
    // One step only.
    waiting.shift()?.({ didTimeout: false, timeRemaining: () => 0 });
    expect(knownInOrder(start, approximateMeasurer)).toBe(false);
    store.getState().apply('Draw', draw);
    expect(knownInOrder(start, approximateMeasurer)).toBe(true);
    waiting.shift()?.({ didTimeout: false, timeRemaining: () => 0 });
    await readyForEdits(store);
    expect(waiting).toHaveLength(0);

    const other = createEditorStore(opened());
    const close = settleWhenIdle(other, approximateMeasurer);
    let ready = false;
    const asked = readyForEdits(other).then(() => (ready = true));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(ready).toBe(false);
    close();
    await asked;
    stop();
  });

  it('does not hold up a small file', async () => {
    await readyForEdits(createEditorStore(flatKit(3).doc));
  });
});
