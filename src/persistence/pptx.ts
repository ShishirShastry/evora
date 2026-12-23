import { approximateMeasurer, createId, sha256Hex, toFile, type Document, type TextMeasurer } from '../core';
import { FormatImportError } from '../core/formats';
import { inflateRaw } from './compression';
import type { DocumentStorage } from './storage';

/** Whether a file is a PowerPoint file by its name. */
export const looksLikePptx = (name: string): boolean => /\.(pptx|ppsx|potx|pptm|ppsm|potm)$/i.test(name);

/** The largest PowerPoint file that is read. */
const MAX_PPTX_BYTES = 1024 * 2 ** 20;

/** Reads a PowerPoint file into a new local file of slides. Returns its ID and what was not brought over. Throws a `FormatImportError` when it cannot be read. */
export async function importPptxBytes(storage: DocumentStorage, bytes: Uint8Array, fileName: string, measurer?: TextMeasurer): Promise<{ id: string; notConverted: string[] }> {
  if (bytes.byteLength > MAX_PPTX_BYTES) throw new FormatImportError('This file is larger than 1 GB, which is more than is imported.');
  const name = fileName.replace(/^.*[\\/]/, '').replace(/\.[a-z]+$/i, '') || 'Slides';
  // Only fetched when somebody opens one.
  const { readPptx } = await import('../core/formats/pptx/pptxRead');
  const read = await readPptx(bytes, name, { inflateRaw, sha256Hex, measurer: measurer ?? approximateMeasurer, pause: () => new Promise((resolve) => setTimeout(resolve, 0)) });
  for (const [hash, image] of Object.entries(read.images)) {
    // A copy: the bytes may be a part of the whole archive, which would be stored with every picture.
    await storage.saveAsset(hash, { mimeType: image.mimeType, bytes: image.bytes.slice().buffer });
    delete read.images[hash];
  }
  const now = new Date().toISOString();
  const doc: Document = { ...read.doc, id: createId() };
  await storage.save(toFile(doc, { createdAt: now, updatedAt: now }));
  return { id: doc.id, notConverted: read.notConverted };
}
