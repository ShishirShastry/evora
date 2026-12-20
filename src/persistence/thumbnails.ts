/**
 * File thumbnails kept on this device, for the file browser: a small PNG of
 * the file's chosen frame (Set as thumbnail) or its first page, made by the
 * editor while the file is open. Shared files get one too once opened here.
 * Kept in its own IndexedDB database, apart from the files, so a thumbnail
 * never touches a file's own data; without IndexedDB, only for this session.
 */

export interface ThumbnailRecord {
  /** The file's or shared document's ID. */
  id: string;
  /** A `data:image/png;base64,…` URL. */
  url: string;
  /** The frame chosen with "Set as thumbnail", or null for the first page. */
  nodeId: string | null;
  updatedAt: string;
}

export interface ThumbnailStore {
  get(id: string): Promise<ThumbnailRecord | null>;
  put(record: ThumbnailRecord): Promise<void>;
  remove(id: string): Promise<void>;
}

const DB_NAME = 'evora-thumbnails';
const STORE = 'thumbnails';

export function memoryThumbnails(): ThumbnailStore {
  const held = new Map<string, ThumbnailRecord>();
  return {
    get: async (id) => held.get(id) ?? null,
    put: async (record) => void held.set(record.id, record),
    remove: async (id) => void held.delete(id),
  };
}

export function indexedDbThumbnails(factory: IDBFactory): ThumbnailStore {
  let opening: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> =>
    (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Thumbnails could not be opened'));
    }));
  const run = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const request = work(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Thumbnail storage failed'));
    });
  };
  return {
    get: async (id) => ((await run('readonly', (store) => store.get(id))) as ThumbnailRecord | undefined) ?? null,
    put: async (record) => void (await run('readwrite', (store) => store.put(record))),
    remove: async (id) => void (await run('readwrite', (store) => store.delete(id))),
  };
}

let shared: ThumbnailStore | null = null;

/** This device's thumbnails. */
export function deviceThumbnails(): ThumbnailStore {
  if (!shared) shared = typeof indexedDB === 'undefined' ? memoryThumbnails() : indexedDbThumbnails(indexedDB);
  return shared;
}

/** Puts another store in place of this device's (tests). */
export function setDeviceThumbnails(store: ThumbnailStore | null): void {
  shared = store;
}

/** Listeners told when a thumbnail changes, so cards on screen show it at once. */
const listeners = new Set<(id: string) => void>();
export function onThumbnailChange(listener: (id: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function thumbnailChanged(id: string): void {
  for (const listener of listeners) listener(id);
}
