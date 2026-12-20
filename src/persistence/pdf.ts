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
  AnnotationMode: { DISABLE: number; ENABLE: number };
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

/** A PDF file protected by a password that was not given (or was wrong). */
export class PdfPasswordError extends PdfImportError {
  constructor(
    message: string,
    /** True when a password was given and it was wrong. */
    readonly wrong: boolean,
  ) {
    super(message);
    this.name = 'PdfPasswordError';
  }
}

/** Asks for the password of a protected PDF (`wrong`: the last one did not open it); null when the person cancels. */
export type PdfPasswordAsker = (wrong: boolean) => Promise<string | null>;

export interface ReadPdfOptions {
  /** The password to open it with. */
  password?: string;
  /** Asked for the password when the file needs one (again, while it is wrong). Without it, a protected file is refused. */
  askPassword?: PdfPasswordAsker;
}

/** How many passwords are tried before giving up. */
const PASSWORD_TRIES = 5;

/**
 * Reads a PDF file's pages into layers. Throws a `PdfImportError` with a
 * message for people when the file cannot be read (damaged, too large), and
 * a `PdfPasswordError` when it is protected by a password that was not given.
 */
export async function readPdfBytes(bytes: Uint8Array, measurer?: TextMeasurer, options: ReadPdfOptions = {}): Promise<ImportedPdf> {
  if (bytes.byteLength > MAX_PDF_BYTES) throw new PdfImportError(`This PDF file is larger than ${MAX_PDF_BYTES / 1024 / 1024} MB, which is more than is imported.`);
  const pdfjs = await loadPdfJs();
  let password = options.password;
  for (let attempt = 0; ; attempt++) {
    try {
      return await readPdfWith(pdfjs, bytes, measurer, password);
    } catch (error) {
      if (!(error instanceof PdfPasswordError) || !options.askPassword || attempt >= PASSWORD_TRIES) throw error;
      const given = await options.askPassword(error.wrong);
      if (given === null) throw new PdfImportError('This PDF file is protected by a password, and none was given, so it was not imported.');
      password = given;
    }
  }
}

async function readPdfWith(pdfjs: PdfJsModule, bytes: Uint8Array, measurer: TextMeasurer | undefined, password: string | undefined): Promise<ImportedPdf> {
  // PDF.js takes the bytes over (it may move them to its worker): it is given a copy.
  const data = bytes.slice();
  let source: PdfJsDocument;
  let task: ReturnType<PdfJsModule['getDocument']>;
  try {
    task = pdfjs.getDocument({
      data,
      ...(password !== undefined ? { password } : {}),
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
    // PDF.js's codes: 1 a password is needed, 2 the one given is wrong.
    if (name === 'PasswordException') {
      const wrong = (error as { code?: number }).code === 2;
      throw new PdfPasswordError(wrong ? 'The password for this PDF file is not right, so it cannot be imported.' : 'This PDF file is protected by a password, so it cannot be imported without it.', wrong);
    }
    throw new PdfImportError(`This PDF file could not be read. ${error instanceof Error ? error.message : ''}`.trim());
  }
  try {
    return await readPdf(source, {
      ops: pdfjs.OPS,
      annotationsOff: pdfjs.AnnotationMode.DISABLE,
      // Form fields and other annotations as they look on the page (their appearance streams).
      annotationMode: pdfjs.AnnotationMode.ENABLE,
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
export async function importPdfBytes(storage: DocumentStorage, bytes: Uint8Array, fileName: string, measurer?: TextMeasurer, options: ReadPdfOptions = {}): Promise<{ id: string; notConverted: string[] }> {
  const name = fileName.replace(/\.pdf$/i, '') || 'PDF';
  const imported = await readPdfBytes(bytes, measurer, options);
  await savePdfImages(storage, imported);
  const blank = createDocument(name);
  const pageId = Object.keys(blank.nodes).find((id) => blank.nodes[id]?.type === 'PAGE') as string;
  const placed = placePdf(blank, pageId, imported, name, { x: 0, y: 0 });
  const now = new Date().toISOString();
  const doc: Document = { ...placed.doc, id: createId(), name };
  await storage.save(toFile(doc, { createdAt: now, updatedAt: now }));
  return { id: doc.id, notConverted: imported.warnings };
}
