import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flatKit } from '../../bench/documents';
import { addLayer, deleteNodes, idsOf, patchNode, toFile, type Document, type NodeId } from '../core';
import { IndexedDbStorage } from './indexedDbStorage';
import { LARGE_DOCUMENT } from './parts';
import { LocalVersionStore } from './versions';

let count = 0;
const meta = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
const kit = flatKit(5_200);
const page = kit.pageId;
/** The same nodes in the same order. */
const expectSame = (a: Document | undefined, b: Document): void => {
  expect(Object.keys(a?.nodes ?? {})).toEqual(Object.keys(b.nodes));
  expect(JSON.stringify(a) === JSON.stringify(b)).toBe(true);
};

afterEach(() => vi.restoreAllMocks());

/** The keys written into the documents store while `run` runs. */
async function writes(run: () => Promise<unknown>): Promise<IDBValidKey[]> {
  const keys: IDBValidKey[] = [];
  const put = IDBObjectStore.prototype.put;
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    if (key !== undefined) keys.push(key);
    return key === undefined ? put.call(this, value) : put.call(this, value, key);
  });
  await run();
  spy.mockRestore();
  return keys;
}

describe('a large file in local storage', () => {
  it('is kept in parts, comes back as it was, and only what changed is written again', async () => {
    expect(idsOf(kit.doc.nodes).length).toBeGreaterThan(LARGE_DOCUMENT);
    const name = `parts-${count++}`;
    const storage = new IndexedDbStorage(indexedDB, name);
    const id = kit.doc.id;
    const first = await writes(() => storage.save(toFile(kit.doc, meta)));
    expect(first).toContain(id);
    expect(first.length).toBeGreaterThan(5);
    expectSame((await storage.load(id))?.document, kit.doc);
    expect((await storage.load(id)) as object).not.toHaveProperty('parts');

    const loaded = (await storage.load(id))?.document as Document;
    const moved = patchNode(loaded, kit.instances[3] as NodeId, { x: 12345 });
    expect(await writes(() => storage.save(toFile(moved, meta)))).toHaveLength(2);
    const added = addLayer(moved, 'RECTANGLE', page, { x: 1 }).doc;
    const fewer = deleteNodes(added, [kit.instances[9] as NodeId, kit.instances[4000] as NodeId]);
    await storage.save(toFile(fewer, meta));
    expectSame((await storage.load(id))?.document, fewer);
    // Undone: what was deleted is at the end of the document now, and is kept there.
    const back = { ...fewer, nodes: { ...fewer.nodes, [kit.instances[9] as NodeId]: moved.nodes[kit.instances[9] as NodeId] } } as Document;
    await storage.save(toFile(back, meta));
    expectSame((await new IndexedDbStorage(indexedDB, name).load(id))?.document, back);
    expect((await storage.list()).map((each) => each.layerCount)).toEqual([idsOf(back.nodes).length - 1]);
  }, 60_000);

  it('is written whole when another tab saved it in between', async () => {
    const name = `parts-${count++}`;
    const [one, other] = [new IndexedDbStorage(indexedDB, name), new IndexedDbStorage(indexedDB, name)];
    await one.save(toFile(kit.doc, meta));
    const theirs = deleteNodes(kit.doc, kit.instances.slice(0, 3000));
    await other.save(toFile(theirs, meta));
    const mine = patchNode(kit.doc, kit.instances[5] as NodeId, { x: 5 });
    await one.save(toFile(mine, meta));
    expectSame((await other.load(kit.doc.id))?.document, mine);
  }, 60_000);

  it('leaves no parts behind when it becomes small or is deleted', async () => {
    const name = `parts-${count++}`;
    const storage = new IndexedDbStorage(indexedDB, name);
    const keys = async (): Promise<IDBValidKey[]> => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => resolve(req.result);
      });
      const found = await new Promise<IDBValidKey[]>((resolve) => {
        const req = db.transaction('documents').objectStore('documents').getAllKeys();
        req.onsuccess = () => resolve(req.result);
      });
      db.close();
      return found;
    };
    await storage.save(toFile(kit.doc, meta));
    const small = { ...kit.doc, nodes: { [page]: kit.doc.nodes[page] } } as Document;
    await storage.save(toFile(small, meta));
    expect(await keys()).toEqual([kit.doc.id]);
    expectSame((await storage.load(kit.doc.id))?.document, small);
    await storage.save(toFile(kit.doc, meta));
    await storage.remove(kit.doc.id);
    expect(await keys()).toEqual([]);
  }, 60_000);

  it('falls back to parts when the browser refuses a value for its size', async () => {
    const storage = new IndexedDbStorage(indexedDB, `parts-${count++}`);
    const { doc } = flatKit(200);
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: { document?: Document }, key?: IDBValidKey) {
      if (value.document && idsOf(value.document.nodes).length > 500) {
        this.transaction.abort();
        throw new DOMException('The serialized value is too large', 'UnknownError');
      }
      return key === undefined ? put.call(this, value) : put.call(this, value, key);
    });
    await storage.save(toFile(doc, meta));
    expectSame((await storage.load(doc.id))?.document, doc);
  });
});

it('keeps versions of a large file packed, and makes none when nothing changed', async () => {
  const versions = new LocalVersionStore(indexedDB, `parts-${count++}`);
  const made = await versions.checkpoint('file', kit.doc);
  expect(made).not.toBeNull();
  expect(await versions.checkpoint('file', { ...kit.doc })).toBeNull();
  expectSame((await versions.content(made?.id as string)) as Document, kit.doc);
  const moved = patchNode(kit.doc, kit.instances[3] as NodeId, { x: 12345 });
  const next = await versions.checkpoint('file', moved);
  expectSame((await versions.content(next?.id as string)) as Document, moved);
  await versions.remove(made?.id as string);
  expect(await versions.content(made?.id as string)).toBeNull();
  expect(await versions.list('file')).toHaveLength(1);
}, 60_000);

it('gives up a version of a large file that is abandoned before it is made', async () => {
  const versions = new LocalVersionStore(indexedDB, `parts-${count++}`);
  let asked = 0;
  expect(await versions.checkpoint('file', kit.doc, undefined, () => ++asked > 2)).toBeNull();
  expect(asked).toBe(3);
  expect(await versions.list('file')).toEqual([]);
  expect(await versions.checkpoint('file', kit.doc, undefined, () => false)).not.toBeNull();
}, 60_000);
