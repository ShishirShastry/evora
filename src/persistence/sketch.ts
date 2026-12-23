import { approximateMeasurer, createId, isSoundAsset, isVideoMimeType, readSketch, referencedAssetHashes, sha256Hex, slidesNotWritten, toFile, writeSketch, type Document, type TextMeasurer } from '../core';
import { inflateRaw } from './compression';
import type { DocumentStorage } from './storage';

/**
 * Sketch `.sketch` files to and from the files kept on this device: what the
 * core reads becomes a new local file with its pictures stored, and a local
 * file is written with the bytes of the pictures it uses.
 */

/** Whether a file is a Sketch file: by its name (a `.sketch` archive). */
export function looksLikeSketch(name: string): boolean {
  return /\.sketch$/i.test(name);
}

/** Reads a `.sketch` file into a new local file. Returns its ID and what was not converted. Throws a `SketchError` when it cannot be read. */
export async function importSketchBytes(storage: DocumentStorage, bytes: Uint8Array, fileName: string, measurer?: TextMeasurer): Promise<{ id: string; notConverted: string[] }> {
  const name = fileName.replace(/\.sketch$/i, '') || 'Sketch file';
  const read = await readSketch(bytes, name, { inflateRaw, sha256Hex, measurer: measurer ?? approximateMeasurer });
  for (const hash in read.images) {
    const image = read.images[hash] as { mimeType: string; bytes: Uint8Array };
    const copy = new Uint8Array(image.bytes.byteLength);
    copy.set(image.bytes);
    await storage.saveAsset(hash, { mimeType: image.mimeType, bytes: copy.buffer });
  }
  const now = new Date().toISOString();
  const doc: Document = { ...read.doc, id: createId() };
  await storage.save(toFile(doc, { createdAt: now, updatedAt: now }));
  return { id: doc.id, notConverted: read.notConverted };
}

/** Writes a local document as a `.sketch` file, with the pictures on this device. */
export async function exportSketchBytes(storage: Pick<DocumentStorage, 'loadAsset'>, doc: Document): Promise<{ bytes: Uint8Array; notWritten: string[] }> {
  const images: Record<string, { bytes: Uint8Array }> = {};
  for (const hash of referencedAssetHashes(doc)) {
    const asset = await storage.loadAsset(hash);
    // A video fill goes as its poster frame: the video itself is not written.
    if (asset && !isVideoMimeType(asset.mimeType) && !isSoundAsset(doc.assets[hash])) images[hash] = { bytes: new Uint8Array(asset.bytes) };
  }
  const out = writeSketch(doc, images);
  return { ...out, notWritten: [...out.notWritten, ...slidesNotWritten(doc)] };
}
