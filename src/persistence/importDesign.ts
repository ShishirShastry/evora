import { FILE_EXTENSION, LEGACY_FILE_EXTENSIONS, type TextMeasurer } from '../core';
import { importFigBytes, looksLikeFig } from './fig';
import { importFileText } from './files';
import { importPdfBytes, looksLikePdf, type ReadPdfOptions } from './pdf';
import { importSketchBytes, looksLikeSketch } from './sketch';
import type { DocumentStorage } from './storage';

/**
 * Opening a design file of any kind Evora reads as a new local file: an
 * Evora file, a Sketch file, a Figma file or a PDF, told apart by its name
 * and its first bytes. Used by Import file… on the home screen and in the
 * editor, and by files dropped there.
 */

export type ImportedKind = 'evora' | 'sketch' | 'fig' | 'pdf';

/** What the file picker offers. */
export const IMPORT_ACCEPT = [FILE_EXTENSION, ...LEGACY_FILE_EXTENSIONS, '.sketch', '.fig', '.pdf', 'application/pdf', 'application/json'].join(',');

/** The title of the dialog that lists what could not be brought over. */
export const IMPORT_TITLES: Record<ImportedKind, string> = { evora: 'File opened', sketch: 'Sketch file opened', fig: 'Figma file opened', pdf: 'PDF opened' };

/** Whether a dropped file is one this opens as a new file (rather than a picture placed on the canvas). */
export function opensAsFile(name: string, bytes?: Uint8Array): boolean {
  return looksLikeSketch(name) || /\.(fig|jam|evora|opendesign)$/i.test(name) || (bytes !== undefined && looksLikeFig(name, bytes));
}

export async function importDesignFile(storage: DocumentStorage, file: { name: string; type?: string; bytes: Uint8Array }, measurer?: TextMeasurer, pdf: ReadPdfOptions = {}): Promise<{ id: string; notConverted: string[]; kind: ImportedKind }> {
  const { name, bytes } = file;
  if (looksLikeSketch(name)) return { ...(await importSketchBytes(storage, bytes, name, measurer)), kind: 'sketch' };
  if (looksLikePdf(name, file.type ?? '', bytes)) return { ...(await importPdfBytes(storage, bytes, name, measurer, pdf)), kind: 'pdf' };
  if (looksLikeFig(name, bytes)) return { ...(await importFigBytes(storage, bytes, name, measurer)), kind: 'fig' };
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
