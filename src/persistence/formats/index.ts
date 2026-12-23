import { approximateMeasurer, createDocument, createId, readZip, restoreLayout, sha256Hex, toFile, writeZip, type Document, type NodeId, type TextMeasurer } from '../../core';
import {
  aepToDesign,
  designToDocument,
  detectDesignFormat,
  DESIGN_EXPORTS,
  FormatImportError,
  isLottieJson,
  isPenJson,
  readAepProject,
  readDotLottie,
  readEpDesign,
  readHtmlDesign,
  readLottieDesign,
  readPenDesign,
  writeAeScript,
  writeDotLottie,
  writeEpXml,
  writeFramerData,
  writeLottieJson,
  writePenJson,
  type DesignExport,
  type DesignFormat,
  type HtmlSnapshot,
  type ImportedDesign,
  type PsdWriteEnvironment,
} from '../../core/formats';
import { inflateRaw } from '../compression';
import type { DocumentStorage } from '../storage';
import { pageOfArchive, resolveFile, type PageFiles } from './html';

/**
 * Reading and writing other apps' files (src/core/formats does the
 * converting): Photoshop, Lottie and After Effects, web pages and Framer,
 * Pencil. A file read becomes a design (`ImportedDesign`) that is made into a
 * new local file or placed on the open page; a frame is written as bytes to
 * save or download, with what could not be written in words.
 */

export const MAX_DESIGN_BYTES = 1024 * 2 ** 20;

/** Lays a web page out (in a browser: `snapshotPage`); missing where there is no browser. */
export type PageSnapshotter = (page: PageFiles) => Promise<HtmlSnapshot>;

export interface DesignReadOptions {
  measurer?: TextMeasurer;
  /** For web pages; without it a page cannot be read. */
  snapshot?: PageSnapshotter;
}

/** gunzip, by the platform's DecompressionStream, with a limit on what it gives. */
export async function gunzip(bytes: Uint8Array, limit = 512 * 2 ** 20): Promise<Uint8Array> {
  const stream = new DecompressionStream('gzip') as unknown as { readable: ReadableStream<Uint8Array>; writable: WritableStream<BufferSource> };
  const writer = stream.writable.getWriter();
  const written = writer.write(bytes as unknown as BufferSource).then(() => writer.close());
  written.catch(() => undefined);
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new FormatImportError('The compressed file unpacks to more than is read.');
    }
  }
  await written;
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

const hash = (bytes: Uint8Array): Promise<string> => sha256Hex(bytes);
const baseName = (fileName: string): string => fileName.replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]+$/i, '') || 'Imported';

function parseJson(bytes: Uint8Array, what: string): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes).replace(/^\uFEFF/, ''));
  } catch {
    throw new FormatImportError(`This ${what} file is not valid JSON.`);
  }
}

/** Which of the other apps' formats a file is (null: none of them). */
export function designFormatOf(name: string, bytes: Uint8Array): DesignFormat | null {
  return detectDesignFormat(name, bytes);
}

/** Reads a file of another app into a design. Throws a `FormatImportError` with a message for people. */
export async function readDesignBytes(bytes: Uint8Array, fileName: string, options: DesignReadOptions = {}): Promise<ImportedDesign> {
  if (bytes.byteLength > MAX_DESIGN_BYTES) throw new FormatImportError('This file is larger than 1 GB, which is more than is imported.');
  const format = detectDesignFormat(fileName, bytes);
  const name = baseName(fileName);
  switch (format) {
    case 'psd': {
      const { readPsdBytes } = await import('./psd');
      return readPsdBytes(bytes, name);
    }
    case 'lottie': {
      const json = parseJson(bytes, 'Lottie');
      if (!isLottieJson(json)) throw new FormatImportError('This JSON file is not a Lottie animation.');
      return readLottieDesign(json, { hash, name });
    }
    case 'dotlottie': {
      const bundle = await readDotLottie(bytes, inflateRaw);
      const design = await readLottieDesign(bundle.animation, { hash, name, files: bundle.file });
      if (bundle.animations.length > 1) design.warnings.push(`The file holds ${bundle.animations.length} animations; the first (or active) one was imported.`);
      return design;
    }
    case 'aep':
      return aepToDesign(readAepProject(bytes), name);
    case 'pen': {
      const json = parseJson(bytes, '.pen');
      if (!isPenJson(json)) throw new FormatImportError('This is not a Pencil (.pen) file.');
      return readPenDesign(json, { hash, name });
    }
    case 'ep':
      return readEpDesign(bytes, { hash, inflateRaw, gunzip }, name);
    case 'html': {
      let page: PageFiles | null;
      if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
        page = pageOfArchive(await readZip(bytes, inflateRaw, 512 * 2 ** 20));
        if (!page) throw new FormatImportError('This ZIP file holds no web page (.html).');
      } else page = { html: new TextDecoder().decode(bytes), files: new Map(), path: fileName.replace(/^.*[\\/]/, '') };
      if (!options.snapshot) throw new FormatImportError('Web pages can be imported only in the app, where they can be laid out.');
      const snapshot = await options.snapshot(page);
      const files = page.files;
      const from = page.path;
      return readHtmlDesign(snapshot, { hash, name: snapshot.title || name, files: (url) => resolveFile(files, from, url)?.bytes ?? files.get(url) ?? null });
    }
    default:
      throw new FormatImportError('This file is not one Evora imports from other apps (Photoshop, Lottie, After Effects, web pages, Pencil).');
  }
}

/** Stores a design's pictures with the device's assets. */
export async function saveDesignImages(storage: DocumentStorage, design: ImportedDesign): Promise<void> {
  for (const [key, image] of Object.entries(design.images)) {
    const copy = new Uint8Array(image.bytes.byteLength);
    copy.set(image.bytes);
    await storage.saveAsset(key, { mimeType: image.mimeType, bytes: copy.buffer });
  }
}

/** Lays out Auto Layout frames (and hugging text) an import made, as the editor would. */
export function settleDesignLayout(before: Document, after: Document, measurer?: TextMeasurer): Document {
  try {
    return restoreLayout(before, after, measurer ?? approximateMeasurer);
  } catch {
    return after;
  }
}

/** Reads a file of another app into a new local file. Returns its ID and what was left out. */
export async function importDesignBytes(storage: DocumentStorage, bytes: Uint8Array, fileName: string, options: DesignReadOptions = {}): Promise<{ id: string; notConverted: string[] }> {
  const design = await readDesignBytes(bytes, fileName, options);
  await saveDesignImages(storage, design);
  const name = baseName(fileName);
  const blank = createDocument(name);
  const made = designToDocument(blank, design, name);
  const doc: Document = { ...settleDesignLayout({ ...made, nodes: {} }, made, options.measurer), id: createId(), name };
  const now = new Date().toISOString();
  await storage.save(toFile(doc, { createdAt: now, updatedAt: now }));
  return { id: doc.id, notConverted: design.warnings };
}

// --------------------------------------------------------------------- exporting

export interface DesignExportEnvironment {
  loadAsset(hash: string): Promise<{ mimeType: string; bytes: ArrayBuffer } | null>;
  /** Draws layers, for Photoshop. */
  rasterize?: PsdWriteEnvironment['rasterize'];
  /** Measures text as it is drawn, for texts whose letters move one by one. */
  measurer?: TextMeasurer;
}

export interface DesignExportOptions {
  /** Photoshop: pixels per point (default 1). */
  scale?: number;
  /** Lottie: frames per second (default 60). */
  fps?: number;
  /** Pencil: the pages written (default: all). */
  pageIds?: readonly NodeId[];
}

export interface ExportedDesign {
  name: string;
  mimeType: string;
  bytes: Uint8Array;
  /** The extension the file is saved with (".zip" for a script with pictures). */
  extension: string;
  warnings: string[];
}

const safeName = (name: string): string => name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Untitled';
const json = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));

/** Writes a layer (or the file, for Pencil) in another app's format. */
export async function exportDesign(kind: DesignExport, doc: Document, nodeId: NodeId | null, env: DesignExportEnvironment, options: DesignExportOptions = {}): Promise<ExportedDesign> {
  const info = DESIGN_EXPORTS[kind];
  const node = nodeId ? doc.nodes[nodeId] : null;
  const base = safeName(node?.name ?? doc.name);
  const need = (): NodeId => {
    if (!nodeId || !node) throw new Error('Select a frame to export.');
    return nodeId;
  };
  switch (kind) {
    case 'psd': {
      if (!env.rasterize) throw new Error('Photoshop files can be written only in the app, where layers can be drawn.');
      const { writePsdBytes } = await import('./psd');
      const out = await writePsdBytes(doc, need(), { rasterize: env.rasterize }, options.scale ?? 1);
      return { name: `${base}.psd`, mimeType: info.mimeType, bytes: out.bytes, extension: '.psd', warnings: out.warnings };
    }
    case 'lottie': {
      const out = await writeLottieJson(doc, need(), env, { fps: options.fps });
      return { name: `${base}.json`, mimeType: info.mimeType, bytes: json(out.json), extension: '.json', warnings: out.warnings };
    }
    case 'dotlottie': {
      const out = await writeLottieJson(doc, need(), env, { fps: options.fps });
      return { name: `${base}.lottie`, mimeType: info.mimeType, bytes: writeDotLottie(out.json, base), extension: '.lottie', warnings: out.warnings };
    }
    case 'aejsx': {
      const out = await writeLottieJson(doc, need(), env, { fps: options.fps });
      const script = writeAeScript(out.json, base);
      const scriptBytes = new TextEncoder().encode(script.script);
      if (script.images.length === 0) return { name: `${base}.jsx`, mimeType: info.mimeType, bytes: scriptBytes, extension: '.jsx', warnings: out.warnings };
      // With pictures: the script and an images folder beside it, as one ZIP.
      const bytes = writeZip([{ name: `${base}.jsx`, bytes: scriptBytes }, ...script.images.map((image) => ({ name: `images/${image.name}`, bytes: image.bytes }))]);
      return { name: `${base} (After Effects).zip`, mimeType: 'application/zip', bytes, extension: '.zip', warnings: [...out.warnings, 'The pictures are in an “images” folder: unzip it and keep the folder next to the script.'] };
    }
    case 'framer': {
      const out = await writeFramerData(doc, need(), env);
      return { name: `${base}.evora-framer.json`, mimeType: info.mimeType, bytes: json(out.data), extension: '.json', warnings: out.warnings };
    }
    case 'pen': {
      const out = await writePenJson(doc, env, options.pageIds);
      return { name: `${safeName(doc.name)}.pen`, mimeType: info.mimeType, bytes: json(out.json), extension: '.pen', warnings: out.warnings };
    }
    case 'ep': {
      const out = await writeEpXml(doc, env, options.pageIds);
      return { name: `${safeName(doc.name)}.ep`, mimeType: info.mimeType, bytes: new TextEncoder().encode(out.xml), extension: '.ep', warnings: out.warnings };
    }
  }
}
