import { approximateMeasurer, createDocument, createId, PdfImportError, placePdf, readPdf, sha256Hex, toFile, type Document, type ImportedPdf, type PdfJsDocument, type TextMeasurer } from '../core';
import { deflateZlib } from './compression';
import type { DocumentStorage } from './storage';

/**
 * PDF files to layers (src/core/import/pdf.ts does the converting): PDF.js
 * (`pdfjs-dist`) is loaded only when a PDF is opened, reads the file in a
 * worker of its own, and hands each page over as drawing operations.
 */

/** The largest PDF file read (200 MB). */
export const MAX_PDF_BYTES = 200 * 1024 * 1024;

/** Whether a file is a PDF: by its type, its name or its first bytes ("%PDF-"). */
export function looksLikePdf(name: string, type: string, bytes?: Uint8Array): boolean {
  if (type === 'application/pdf' || /\.pdf$/i.test(name)) return true;
  return !!bytes && bytes.length >= 5 && String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-';
}

interface PdfJsModule {
  getDocument(options: Record<string, unknown>): { promise: Promise<PdfJsDocument>; destroy(): Promise<void> };
  GlobalWorkerOptions: { workerSrc: string };
  OPS: Record<string, number>;
  AnnotationMode: { DISABLE: number };
  PasswordException?: new (...args: never[]) => Error;
}

let loading: Promise<PdfJsModule> | null = null;

/** PDF.js, loaded once. In a browser it reads files in a worker; in Node (tests) on the same thread. */
export function loadPdfJs(): Promise<PdfJsModule> {
  loading ??= (async () => {
    const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJsModule;
    if (typeof window !== 'undefined' && typeof Worker === 'function' && !pdfjs.GlobalWorkerOptions.workerSrc) {
      const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    }
    return pdfjs;
  })();
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

/**
 * Reads a PDF file's pages into layers. Throws a `PdfImportError` with a
 * message for people when the file cannot be read (damaged, protected by a
 * password, too large).
 */
export async function readPdfBytes(bytes: Uint8Array, measurer?: TextMeasurer): Promise<ImportedPdf> {
  if (bytes.byteLength > MAX_PDF_BYTES) throw new PdfImportError(`This PDF file is larger than ${MAX_PDF_BYTES / 1024 / 1024} MB, which is more than is imported.`);
  const pdfjs = await loadPdfJs();
  // PDF.js takes the bytes over (it may move them to its worker): it is given a copy.
  const data = bytes.slice();
  let source: PdfJsDocument;
  let task: ReturnType<PdfJsModule['getDocument']>;
  try {
    task = pdfjs.getDocument({
      data,
      // Pictures as pixels rather than bitmaps the page would draw; no fonts installed in the page; no scripts, no network.
      isOffscreenCanvasSupported: false,
      isImageDecoderSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      isEvalSupported: false,
      enableXfa: false,
      stopAtErrors: false,
      verbosity: 0,
    });
    source = await task.promise;
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'PasswordException') throw new PdfImportError('This PDF file is protected by a password, so it cannot be imported.');
    throw new PdfImportError(`This PDF file could not be read. ${error instanceof Error ? error.message : ''}`.trim());
  }
  try {
    return await readPdf(source, {
      ops: pdfjs.OPS,
      annotationsOff: pdfjs.AnnotationMode.DISABLE,
      deflate: deflateZlib,
      sha256Hex: (b) => sha256Hex(b),
      measurer: measurer ?? approximateMeasurer,
    });
  } catch (error) {
    if (error instanceof PdfImportError) throw error;
    throw new PdfImportError(`This PDF file could not be read. ${error instanceof Error ? error.message : ''}`.trim());
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

/** The bytes of the pictures of an import, as the asset store keeps them. */
export async function savePdfImages(storage: DocumentStorage, imported: ImportedPdf): Promise<void> {
  for (const [hash, image] of Object.entries(imported.images)) {
    const copy = new Uint8Array(image.bytes.byteLength);
    copy.set(image.bytes);
    await storage.saveAsset(hash, { mimeType: image.mimeType, bytes: copy.buffer });
  }
}

/** Reads a PDF file into a new local file, one frame a page. Returns its ID and what was left out. */
export async function importPdfBytes(storage: DocumentStorage, bytes: Uint8Array, fileName: string, measurer?: TextMeasurer): Promise<{ id: string; notConverted: string[] }> {
  const name = fileName.replace(/\.pdf$/i, '') || 'PDF';
  const imported = await readPdfBytes(bytes, measurer);
  await savePdfImages(storage, imported);
  const blank = createDocument(name);
  const pageId = Object.keys(blank.nodes).find((id) => blank.nodes[id]?.type === 'PAGE') as string;
  const placed = placePdf(blank, pageId, imported, name, { x: 0, y: 0 });
  const now = new Date().toISOString();
  const doc: Document = { ...placed.doc, id: createId(), name };
  await storage.save(toFile(doc, { createdAt: now, updatedAt: now }));
  return { id: doc.id, notConverted: imported.warnings };
}
