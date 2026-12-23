import { afterEach, describe, expect, it, vi } from 'vitest';
import { flatKit } from '../bench/documents';
import { addLayer, createDocument, getPages, idsOf, isLayer, patchNode, serializeFile, serializeInPieces, solidPaint, toFile, type Document, type DesignNode, type LayerPatch, type NodeId } from './core';
import { exportFigBytes } from './persistence/fig';
import { exportFileBytes, exportFileText } from './persistence/files';
import { exportSketchBytes } from './persistence/sketch';
import { MemoryStorage } from './persistence/storage';
import { copiesSaved, copiesUnderWay, onCopiesChange, writeCopy } from './state/saveCopy';
import type { CopyReply, CopyRequest } from './state/saveCopy.worker';

/** A small PNG. */
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));

/** Runs the worker's code here, with messages that are copied as between threads. */
class HereWorker {
  static made: HereWorker[] = [];
  /** The most layers that came in one message, and how many came. */
  largest = 0;
  layers = 0;
  terminated = false;
  onmessage: ((event: { data: CopyReply }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  onerror: ((event: { message: string; preventDefault(): void }) => void) | null = null;
  private readonly scope: { onmessage?: (event: { data: CopyRequest }) => void; postMessage(message: CopyReply, options?: { transfer?: Transferable[] }): void };
  private readonly ready: Promise<unknown>;

  constructor() {
    HereWorker.made.push(this);
    this.scope = {
      postMessage: (message, options) => {
        const data = structuredClone(message, options);
        queueMicrotask(() => !this.terminated && this.onmessage?.({ data }));
      },
    };
    vi.resetModules();
    vi.stubGlobal('self', this.scope);
    this.ready = import('./state/saveCopy.worker');
  }
  postMessage(message: CopyRequest): void {
    const data = structuredClone(message);
    if (data.type === 'nodes') {
      const count = Object.keys(data.nodes).length;
      this.largest = Math.max(this.largest, count);
      this.layers += count;
    }
    void this.ready.then(() => setTimeout(() => !this.terminated && this.scope.onmessage?.({ data })));
  }
  terminate(): void {
    this.terminated = true;
  }
}

/** A document large enough for a worker, with a picture. */
async function large(): Promise<{ doc: Document; storage: MemoryStorage }> {
  const storage = new MemoryStorage();
  await storage.saveAsset('picture', { mimeType: 'image/png', bytes: PNG.slice().buffer });
  let { doc } = flatKit(2500);
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const image = { ...solidPaint({ r: 0, g: 0, b: 0 }), type: 'IMAGE', imageHash: 'picture', scaleMode: 'FILL', tileScale: 1, exposure: 0, contrast: 0, saturation: 0 };
  doc = { ...addLayer(doc, 'RECTANGLE', pageId, { fills: [image] } as unknown as LayerPatch).doc, assets: { picture: { mimeType: 'image/png', width: 1, height: 1, name: 'Dot' } } };
  expect(idsOf(doc.nodes).length).toBeGreaterThan(5000);
  return { doc, storage };
}

afterEach(() => {
  vi.unstubAllGlobals();
  HereWorker.made = [];
});

describe('saving a copy of a large file in a worker', () => {
  it.each(['fig', 'sketch'] as const)('gives the same .%s file, a few layers at a time', async (format) => {
    const { doc, storage } = await large();
    // (A Sketch file has IDs made at random.)
    let made = 0;
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-${String(made++).padStart(12, '0')}`);
    const here = await (format === 'fig' ? exportFigBytes : exportSketchBytes)(storage, doc);
    made = 0;
    vi.stubGlobal('Worker', HereWorker);
    const told = vi.fn();
    const stop = onCopiesChange(told);
    const saving = writeCopy(format, storage, doc);
    expect(copiesUnderWay()).toBe(true);
    const there = await saving;
    await copiesSaved();
    stop();
    expect(copiesUnderWay()).toBe(false);
    expect(told).toHaveBeenCalledTimes(2);
    const [worker] = HereWorker.made;
    expect(worker?.layers).toBe(idsOf(doc.nodes).length);
    expect(worker?.largest).toBeLessThanOrEqual(4000);
    expect(worker?.terminated).toBe(true);
    expect(there.notWritten).toEqual(here.notWritten);
    expect(Buffer.from(there.bytes).equals(Buffer.from(here.bytes))).toBe(true);
  }, 60_000);

  it('leaves out what is edited meanwhile', async () => {
    const { doc, storage } = await large();
    const here = await exportFigBytes(storage, doc);
    vi.stubGlobal('Worker', HereWorker);
    const saving = writeCopy('fig', storage, doc);
    let edited = doc;
    for (const id of idsOf(doc.nodes).slice(-20)) if (isLayer(doc.nodes[id])) edited = patchNode(edited, id, { x: 999, name: 'Changed' });
    expect(edited).not.toBe(doc);
    expect(Buffer.from((await saving).bytes).equals(Buffer.from(here.bytes))).toBe(true);
  }, 60_000);

  it('writes it here when no worker starts, and says so when one fails on the way', async () => {
    const { doc, storage } = await large();
    const here = await exportFigBytes(storage, doc);
    vi.stubGlobal('Worker', class { constructor() { throw new Error('none'); } });
    expect((await writeCopy('fig', storage, doc)).bytes.length).toBe(here.bytes.length);
    class NeverStarts extends HereWorker {
      override postMessage(): void {
        queueMicrotask(() => this.onerror?.({ message: 'blocked', preventDefault: () => undefined }));
      }
    }
    vi.stubGlobal('Worker', NeverStarts);
    expect((await writeCopy('fig', storage, doc)).bytes.length).toBe(here.bytes.length);
    class Dies extends HereWorker {
      override postMessage(message: CopyRequest): void {
        if (message.type === 'write') queueMicrotask(() => this.onerror?.({ message: 'out of memory', preventDefault: () => undefined }));
        else super.postMessage(message);
      }
    }
    vi.stubGlobal('Worker', Dies);
    await expect(writeCopy('fig', storage, doc)).rejects.toThrow('out of memory');
    vi.stubGlobal('Worker', HereWorker);
    await expect(writeCopy('fig', { loadAsset: async () => Promise.reject(new Error('unreadable')) }, doc)).rejects.toThrow('unreadable');
    expect(HereWorker.made.at(-1)?.terminated).toBe(true);
    expect(copiesUnderWay()).toBe(false);
  }, 60_000);

  it('does not start one for a small file', async () => {
    const worker = vi.fn();
    vi.stubGlobal('Worker', worker);
    await writeCopy('fig', new MemoryStorage(), createDocument('Small'));
    expect(worker).not.toHaveBeenCalled();
  });
});

describe('an .evora file written a piece at a time', () => {
  const meta = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' };

  it('is the same text to the letter', async () => {
    const { doc, storage } = await large();
    const odd = { ...doc, name: 'Ünïcode "quoted" 🙂', missing: undefined } as unknown as Document;
    for (const each of [odd, createDocument('Small'), { ...doc, nodes: {} }]) {
      for (const file of [toFile(each, meta), { ...toFile(each, meta), assetData: { a: 'AAAA', b: 'BB==' } }, { ...toFile(each, meta), assetData: {} }]) expect([...serializeInPieces(file)].join('')).toBe(serializeFile(file));
    }
    expect(new TextDecoder().decode(await exportFileBytes(storage, odd, meta))).toBe(await exportFileText(storage, odd, meta));
  });

  it('for a file kept in parts too, and lets the window answer meanwhile', async () => {
    const storage = new MemoryStorage();
    const { doc } = flatKit(1);
    const some = Object.values(doc.nodes).filter(isLayer)[0] as DesignNode;
    const nodes: Record<NodeId, DesignNode> = { ...doc.nodes };
    for (let i = 0; i < 25_000; i++) nodes[`n${i}`] = { ...some, id: `n${i}`, name: `Layer ${i} é` };
    const large = { ...doc, nodes };
    let turns = 0;
    const ticking = setInterval(() => turns++, 1);
    const bytes = await exportFileBytes(storage, large, meta);
    clearInterval(ticking);
    expect(turns).toBeGreaterThan(1);
    const whole = serializeFile(toFile(large, meta));
    expect(new TextDecoder().decode(bytes) === whole).toBe(true);
    expect((await exportFileText(storage, large, meta)) === whole).toBe(true);
  }, 60_000);
});
