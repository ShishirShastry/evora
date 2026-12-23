import { FILE_EXTENSION, LEGACY_FILE_EXTENSIONS, type TextMeasurer } from '../core';
import { looksLikeFig } from './fig';
import { importFigFile } from '../state/figImport';
import { importFileText } from './files';
import { importPdfBytes, looksLikePdf, type ReadPdfOptions } from './pdf';
import { importPptxBytes, looksLikePptx } from './pptx';
import { importSketchBytes, looksLikeSketch } from './sketch';
import type { DocumentStorage } from './storage';
import { designFormatOf, importDesignBytes } from './formats';
import { snapshotPage } from './formats/html';
import { DESIGN_IMPORT_ACCEPT } from '../core/formats';

/**
 * Opening a design file of any kind Evora reads as a new local file: an
 * Evora file, a Sketch file, a Figma file, a PowerPoint file or a PDF, told apart by its name
 * and its first bytes. Used by Import file… on the home screen and in the
 * editor, and by files dropped there.
 */

export type ImportedKind = 'evora' | 'sketch' | 'fig' | 'pdf' | 'pptx' | 'design';

/** What the file picker offers. */
export const IMPORT_ACCEPT = [FILE_EXTENSION, ...LEGACY_FILE_EXTENSIONS, '.sketch', '.fig', '.jam', '.pptx', '.ppsx', '.potx', '.pdf', 'application/pdf', 'application/json', ...DESIGN_IMPORT_ACCEPT].join(',');

/** The title of the dialog that lists what could not be brought over. */
export const IMPORT_TITLES: Record<ImportedKind, string> = { evora: 'File opened', sketch: 'Sketch file opened', fig: 'Figma file opened', pdf: 'PDF opened', pptx: 'PowerPoint file opened', design: 'File opened' };

/** Whether a dropped file is one this opens as a new file (rather than a picture placed on the canvas). */
export function opensAsFile(name: string, bytes?: Uint8Array): boolean {
  return looksLikeSketch(name) || looksLikePptx(name) || /\.(fig|jam|evora|opendesign)$/i.test(name) || (bytes !== undefined && looksLikeFig(name, bytes));
}

export async function importDesignFile(storage: DocumentStorage, file: { name: string; type?: string; bytes: Uint8Array }, measurer?: TextMeasurer, pdf: ReadPdfOptions = {}): Promise<{ id: string; notConverted: string[]; kind: ImportedKind }> {
  const { name, bytes } = file;
  // Photoshop, Lottie / After Effects, web pages (Framer), Pencil (src/persistence/formats).
  if (designFormatOf(name, bytes)) return { ...(await importDesignBytes(storage, bytes, name, { measurer, snapshot: (page) => snapshotPage(page) })), kind: 'design' };
  if (looksLikePptx(name)) return { ...(await importPptxBytes(storage, bytes, name, measurer)), kind: 'pptx' };
  if (looksLikeSketch(name)) return { ...(await importSketchBytes(storage, bytes, name, measurer)), kind: 'sketch' };
  if (looksLikePdf(name, file.type ?? '', bytes)) return { ...(await importPdfBytes(storage, bytes, name, measurer, pdf)), kind: 'pdf' };
  if (looksLikeFig(name, bytes)) return { ...(await importFigFile(storage, bytes, name, measurer)), kind: 'fig' };
  const { id } = await importFileText(storage, new TextDecoder().decode(bytes));
  return { id, notConverted: [], kind: 'evora' };
}

// What an import left out, kept until the editor that opens the new file shows it.
const reports = new Map<string, { title: string; lines: string[] }>();

export function setImportReport(fileId: string, report: { title: string; lines: string[] }): void {
  reports.set(fileId, report);
}

export function takeImportReport(fileId: string): { title: string; lines: string[] } | null {
  const report = reports.get(fileId) ?? null;
  reports.delete(fileId);
  return report;
}
