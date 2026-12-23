import { deckForExport, isLayer, newExportSetting, safeFileName, shownSlides, writeZip, type Document, type ExportTarget, type CodeOptions, type NodeId, type ReactStyling, approximateMeasurer } from '../../core';
import { phrase } from '../../i18n/phrase';
import { ExportError, exportAll, type ExportCanvas, type ExportedFile, type ExportEnvironment } from '../../engine/export/export';
import type { ImageCache } from '../../engine/images/imageCache';
import { getBrowserMeasurer } from '../../engine/text/measure';
import { canCompress, deflateZlib } from '../../persistence/compression';
import type { DocumentStorage } from '../../persistence/storage';

/**
 * Exporting from the browser: the canvas, the images and the compression
 * the export engine is given here, and how the files reach the disk.
 */

/** What the export engine needs, from the browser and from where the file's images are kept. */
export function exportEnvironment(storage: DocumentStorage, images: ImageCache): ExportEnvironment {
  return {
    measurer: getBrowserMeasurer() ?? approximateMeasurer,
    images,
    createCanvas(width, height) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      return canvas;
    },
    loadAsset: (hash) => storage.loadAsset(hash),
    encode(canvas: ExportCanvas, mimeType, quality) {
      return new Promise<Uint8Array>((resolve, reject) => {
        const done = (blob: Blob | null): void => {
          if (!blob) reject(new Error('The picture could not be made.'));
          // A browser that cannot write a format writes a PNG instead, without saying so.
          else if (blob.type && blob.type !== mimeType) reject(new ExportError(`This browser cannot write ${mimeType.replace('image/', '').toUpperCase()} pictures. Choose PNG, JPG or WebP, or use another browser.`));
          else void blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
        };
        if ('toBlob' in canvas) canvas.toBlob(done, mimeType, quality);
        else void canvas.convertToBlob({ type: mimeType, quality }).then(done, reject);
      });
    },
    deflate: canCompress() ? deflateZlib : undefined,
  };
}

/** Hands a file to the browser to save, as a download. */
export function downloadBytes(name: string, mimeType: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Makes the files of some exports and saves them: one file as it is, more
 * than one together in a ZIP archive. Returns the files and what could not
 * be written as designed.
 */
export async function runExport(doc: Document, targets: readonly ExportTarget[], env: ExportEnvironment, archiveName: string): Promise<{ files: ExportedFile[]; warnings: string[] }> {
  const out = await exportAll(doc, targets, env);
  if (out.files.length === 1) {
    const file = out.files[0] as ExportedFile;
    downloadBytes(file.name, file.mimeType, file.bytes);
  } else if (out.files.length > 1) {
    downloadBytes(`${archiveName}.zip`, 'application/zip', writeZip(out.files.map((file) => ({ name: file.name, bytes: file.bytes }))));
  }
  return out;
}

/** Saves a layer as a React component: its `.tsx` as it is, or a ZIP archive when there is more than that. Returns what was saved and what the code leaves out. */
export async function saveReact(doc: Document, id: NodeId, styling: ReactStyling, code: Partial<CodeOptions>, env: ExportEnvironment): Promise<{ message: string; notes: string[] }> {
  // Only fetched when somebody saves one.
  const { exportReactFiles } = await import('../../engine/export/react');
  const { name, files, notes } = await exportReactFiles(doc, id, { styling, code }, env);
  const [first] = files;
  if (files.length === 1 && first) {
    downloadBytes(first.path, first.mimeType, first.bytes);
    return { message: phrase(`Saved ${name}.tsx.`), notes };
  }
  downloadBytes(`${name}.zip`, 'application/zip', writeZip(files.map((file) => ({ name: file.path, bytes: file.bytes }))));
  return { message: `Saved ${files.length} files in ${name}.zip.`, notes };
}

const PPTX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

/** The width of a deck's PDF pages, in points: 13.33 inches, as slides made elsewhere are. */
const DECK_PAGE_WIDTH = 960;

/** The name of a file made of one page: the file's, and the page's too when there are several. */
function pageFileName(doc: Document, pageId: NodeId): string {
  const page = doc.nodes[pageId];
  const several = Object.values(doc.nodes).filter((node) => node.type === 'PAGE').length > 1;
  return safeFileName(several && page && !isLayer(page) ? `${doc.name} - ${page.name}` : doc.name);
}

/** Saves a slides page as a PowerPoint file. Returns what is in it another way than in the deck. */
export async function exportPowerPoint(doc: Document, pageId: NodeId, env: ExportEnvironment): Promise<string[]> {
  // Only fetched when somebody saves one.
  const { exportPptx } = await import('../../engine/export/pptx');
  const out = await exportPptx(doc, pageId, env);
  downloadBytes(`${pageFileName(doc, pageId)}.pptx`, PPTX_MIME_TYPE, out.bytes);
  return out.notWritten;
}

/** Saves a slides page as a PDF with one page for each slide the slide show has. Returns what could not be written as designed. */
export async function exportDeck(doc: Document, pageId: NodeId, env: ExportEnvironment): Promise<string[]> {
  const first = shownSlides(doc, pageId)[0];
  if (!first) throw new ExportError('There is no slide to export: every slide is skipped.');
  const name = pageFileName(doc, pageId);
  const setting = newExportSetting({ format: 'PDF', constraint: { type: 'SCALE', value: DECK_PAGE_WIDTH / first.width } });
  const out = await runExport(deckForExport(doc, pageId), [{ nodeId: pageId, fileName: `${name}.pdf`, setting }], env, name);
  return out.warnings;
}
