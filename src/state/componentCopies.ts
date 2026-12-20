import { componentCopyText, hasPendingComponentCopies, rememberComponentCopy, sha256HexSync, takePendingComponentCopies } from '../core';
import { inflateRaw } from '../persistence/compression';
import type { EditorStore } from './editorStore';

/**
 * Where copies of deleted main components kept as assets go and come from
 * (src/core/components/componentCopies.ts): an edit makes the copy and its
 * compressed bytes at once; this stores them in the asset store shortly
 * after (and uploads them for a shared file), and reads a copy back when
 * "Restore component" needs one this session does not have.
 */
export interface ComponentCopyPlace {
  save(hash: string, asset: { mimeType: string; bytes: ArrayBuffer }): Promise<void>;
  load(hash: string): Promise<{ bytes: ArrayBuffer } | null>;
  /** For a shared file: sends stored assets to the server. */
  upload?(hashes: readonly string[]): void;
}

let place: ComponentCopyPlace | null = null;

/** Stores the copies made since the last time (none when nothing is connected). Returns their hashes. */
export async function flushComponentCopies(target: ComponentCopyPlace | null = place): Promise<string[]> {
  if (!target || !hasPendingComponentCopies()) return [];
  const copies = takePendingComponentCopies();
  const saved: string[] = [];
  for (const copy of copies) {
    const bytes = new Uint8Array(copy.bytes.byteLength);
    bytes.set(copy.bytes);
    try {
      await target.save(copy.hash, { mimeType: copy.mimeType, bytes: bytes.buffer });
      saved.push(copy.hash);
    } catch {
      // Not stored: the copy stays known this session (and in a file saved to disk, which reads it from here).
    }
  }
  if (saved.length > 0) target.upload?.(saved);
  return saved;
}

/** Connects the store to where copies are kept: copies made by edits are stored as they come. Returns the disconnect. */
export function connectComponentCopies(store: EditorStore, target: ComponentCopyPlace): () => void {
  place = target;
  void flushComponentCopies(target);
  const unsubscribe = store.subscribe(() => {
    if (hasPendingComponentCopies()) void flushComponentCopies(target);
  });
  return () => {
    unsubscribe();
    if (place === target) place = null;
  };
}

/** Reads a copy back from where copies are kept (checked against its hash). Whether it is now known. */
export async function loadComponentCopy(hash: string, target: ComponentCopyPlace | null = place): Promise<boolean> {
  if (componentCopyText(hash) !== undefined) return true;
  if (!target) return false;
  try {
    const asset = await target.load(hash);
    if (!asset) return false;
    const bytes = new Uint8Array(asset.bytes);
    if (sha256HexSync(bytes) !== hash) return false;
    rememberComponentCopy(hash, new TextDecoder().decode(await inflateRaw(bytes, 64 * 1024 * 1024)));
    return true;
  } catch {
    return false;
  }
}
