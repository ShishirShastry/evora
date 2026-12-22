import { createId } from '../core';

/**
 * How the files on this device are kept in order: folders, which file is in
 * which, and the trash. It is kept beside the files (in localStorage), never
 * in them: files made before there were folders need no conversion, and
 * should this ever be lost, every file is simply listed again.
 */

export interface DeviceFolder {
  id: string;
  name: string;
  createdAt: string;
}

export interface DeviceFolders {
  folders: DeviceFolder[];
  /** The folder a file is in, by the file's ID. A file that is not here is in none. */
  places: Record<string, string>;
  /** When a file was moved to the trash, by its ID. */
  trash: Record<string, string>;
}

export const DEVICE_FOLDERS_KEY = 'evora:device-folders';
/** How long a file stays in the trash before it is deleted for good. */
export const TRASH_DAYS = 30;
const DAY = 86_400_000;

type KeyStore = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStore(): KeyStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function strings(value: unknown): Record<string, string> {
  return isRecord(value) ? (Object.fromEntries(Object.entries(value).filter(([, entry]) => typeof entry === 'string')) as Record<string, string>) : {};
}

export function parseDeviceFolders(text: string | null): DeviceFolders {
  let raw: unknown = null;
  try {
    raw = JSON.parse(text ?? 'null');
  } catch {
    // Damaged: every file is listed, in no folder.
  }
  if (!isRecord(raw)) return { folders: [], places: {}, trash: {} };
  const folders = (Array.isArray(raw.folders) ? raw.folders : []).filter(
    (folder): folder is DeviceFolder => isRecord(folder) && typeof folder.id === 'string' && typeof folder.name === 'string' && typeof folder.createdAt === 'string',
  );
  const known = new Set(folders.map((folder) => folder.id));
  return {
    folders,
    places: Object.fromEntries(Object.entries(strings(raw.places)).filter(([, folderId]) => known.has(folderId))),
    // A date that cannot be read would never pass, or pass at once: such a file is not in the trash.
    trash: Object.fromEntries(Object.entries(strings(raw.trash)).filter(([, at]) => !Number.isNaN(Date.parse(at)))),
  };
}

export function readDeviceFolders(store: KeyStore | null = defaultStore()): DeviceFolders {
  return parseDeviceFolders(store?.getItem(DEVICE_FOLDERS_KEY) ?? null);
}

const listeners = new Set<() => void>();

/** Writes a change. Throws when this device refuses it, so that a file is never said to be somewhere it is not. */
function change(make: (current: DeviceFolders) => DeviceFolders, store: KeyStore | null): void {
  if (!store) throw new Error('This browser does not let Evora keep folders on this device.');
  store.setItem(DEVICE_FOLDERS_KEY, JSON.stringify(make(readDeviceFolders(store))));
  for (const listener of listeners) listener();
}

function without(record: Record<string, string>, ids: readonly string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(record).filter(([id]) => !ids.includes(id)));
}

// ------------------------------------------------------------------ folders

export function createFolder(name: string, store = defaultStore()): DeviceFolder {
  const folder = { id: createId(), name: name.trim() || 'Untitled folder', createdAt: new Date().toISOString() };
  change((current) => ({ ...current, folders: [...current.folders, folder] }), store);
  return folder;
}

export function renameFolder(id: string, name: string, store = defaultStore()): void {
  if (!name.trim()) return;
  change((current) => ({ ...current, folders: current.folders.map((folder) => (folder.id === id ? { ...folder, name: name.trim() } : folder)) }), store);
}

/** Deletes a folder. Its files stay on this device, in no folder. */
export function deleteFolder(id: string, store = defaultStore()): void {
  change(
    (current) => ({
      ...current,
      folders: current.folders.filter((folder) => folder.id !== id),
      places: Object.fromEntries(Object.entries(current.places).filter(([, folderId]) => folderId !== id)),
    }),
    store,
  );
}

/** Puts files in a folder, or (with null) in none. */
export function moveToFolder(fileIds: readonly string[], folderId: string | null, store = defaultStore()): void {
  change((current) => ({ ...current, places: { ...without(current.places, fileIds), ...(folderId === null ? {} : Object.fromEntries(fileIds.map((id) => [id, folderId]))) } }), store);
}

// ------------------------------------------------------------------ the trash

export function moveToTrash(fileIds: readonly string[], store = defaultStore(), at: Date = new Date()): void {
  change((current) => ({ ...current, trash: { ...current.trash, ...Object.fromEntries(fileIds.map((id) => [id, at.toISOString()])) } }), store);
}

/** Takes files out of the trash, back into the folder each was in. */
export function restoreFromTrash(fileIds: readonly string[], store = defaultStore()): void {
  if (!fileIds.some((id) => id in readDeviceFolders(store).trash)) return;
  change((current) => ({ ...current, trash: without(current.trash, fileIds) }), store);
}

/** Forgets files that were deleted for good. */
export function forgetPlaces(fileIds: readonly string[], store = defaultStore()): void {
  change((current) => ({ ...current, places: without(current.places, fileIds), trash: without(current.trash, fileIds) }), store);
}

/** How many whole days a file has left in the trash. */
export function daysLeft(trashedAt: string, now: number = Date.now()): number {
  return Math.max(0, Math.ceil((Date.parse(trashedAt) + TRASH_DAYS * DAY - now) / DAY));
}

/**
 * What the trash is done with: the files to delete for good, 30 days after
 * they went in, and those changed since then (opened by a link, or in
 * another window), which someone is using: these leave the trash instead.
 */
export function trashDue(files: readonly { id: string; updatedAt: string }[], trash: Record<string, string>, now: number = Date.now()): { expired: string[]; inUse: string[] } {
  const expired: string[] = [];
  const inUse: string[] = [];
  for (const file of files) {
    const at = trash[file.id];
    if (at === undefined || Date.parse(at) + TRASH_DAYS * DAY > now) continue;
    (Date.parse(file.updatedAt) > Date.parse(at) ? inUse : expired).push(file.id);
  }
  return { expired, inUse };
}

// ------------------------------------------------------------------ being told of changes

/** Calls `listener` when the folders or the trash change, here or in another window. Returns how to stop. */
export function subscribeDeviceFolders(listener: () => void): () => void {
  const onStorage = (event: StorageEvent): void => {
    if (event.key === DEVICE_FOLDERS_KEY || event.key === null) listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** The folders and the trash as they are written, which changes exactly when they do (for useSyncExternalStore). */
export function deviceFoldersText(): string {
  return defaultStore()?.getItem(DEVICE_FOLDERS_KEY) ?? '';
}
