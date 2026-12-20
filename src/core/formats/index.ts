/**
 * Other design and animation tools' files (Photoshop, After Effects through
 * Lottie, Framer through web pages and its plugin API, Pencil): what each
 * format is, how a file is told to be one, and the readers and writers in
 * the folders beside this one. The bytes are read and written in
 * `src/persistence/formats/`, which hands these modules plain data.
 */

export * from './common';
export { readPsdDesign, psdPathToSubpaths, type PsdReadEnvironment } from './psd/psdRead';
export { writePsdDocument, type PsdWriteEnvironment, type RasterPixels, type PsdExport } from './psd/psdWrite';
export type { PsdDocument, PsdLayer, PsdPixels } from './psd/psdModel';
export { readLottieDesign, isLottieJson } from './lottie/lottieRead';
export { writeLottieJson, type LottieExport } from './lottie/lottieWrite';
export { readDotLottie, writeDotLottie } from './lottie/dotLottie';
export { writeAeScript, type AeScriptExport } from './lottie/aeScript';
export { readAepProject, aepToDesign, readRifx } from './lottie/aep';
export { readHtmlDesign, type HtmlSnapshot, type HtmlSnapshotNode, type HtmlRect, type HtmlTextRun } from './framer/htmlRead';
export { writeFramerData, FRAMER_FORMAT, type FramerExportData } from './framer/framerExport';
export { readPenDesign, isPenJson } from './pencil/penRead';
export { writePenJson } from './pencil/penWrite';
export { readEpDesign, looksLikeEvolusXml, htmlToText } from './pencil/epRead';
export { writeEpXml } from './pencil/epWrite';

export type DesignFormat = 'psd' | 'lottie' | 'dotlottie' | 'aep' | 'html' | 'pen' | 'ep';

/** What each format is called, for people. */
export const DESIGN_FORMAT_LABELS: Record<DesignFormat, string> = {
  psd: 'Photoshop',
  lottie: 'Lottie (After Effects)',
  dotlottie: 'dotLottie',
  aep: 'After Effects project',
  html: 'Web page (Framer)',
  pen: 'Pencil (pencil.dev)',
  ep: 'Evolus Pencil',
};

/** The file types the import dialogs offer. */
export const DESIGN_IMPORT_ACCEPT = ['.psd', '.psb', '.json', '.lottie', '.aep', '.html', '.htm', '.zip', '.pen', '.ep', '.epz', '.epgz'];

const head = (bytes: Uint8Array, length: number): string => new TextDecoder().decode(bytes.subarray(0, length));

/**
 * Which of these formats a file is, by its first bytes and then its name; null
 * when it is none of them (an Evora file, a Figma file, a picture…). A JSON
 * file is looked into: Lottie and .pen are told apart by their keys.
 */
export function detectDesignFormat(name: string, bytes: Uint8Array): DesignFormat | null {
  const lower = name.toLowerCase();
  if (bytes.length >= 4 && head(bytes, 4) === '8BPS') return 'psd';
  if (bytes.length >= 12 && head(bytes, 4) === 'RIFX' && head(bytes.subarray(8), 4) === 'Egg!') return 'aep';
  if (lower.endsWith('.lottie')) return 'dotlottie';
  if (lower.endsWith('.ep') || lower.endsWith('.epz') || lower.endsWith('.epgz')) return 'ep';
  if (lower.endsWith('.pen')) return 'pen';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  const text = head(bytes, 4096).replace(/^\uFEFF/, '').trimStart();
  if (text.startsWith('{')) {
    // Lottie: "layers" with "w"/"h" and a frame rate; .pen: a "version" string and "children".
    if (/"layers"\s*:/.test(text) && /"(fr|op|ip)"\s*:/.test(text)) return 'lottie';
    if (/"version"\s*:\s*"/.test(text) && /"children"\s*:/.test(text) && !/"format"\s*:\s*"(evora|open-design)"/.test(text)) return 'pen';
    if (lower.endsWith('.json') && /"layers"\s*:/.test(text)) return 'lottie';
    return null;
  }
  if (text.startsWith('<')) {
    if (/<Document[\s>]/.test(text) && /evolus/i.test(text)) return 'ep';
    if (/<!doctype html|<html[\s>]/i.test(text)) return 'html';
  }
  if (lower.endsWith('.zip') && bytes[0] === 0x50 && bytes[1] === 0x4b) return 'html';
  return null;
}

/** The export formats offered, with their file extension and MIME type. */
export type DesignExport = 'psd' | 'lottie' | 'dotlottie' | 'aejsx' | 'framer' | 'pen' | 'ep';

export const DESIGN_EXPORTS: Record<DesignExport, { label: string; app: string; extension: string; mimeType: string; scope: 'layer' | 'file' }> = {
  psd: { label: 'Photoshop document (.psd)', app: 'Photoshop', extension: '.psd', mimeType: 'image/vnd.adobe.photoshop', scope: 'layer' },
  lottie: { label: 'Lottie animation (.json)', app: 'After Effects / Lottie', extension: '.json', mimeType: 'application/json', scope: 'layer' },
  dotlottie: { label: 'dotLottie animation (.lottie)', app: 'After Effects / Lottie', extension: '.lottie', mimeType: 'application/zip', scope: 'layer' },
  aejsx: { label: 'After Effects script (.jsx)', app: 'After Effects', extension: '.jsx', mimeType: 'application/javascript', scope: 'layer' },
  framer: { label: 'Framer plugin data (.json)', app: 'Framer', extension: '.json', mimeType: 'application/json', scope: 'layer' },
  pen: { label: 'Pencil design (.pen)', app: 'Pencil (pencil.dev)', extension: '.pen', mimeType: 'application/json', scope: 'file' },
  ep: { label: 'Evolus Pencil document (.ep)', app: 'Evolus Pencil', extension: '.ep', mimeType: 'application/xml', scope: 'file' },
};
