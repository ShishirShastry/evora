import { createId, type Document, type EvoraFile, type NodeMap } from '../core';
import { isLargeDocument, joined, movedTo, nodesOfPart, partition, partKey, partKeys, type Partition } from './parts';
import { summarize, type DocumentStorage, type FileSummary, type StoredAsset } from './storage';

const DB_NAME = 'evora';
/** Where files were kept before the application was renamed Evora. They are copied over the first time Evora's own storage is made. */
const LEGACY_DB_NAME = 'open-design';
/** Version 2 added the store for image assets. */
const DB_VERSION = 2;
const SUMMARIES = 'summaries';
const DOCUMENTS = 'documents';
const ASSETS = 'assets';

/** What is stored under a file's own key. A large document's layers are in parts beside it (parts.ts). */
type StoredFile = EvoraFile & {
  parts?: {
    count: number;
    /** New at every save: tells a tab whether the parts are still as it left them. */
    stamp: string;
  };
};

/** From this many layers, a file that the browser refuses to store in one piece is worth trying in parts. */
const WORTH_PARTS = 500;

/** What is in which part of a stored file. The layers themselves are not in it, so that it does not keep them. */
type Cut = Omit<Partition, 'nodes'> & { stamp: string };

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Local file storage in the browser's IndexedDB. Summaries and documents are
 * kept in separate object stores so the file browser can list files without
 * reading every document, and both are written in one transaction so they can
 * never disagree. Image assets have a store of their own, keyed by hash.
 */
export class IndexedDbStorage implements DocumentStorage {
  private db: Promise<IDBDatabase> | null = null;
  /**
   * For each file in parts that was read or written here, the layers as they are stored, for as long as something else
   * holds them (the editor and its autosave do). They must not be kept alive from here: a large file takes a gigabyte.
   */
  private readonly held = new Map<string, WeakRef<NodeMap>>();
  /** For such layers, what is in which part. */
  private readonly cuts = new WeakMap<NodeMap, Cut>();

  constructor(
    private readonly factory: IDBFactory = indexedDB,
    readonly name: string = DB_NAME,
    private readonly legacyName: string | null = name === DB_NAME ? LEGACY_DB_NAME : null,
  ) {}

  /**
   * Opens a database only if it already exists: one that does not is not made
   * (its creation is called off), and null is returned.
   */
  private openExisting(name: string): Promise<IDBDatabase | null> {
    return new Promise((resolve) => {
      const req = this.factory.open(name);
      req.onupgradeneeded = () => req.transaction?.abort();
      req.onsuccess = () => resolve(req.result);
      req.onerror = (event) => {
        event.preventDefault();
        resolve(null);
      };
      req.onblocked = () => resolve(null);
    });
  }

  /**
   * Copies every file, summary and image from the storage used before the
   * rename into this one. The old storage is left as it was, so nothing is
   * lost if anything here goes wrong.
   */
  private async importLegacy(db: IDBDatabase, legacyName: string): Promise<void> {
    const legacy = await this.openExisting(legacyName);
    if (!legacy) return;
    try {
      const stores = [SUMMARIES, DOCUMENTS, ASSETS].filter((store) => legacy.objectStoreNames.contains(store));
      if (stores.length === 0) return;
      const read = legacy.transaction(stores, 'readonly');
      const contents = await Promise.all(
        stores.map(async (store) => {
          const keys = await request(read.objectStore(store).getAllKeys());
          const values = await request(read.objectStore(store).getAll());
          return { store, keys, values };
        }),
      );
      const write = db.transaction(stores, 'readwrite');
      for (const { store, keys, values } of contents) {
        const target = write.objectStore(store);
        values.forEach((value, index) => {
          // Summaries carry their own key; files and images are stored under theirs.
          if (target.keyPath !== null) target.put(value);
          else target.put(value, keys[index]);
        });
      }
      await done(write);
    } finally {
      legacy.close();
    }
  }

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      this.db = new Promise<IDBDatabase>((resolve, reject) => {
        const req = this.factory.open(this.name, DB_VERSION);
        let made = false;
        req.onupgradeneeded = (event) => {
          made = event.oldVersion === 0;
          // Each store is created if it is missing, so this handles a brand-new
          // database and every older version of it alike. Nothing is ever dropped.
          const db = req.result;
          if (!db.objectStoreNames.contains(SUMMARIES)) db.createObjectStore(SUMMARIES, { keyPath: 'id' });
          if (!db.objectStoreNames.contains(DOCUMENTS)) db.createObjectStore(DOCUMENTS);
          if (!db.objectStoreNames.contains(ASSETS)) db.createObjectStore(ASSETS);
        };
        req.onsuccess = () => {
          const db = req.result;
          // Made just now: the files kept under the application's old name are brought over first.
          if (made && this.legacyName) this.importLegacy(db, this.legacyName).then(() => resolve(db), () => resolve(db));
          else resolve(db);
        };
        req.onerror = () => reject(req.error ?? new Error('Could not open local storage'));
        req.onblocked = () => reject(new Error('Local storage is blocked by another tab'));
      });
      // Let a later call retry if opening failed.
      this.db.catch(() => {
        this.db = null;
      });
    }
    return this.db;
  }

  async list(): Promise<FileSummary[]> {
    const db = await this.open();
    return request(db.transaction(SUMMARIES, 'readonly').objectStore(SUMMARIES).getAll() as IDBRequest<FileSummary[]>);
  }

  async load(id: string): Promise<EvoraFile | null> {
    const db = await this.open();
    const file = await request(
      db.transaction(DOCUMENTS, 'readonly').objectStore(DOCUMENTS).get(id) as IDBRequest<StoredFile | undefined>,
    );
    if (!file?.parts) return file ?? null;
    return this.loadParts(db, id);
  }

  private async loadParts(db: IDBDatabase, id: string): Promise<EvoraFile | null> {
    // Read again with the parts, in one transaction, so that all are of the same save.
    const store = db.transaction(DOCUMENTS, 'readonly').objectStore(DOCUMENTS);
    const stored = await request(store.get(id) as IDBRequest<StoredFile | undefined>);
    if (!stored?.parts) return stored ?? null;
    const { parts, ...file } = stored;
    const read: EvoraFile['document']['nodes'][] = [];
    for (let i = 0; i < parts.count; i++) {
      const part = await request(store.get(partKey(id, i)) as IDBRequest<EvoraFile['document']['nodes'] | undefined>);
      if (!part) throw new Error('A part of this file is missing from local storage');
      read.push(part);
    }
    const { nodes, ...cut } = joined(read);
    this.hold(id, nodes, { ...cut, stamp: parts.stamp });
    return { ...file, document: { ...file.document, nodes } };
  }

  private hold(id: string, nodes: NodeMap, cut: Cut): void {
    this.held.set(id, new WeakRef(nodes));
    this.cuts.set(nodes, cut);
  }

  opened(raw: EvoraFile, doc: Document): void {
    const cut = this.cuts.get(raw.document.nodes);
    if (cut && this.held.get(doc.id)?.deref() === raw.document.nodes) this.hold(doc.id, doc.nodes, cut);
  }

  async save(file: EvoraFile): Promise<void> {
    const db = await this.open();
    if (isLargeDocument(file.document)) return this.saveParts(db, file);
    try {
      const tx = db.transaction([SUMMARIES, DOCUMENTS], 'readwrite');
      const finished = done(tx);
      finished.catch(() => undefined);
      const id = file.document.id;
      this.held.delete(id);
      tx.objectStore(SUMMARIES).put(summarize(file));
      // It may have been a large file before.
      tx.objectStore(DOCUMENTS).delete(partKeys(id));
      tx.objectStore(DOCUMENTS).put(file, id);
      await finished;
    } catch (error) {
      // Few layers can be too much for one value too, when they hold very large drawings.
      if (Object.keys(file.document.nodes).length < WORTH_PARTS) throw error;
      await this.saveParts(db, file, WORTH_PARTS / 5);
    }
  }

  /** Saves a file with its layers in parts, and writes only the parts that changed since this tab last read or wrote it. */
  private async saveParts(db: IDBDatabase, file: EvoraFile, size?: number): Promise<void> {
    const id = file.document.id;
    const nodes = this.held.get(id)?.deref();
    const kept = nodes && this.cuts.get(nodes);
    const known = nodes && kept ? { ...kept, nodes } : undefined;
    // Should this fail, the next save writes everything.
    this.held.delete(id);
    const tx = db.transaction([SUMMARIES, DOCUMENTS], 'readwrite');
    const finished = done(tx);
    finished.catch(() => undefined);
    const store = tx.objectStore(DOCUMENTS);
    let cut: Partition;
    let write: number[];
    // Another tab may have saved the file since: then its parts are not the ones known here. (The key alone would not tell.)
    const stored = known ? await request(store.get(id) as IDBRequest<StoredFile | undefined>) : undefined;
    if (known && stored?.parts?.stamp === known.stamp) {
      const moved = movedTo(known, file.document.nodes, size);
      cut = moved.next;
      write = moved.dirty;
    } else {
      store.delete(partKeys(id));
      cut = partition(file.document.nodes, size);
      write = cut.members.map((_, index) => index);
    }
    // One at a time: a large file's parts together would take a great deal of memory, and the page can answer in between.
    for (const index of write) await request(store.put(nodesOfPart(cut, index), partKey(id, index)));
    const stamp = createId();
    const record: StoredFile = { ...file, document: { ...file.document, nodes: {} }, parts: { count: cut.members.length, stamp } };
    store.put(record, id);
    tx.objectStore(SUMMARIES).put(summarize(file));
    await finished;
    this.hold(id, file.document.nodes, { members: cut.members, partOf: cut.partOf, stamp });
  }

  async remove(id: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction([SUMMARIES, DOCUMENTS], 'readwrite');
    tx.objectStore(DOCUMENTS).delete(id);
    tx.objectStore(DOCUMENTS).delete(partKeys(id));
    this.held.delete(id);
    tx.objectStore(SUMMARIES).delete(id);
    await done(tx);
  }

  async saveAsset(hash: string, asset: StoredAsset): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(ASSETS, 'readwrite');
    tx.objectStore(ASSETS).put({ mimeType: asset.mimeType, bytes: asset.bytes }, hash);
    await done(tx);
  }

  async loadAsset(hash: string): Promise<StoredAsset | null> {
    const db = await this.open();
    const asset = await request(db.transaction(ASSETS, 'readonly').objectStore(ASSETS).get(hash) as IDBRequest<StoredAsset | undefined>);
    return asset ?? null;
  }

  async removeAsset(hash: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(ASSETS, 'readwrite');
    tx.objectStore(ASSETS).delete(hash);
    await done(tx);
  }

  /** Closes the connection. Used by tests. */
  async close(): Promise<void> {
    if (!this.db) return;
    (await this.db).close();
    this.db = null;
  }
}
