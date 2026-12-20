import { imagePaint, solidPaint } from '../document/factory';
import { isLayer, type AssetInfo, type BlendMode, type Document, type GradientPaint, type GradientStop, type LayerPatch, type NodeId, type Paint, type RGB } from '../document/schema';
import type { Point } from '../math/geometry';
import { applyToPoint, multiply, rotationOf, type Matrix } from '../math/matrix';
import type { TextMeasurer } from '../text/layout';
import { networkBounds, translateNetwork } from '../vector/network';
import { networkFromSubpaths, type PathCurve, type Subpath } from './pathData';
import { rasterizeTile } from './pdfTiles';
import { placeSvg, type ImportedLayer } from './svg';

/**
 * Reads the pages of a PDF file into layers that can be edited: each page
 * becomes a frame of its size, with its vector paths as vector layers (or
 * rectangles), its text as text layers (font, size, colour, one layer per
 * line), and its pictures as rectangles filled with the picture.
 *
 * The file itself is parsed by PDF.js (`pdfjs-dist`), which hands over each
 * page as a list of drawing operations; this module turns those operations
 * into layers. It knows PDF.js only through the small interfaces below, so
 * it has no dependency on it (the app loads PDF.js lazily, src/persistence/pdf.ts).
 *
 * Soft masks become mask layers (by alpha or by luminosity) grouped with
 * what they fade, blend modes the layers' blend modes, tiling patterns a
 * picture of their cell filled as tiles (pdfTiles.ts), and the appearances
 * of form fields and other annotations groups of layers named after them.
 * What a page has that is not brought over (clipping that is not a box,
 * mesh gradients, annotations without an appearance, invisible text) is
 * left out or simplified, and said in the warnings.
 */

// ------------------------------------------------------------------ what is read from PDF.js

/** The parts of a PDF.js page object this module uses. */
export interface PdfJsPage {
  /** [x0, y0, x1, y1] of the page in PDF units. */
  view: number[];
  getViewport(options: { scale: number }): { width: number; height: number; transform: number[] };
  getOperatorList(options?: { annotationMode?: number; intent?: string }): Promise<{ fnArray: number[]; argsArray: unknown[] }>;
  getAnnotations?(): Promise<unknown[]>;
  objs: PdfJsObjects;
  commonObjs: PdfJsObjects;
  cleanup?(): unknown;
}

export interface PdfJsObjects {
  get(id: string, callback?: (value: unknown) => void): unknown;
  has?(id: string): boolean;
}

export interface PdfJsDocument {
  numPages: number;
  getPage(number: number): Promise<PdfJsPage>;
}

/** What the importer needs from its surroundings. */
export interface PdfImportEnvironment {
  /** PDF.js's table of operation names to numbers (`OPS`). */
  ops: Record<string, number>;
  /** Compresses bytes in the zlib format, for the PNG files pictures become. */
  deflate(bytes: Uint8Array): Promise<Uint8Array>;
  sha256Hex(bytes: Uint8Array): Promise<string>;
  measurer?: TextMeasurer;
  /** PDF.js's annotation mode that leaves annotations out (`AnnotationMode.DISABLE`). */
  annotationsOff?: number;
  /** PDF.js's annotation mode that draws annotations' and form fields' appearances (`AnnotationMode.ENABLE`); wins over `annotationsOff`. */
  annotationMode?: number;
}

export interface ImportedPdfPage {
  name: string;
  width: number;
  height: number;
  layers: ImportedLayer[];
}

export interface ImportedPdfImage {
  mimeType: 'image/png';
  bytes: Uint8Array;
  width: number;
  height: number;
}

export interface ImportedPdf {
  pages: ImportedPdfPage[];
  /** The pictures the layers' image fills refer to, by the SHA-256 of their bytes. */
  images: Record<string, ImportedPdfImage>;
  warnings: string[];
}

export class PdfImportError extends Error {}

/** Pages read from one file at most. */
export const MAX_PDF_PAGES = 500;
/** Layers made from one file at most (as many as an SVG file may have). */
export const MAX_PDF_LAYERS = 50_000;
/** Drawing operations read from one page at most. */
export const MAX_PDF_OPERATIONS = 400_000;
/** The most pixels a picture of the file may have (a 8192 × 8192 picture). */
export const MAX_PDF_IMAGE_PIXELS = 8192 * 8192;
/** How far apart pages are placed, side by side. */
export const PDF_PAGE_GAP = 80;

// ------------------------------------------------------------------ helpers

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function hexColour(value: unknown): { color: RGB; opacity: number } | null {
  if (typeof value !== 'string') return null;
  if (value === 'transparent') return { color: { r: 0, g: 0, b: 0 }, opacity: 0 };
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1];
  if (!hex) return null;
  const n = parseInt(hex, 16);
  return { color: { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 }, opacity: 1 };
}

function asMatrix(value: unknown): Matrix | null {
  if (!value || typeof (value as ArrayLike<number>).length !== 'number' || (value as ArrayLike<number>).length < 6) return null;
  const m = Array.from(value as ArrayLike<number>).slice(0, 6);
  return m.every(Number.isFinite) ? (m as unknown as Matrix) : null;
}

function scaleOf(m: Matrix): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

function intersect(a: Box, b: Box): Box {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) };
}

function boundsOfPoints(points: readonly Point[]): Box | null {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

const sameBox = (a: Box | null, b: Box | null): boolean => (a === null && b === null) || (!!a && !!b && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.width - b.width) < 0.01 && Math.abs(a.height - b.height) < 0.01);

/** A font's name as PDF gives it ("ABCDEF+TimesNewRomanPS-BoldItalicMT") as a family, weight and slant. */
export function fontFromPdfName(raw: string, flags: { bold?: boolean; italic?: boolean; black?: boolean } = {}): { family: string; weight: number; italic: boolean } {
  const name = raw.replace(/^[A-Z]{6}\+/, '').trim();
  const [familyPart = '', stylePart = ''] = name.split(/[-,]/, 2) as [string?, string?];
  const style = `${stylePart} ${familyPart}`.toLowerCase();
  let family = familyPart.replace(/(PSMT|PS|MT)$/, '').replace(/_/g, ' ');
  // "TimesNewRoman" → "Times New Roman", but "ABC" stays.
  family = family.replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  const STANDARD: Record<string, string> = { Times: 'Times New Roman', 'Times Roman': 'Times New Roman', Helvetica: 'Helvetica', Courier: 'Courier New', Symbol: 'Symbol', Zapf: 'Zapf Dingbats' };
  family = STANDARD[family] ?? family;
  const words: [RegExp, number][] = [
    [/thin|hairline/, 100],
    [/extra ?light|ultra ?light/, 200],
    [/light/, 300],
    [/semi ?bold|demi ?bold|demi/, 600],
    [/extra ?bold|ultra ?bold|heavy/, 800],
    [/black/, 900],
    [/bold/, 700],
    [/medium/, 500],
  ];
  // The family part may hold the style too ("ArialBold"); only the style part and flags are trusted for it.
  const styleWords = stylePart.toLowerCase();
  let weight = 400;
  for (const [pattern, value] of words) {
    if (pattern.test(styleWords)) {
      weight = value;
      break;
    }
  }
  if (weight === 400 && flags.black) weight = 900;
  if (weight === 400 && flags.bold) weight = 700;
  const italic = !!flags.italic || /italic|oblique/.test(style);
  return { family: family || 'Inter', weight, italic };
}

// ------------------------------------------------------------------ PNG

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = (CRC_TABLE[(c ^ (bytes[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** RGBA pixels as a PNG file. */
export async function encodePng(width: number, height: number, rgba: Uint8Array, deflate: (bytes: Uint8Array) => Promise<Uint8Array>): Promise<Uint8Array> {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  }
  const compressed = await deflate(raw);
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  header[8] = 8;
  header[9] = 6;
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', compressed), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The pixels of an image PDF.js decoded, as RGBA; a stencil mask is painted in `maskColour`. Null for what cannot be read. */
function rgbaOf(image: Record<string, unknown>, maskColour: { color: RGB; opacity: number } | null): Uint8Array | null {
  const width = Number(image.width);
  const height = Number(image.height);
  const data = image.data as ArrayLike<number> | undefined;
  if (!data || !(width > 0) || !(height > 0)) return null;
  const pixels = width * height;
  const out = new Uint8Array(pixels * 4);
  if (maskColour) {
    // A stencil: one bit a pixel, rows padded to bytes; a 0 bit is painted.
    const row = (width + 7) >> 3;
    const [r, g, b] = [maskColour.color.r, maskColour.color.g, maskColour.color.b].map((v) => Math.round(v * 255)) as [number, number, number];
    const alpha = Math.round(maskColour.opacity * 255);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const bit = ((data[y * row + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;
        const o = (y * width + x) * 4;
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
        out[o + 3] = bit ? 0 : alpha;
      }
    }
    return out;
  }
  const kind = Number(image.kind);
  if (kind === 3 && data.length >= pixels * 4) {
    for (let i = 0; i < pixels * 4; i++) out[i] = data[i] as number;
    return out;
  }
  if (kind === 2 && data.length >= pixels * 3) {
    for (let i = 0; i < pixels; i++) {
      out[i * 4] = data[i * 3] as number;
      out[i * 4 + 1] = data[i * 3 + 1] as number;
      out[i * 4 + 2] = data[i * 3 + 2] as number;
      out[i * 4 + 3] = 255;
    }
    return out;
  }
  if (kind === 1) {
    // One bit a pixel, rows padded to bytes; a 1 bit is white.
    const row = (width + 7) >> 3;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const bit = ((data[y * row + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;
        const o = (y * width + x) * 4;
        out[o] = out[o + 1] = out[o + 2] = bit ? 255 : 0;
        out[o + 3] = 255;
      }
    }
    return out;
  }
  return null;
}

// ------------------------------------------------------------------ the graphics state

interface TextState {
  font: string | null;
  size: number;
  charSpacing: number;
  wordSpacing: number;
  hScale: number;
  leading: number;
  rise: number;
  mode: number;
  matrix: Matrix;
  lineMatrix: Matrix;
}

interface GraphicsState {
  ctm: Matrix;
  fill: Paint | null;
  fillShading: { ir: unknown[]; matrix: Matrix | null } | null;
  stroke: Paint | null;
  fillAlpha: number;
  strokeAlpha: number;
  lineWidth: number;
  cap: 'NONE' | 'ROUND' | 'SQUARE';
  join: 'MITER' | 'ROUND' | 'BEVEL';
  dash: number[];
  /** The clipping region in the frame's space, as a box (null: the whole page). */
  clip: Box | null;
  text: TextState;
  /** How what is drawn mixes with what is under it (PDF's /BM). */
  blend: BlendMode;
  /** The soft mask what is drawn is faded by (PDF's /SMask), as a mask layer. */
  softMask: SoftMask | null;
  /** For a fill with a tiling pattern: the pattern's average colour, for text. */
  fillTile: { color: RGB; opacity: number } | null;
}

/** A soft mask: the layer that masks (drawn from the mask's group, with `isMask`). */
interface SoftMask {
  layer: ImportedLayer;
}

/** PDF.js's blend modes (the canvas's names) as layers' blend modes. */
const BLEND_MODES: Record<string, BlendMode> = {
  multiply: 'MULTIPLY',
  screen: 'SCREEN',
  overlay: 'OVERLAY',
  darken: 'DARKEN',
  lighten: 'LIGHTEN',
  'color-dodge': 'COLOR_DODGE',
  'color-burn': 'COLOR_BURN',
  'hard-light': 'HARD_LIGHT',
  'soft-light': 'SOFT_LIGHT',
  difference: 'DIFFERENCE',
  exclusion: 'EXCLUSION',
  hue: 'HUE',
  saturation: 'SATURATION',
  color: 'COLOR',
  luminosity: 'LUMINOSITY',
};

function initialState(base: Matrix): GraphicsState {
  return {
    ctm: base,
    fill: solidPaint({ r: 0, g: 0, b: 0 }),
    fillShading: null,
    stroke: solidPaint({ r: 0, g: 0, b: 0 }),
    fillAlpha: 1,
    strokeAlpha: 1,
    lineWidth: 1,
    cap: 'NONE',
    join: 'MITER',
    dash: [],
    clip: null,
    text: { font: null, size: 12, charSpacing: 0, wordSpacing: 0, hScale: 1, leading: 0, rise: 0, mode: 0, matrix: [1, 0, 0, 1, 0, 0], lineMatrix: [1, 0, 0, 1, 0, 0] },
    blend: 'NORMAL',
    softMask: null,
    fillTile: null,
  };
}

function copyState(state: GraphicsState): GraphicsState {
  return { ...state, dash: [...state.dash], text: { ...state.text } };
}

// ------------------------------------------------------------------ reading a file

/**
 * Reads every page of a PDF document PDF.js has opened. Throws a
 * `PdfImportError` when nothing could be read.
 */
export async function readPdf(source: PdfJsDocument, env: PdfImportEnvironment, options: { firstPage?: number; lastPage?: number } = {}): Promise<ImportedPdf> {
  const warnings = new Set<string>();
  const images: Record<string, ImportedPdfImage> = {};
  const pages: ImportedPdfPage[] = [];
  const first = Math.max(1, options.firstPage ?? 1);
  let last = Math.min(source.numPages, options.lastPage ?? source.numPages);
  if (last - first + 1 > MAX_PDF_PAGES) {
    warnings.add(`Only the first ${MAX_PDF_PAGES} pages were imported; the file has ${source.numPages}.`);
    last = first + MAX_PDF_PAGES - 1;
  }
  const budget = { layers: 0 };
  for (let number = first; number <= last; number++) {
    const page = await source.getPage(number);
    pages.push(await readPage(page, number, env, images, warnings, budget));
    page.cleanup?.();
    if (budget.layers >= MAX_PDF_LAYERS) {
      if (number < last) warnings.add(`The import stopped at page ${number}: the file has more than ${MAX_PDF_LAYERS.toLocaleString('en')} shapes, which is more than is imported.`);
      break;
    }
  }
  if (pages.length === 0) throw new PdfImportError('This PDF file has no pages.');
  return { pages, images, warnings: [...warnings] };
}

async function objectOf(page: PdfJsPage, id: string): Promise<Record<string, unknown> | null> {
  const store = id.startsWith('g_') ? page.commonObjs : page.objs;
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) resolve(null);
      done = true;
    }, 10_000);
    try {
      store.get(id, (value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(value && typeof value === 'object' ? (value as Record<string, unknown>) : null);
      });
    } catch {
      done = true;
      clearTimeout(timer);
      resolve(null);
    }
  });
}

function fontObject(page: PdfJsPage, id: string): Record<string, unknown> | null {
  for (const store of [page.commonObjs, page.objs]) {
    try {
      const value = store.get(id);
      if (value && typeof value === 'object') return value as Record<string, unknown>;
    } catch {
      // Not in this one.
    }
  }
  return null;
}

/** A text layer being gathered from one or more runs on the same line. */
interface PendingText {
  characters: string;
  family: string;
  weight: number;
  italic: boolean;
  fontSize: number;
  fill: Paint;
  /** The baseline's start, and the direction and length of the text so far. */
  origin: Point;
  end: Point;
  rotation: number;
  clip: Box | null;
}

async function readPage(page: PdfJsPage, number: number, env: PdfImportEnvironment, images: Record<string, ImportedPdfImage>, warnings: Set<string>, budget: { layers: number }): Promise<ImportedPdfPage> {
  const OPS = env.ops;
  const viewport = page.getViewport({ scale: 1 });
  const width = Math.max(1, viewport.width);
  const height = Math.max(1, viewport.height);
  const base = asMatrix(viewport.transform) ?? ([1, 0, 0, -1, 0, height] as Matrix);
  const pageBox: Box = { x: 0, y: 0, width, height };
  const drawsAnnotations = env.annotationMode !== undefined;
  const list = await page.getOperatorList(drawsAnnotations ? { annotationMode: env.annotationMode } : env.annotationsOff === undefined ? {} : { annotationMode: env.annotationsOff });
  // The annotations of the page, by ID: what their groups are named after, and which were not drawn.
  const annotationInfo = new Map<string, { subtype: string; fieldName: string }>();
  if (page.getAnnotations) {
    try {
      const annotations = (await page.getAnnotations()) as { id?: string; subtype?: string; fieldName?: string }[];
      const shown = annotations.filter((a) => a.subtype !== 'Link' && a.subtype !== 'Popup');
      for (const a of shown) annotationInfo.set(String(a.id ?? ''), { subtype: String(a.subtype ?? 'Annotation'), fieldName: String(a.fieldName ?? '') });
      if (shown.length > 0 && !drawsAnnotations) warnings.add('Annotations and form fields (comments, highlights, fields to fill in) were left out.');
    } catch {
      // Annotations that cannot be read are not reported.
    }
  }
  const drawnAnnotations = new Set<string>();

  // What is made, in order, each with the clip it was drawn under. Layers drawn inside a soft mask's group or an
  // annotation's appearance are gathered apart (`captures`) and become one layer when it ends.
  type Entry = { layer: ImportedLayer; clip: Box | null };
  const made: Entry[] = [];
  const captures: { entries: Entry[]; depth: number; kind: 'mask' | 'annotation'; maskType?: 'ALPHA' | 'LUMINANCE'; name?: string; clip?: Box | null; outerClip?: Box | null }[] = [];
  let pendingMask: SoftMask | null = null;
  let masked: { mask: SoftMask; group: ImportedLayer; target: Entry[] } | null = null;
  const add = (layer: ImportedLayer, clip: Box | null): void => {
    if (budget.layers >= MAX_PDF_LAYERS) return;
    budget.layers++;
    if (state.blend !== 'NORMAL') layer.props = { ...layer.props, blendMode: state.blend };
    const target = captures.length > 0 ? (captures[captures.length - 1] as { entries: Entry[] }).entries : made;
    // Under a soft mask: in a group with the mask layer, below everything it fades (as long as nothing else comes between).
    if (state.softMask) {
      if (masked && masked.mask === state.softMask && masked.target === target && target[target.length - 1]?.layer === masked.group) {
        masked.group.children.push(layer);
        return;
      }
      const group: ImportedLayer = { type: 'GROUP', props: { name: 'Soft mask' }, children: [state.softMask.layer, layer] };
      target.push({ layer: group, clip });
      masked = { mask: state.softMask, group, target };
      return;
    }
    target.push({ layer, clip });
  };

  let state = initialState(base);
  const stack: GraphicsState[] = [];
  let pendingClip: 'NONZERO' | 'EVENODD' | null = null;
  let text: PendingText | null = null;

  const flushText = (): void => {
    if (!text) return;
    const characters = text.characters.replace(/\s+$/, '');
    if (characters.trim() !== '') {
      const t = text;
      const typography = { fontFamily: t.family, fontSize: t.fontSize, fontWeight: t.weight, italic: t.italic, letterSpacing: 0 };
      const style = { ...typography, textDecoration: 'NONE', textCase: 'ORIGINAL' } as never;
      const measured = env.measurer ? env.measurer.width(characters, style) : characters.length * t.fontSize * 0.55;
      const metrics = env.measurer ? env.measurer.metrics(style) : { ascent: t.fontSize * 0.93, descent: t.fontSize * 0.24 };
      const lineHeight = Math.round(t.fontSize * 1.2);
      const ascent = metrics.ascent + (lineHeight - metrics.ascent - metrics.descent) / 2;
      const r = (t.rotation * Math.PI) / 180;
      const corner = { x: t.origin.x + ascent * Math.sin(r), y: t.origin.y - ascent * Math.cos(r) };
      const w = Math.max(1, measured);
      const centre = { x: corner.x + (w / 2) * Math.cos(r) - (lineHeight / 2) * Math.sin(r), y: corner.y + (w / 2) * Math.sin(r) + (lineHeight / 2) * Math.cos(r) };
      add(
        {
          type: 'TEXT',
          props: {
            name: characters.slice(0, 40),
            x: centre.x - w / 2,
            y: centre.y - lineHeight / 2,
            rotation: Math.abs(t.rotation) < 0.01 ? 0 : t.rotation,
            characters,
            ...typography,
            fills: [t.fill],
          } as LayerPatch,
          children: [],
        },
        t.clip,
      );
    }
    text = null;
  };

  const effectiveFill = (box: Box): Paint | null => {
    if (state.fillShading) return shadingPaint(state.fillShading.ir, state.fillShading.matrix ? multiply(base, state.fillShading.matrix) : base, box, state.fillAlpha, warnings);
    if (!state.fill) return null;
    return { ...state.fill, opacity: (state.fill.opacity ?? 1) * state.fillAlpha } as Paint;
  };
  const effectiveStroke = (): Paint | null => (state.stroke ? ({ ...state.stroke, opacity: (state.stroke.opacity ?? 1) * state.strokeAlpha } as Paint) : null);

  const pathLayer = (data: ArrayLike<number> | null, paint: number): void => {
    if (!data || data.length === 0) return;
    const m = state.ctm;
    const subpaths: Subpath[] = [];
    let current: Subpath | null = null;
    let at: Point = { x: 0, y: 0 };
    let startAt: Point = at;
    const points: Point[] = [];
    const map = (x: number, y: number): Point => {
      const p = applyToPoint(m, { x, y });
      points.push(p);
      return p;
    };
    const line = (p0: Point, p3: Point): PathCurve => ({ p0, p1: p0, p2: p3, p3 });
    for (let i = 0; i < data.length; ) {
      const op = data[i++];
      if (op === 0) {
        at = map(data[i] as number, data[i + 1] as number);
        i += 2;
        startAt = at;
        current = { curves: [], closed: false, start: at };
        subpaths.push(current);
      } else if (op === 1) {
        const p = map(data[i] as number, data[i + 1] as number);
        i += 2;
        if (!current) subpaths.push((current = { curves: [], closed: false, start: at }));
        current.curves.push(line(at, p));
        at = p;
      } else if (op === 2) {
        const p1 = map(data[i] as number, data[i + 1] as number);
        const p2 = map(data[i + 2] as number, data[i + 3] as number);
        const p3 = map(data[i + 4] as number, data[i + 5] as number);
        i += 6;
        if (!current) subpaths.push((current = { curves: [], closed: false, start: at }));
        current.curves.push({ p0: at, p1, p2, p3 });
        at = p3;
      } else if (op === 3) {
        const q = map(data[i] as number, data[i + 1] as number);
        const p3 = map(data[i + 2] as number, data[i + 3] as number);
        i += 4;
        if (!current) subpaths.push((current = { curves: [], closed: false, start: at }));
        const p1 = { x: at.x + (2 / 3) * (q.x - at.x), y: at.y + (2 / 3) * (q.y - at.y) };
        const p2 = { x: p3.x + (2 / 3) * (q.x - p3.x), y: p3.y + (2 / 3) * (q.y - p3.y) };
        current.curves.push({ p0: at, p1, p2, p3 });
        at = p3;
      } else if (op === 4) {
        if (current) {
          current.closed = true;
          current = null;
        }
        at = startAt;
      } else break;
    }

    // A path that clips what follows: its box becomes the clip.
    if (pendingClip) {
      const box = boundsOfPoints(points);
      const rectangular = isAxisRectangle(subpaths);
      if (box) {
        if (!rectangular) warnings.add('A clipping path that is not a box was simplified to the box around it.');
        state.clip = state.clip ? intersect(state.clip, box) : box;
        // A clip that holds the whole page clips nothing.
        if (state.clip.x <= 0.01 && state.clip.y <= 0.01 && state.clip.x + state.clip.width >= width - 0.01 && state.clip.y + state.clip.height >= height - 0.01) state.clip = null;
      }
      pendingClip = null;
    }

    const OP = OPS;
    const fills = paint === OP.fill || paint === OP.eoFill || paint === OP.fillStroke || paint === OP.eoFillStroke || paint === OP.closeFillStroke || paint === OP.closeEOFillStroke;
    const strokes = paint === OP.stroke || paint === OP.closeStroke || paint === OP.fillStroke || paint === OP.eoFillStroke || paint === OP.closeFillStroke || paint === OP.closeEOFillStroke;
    if (!fills && !strokes) return;
    if (paint === OP.closeStroke || paint === OP.closeFillStroke || paint === OP.closeEOFillStroke) for (const sub of subpaths) sub.closed = true;
    const evenOdd = paint === OP.eoFill || paint === OP.eoFillStroke || paint === OP.closeEOFillStroke;
    const drawn = subpaths.filter((s) => s.curves.length > 0);
    if (drawn.length === 0) return;
    const scale = scaleOf(m);
    const strokeProps = (): LayerPatch => {
      const stroke = strokes ? effectiveStroke() : null;
      return {
        strokes: stroke ? [stroke] : [],
        strokeWeight: Math.max(0.01, (state.lineWidth || 1) * scale),
        strokeAlign: 'CENTER',
        strokeCap: state.cap,
        strokeJoin: state.join,
        dashPattern: state.dash.map((d) => d * scale).filter((d) => Number.isFinite(d) && d >= 0).some((d) => d > 0) ? state.dash.map((d) => d * scale) : [],
      };
    };
    // A closed, upright rectangle stays a rectangle.
    const rect = drawn.length === 1 && isAxisRectangle(drawn) ? boundsOfPoints(points) : null;
    if (rect && rect.width > 0 && rect.height > 0) {
      const fill = fills ? effectiveFill(rect) : null;
      add({ type: 'RECTANGLE', props: { name: 'Rectangle', ...rect, fills: fill ? [fill] : [], ...strokeProps() }, children: [] }, state.clip);
      return;
    }
    const network = networkFromSubpaths(drawn);
    const bounds = networkBounds(network);
    if (!bounds) return;
    const fill = fills ? effectiveFill(bounds) : null;
    add(
      {
        type: 'VECTOR',
        props: {
          name: 'Vector',
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
          network: translateNetwork(network, -bounds.x, -bounds.y),
          windingRule: evenOdd ? 'EVENODD' : 'NONZERO',
          fills: fill ? [fill] : [],
          ...strokeProps(),
        },
        children: [],
      },
      state.clip,
    );
  };

  const imageLayer = async (image: Record<string, unknown> | null, mask: boolean, name: string): Promise<void> => {
    if (!image) {
      warnings.add('A picture that could not be decoded was left out.');
      return;
    }
    const w = Number(image.width);
    const h = Number(image.height);
    if (!(w > 0 && h > 0) || w * h > MAX_PDF_IMAGE_PIXELS) {
      warnings.add(`A picture larger than ${Math.sqrt(MAX_PDF_IMAGE_PIXELS)} × ${Math.sqrt(MAX_PDF_IMAGE_PIXELS)} pixels was left out.`);
      return;
    }
    const fillColour = state.fill && state.fill.type === 'SOLID' ? { color: state.fill.color, opacity: (state.fill.opacity ?? 1) * state.fillAlpha } : { color: { r: 0, g: 0, b: 0 }, opacity: state.fillAlpha };
    const rgba = rgbaOf(image, mask ? fillColour : null);
    if (!rgba) {
      warnings.add('A picture in a form that could not be read was left out.');
      return;
    }
    const png = await encodePng(w, h, rgba, env.deflate);
    const hash = await env.sha256Hex(png);
    images[hash] ??= { mimeType: 'image/png', bytes: png, width: w, height: h };
    // An image fills the unit square of its matrix, upside down in PDF's space.
    const m = state.ctm;
    const corners = [applyToPoint(m, { x: 0, y: 0 }), applyToPoint(m, { x: 1, y: 0 }), applyToPoint(m, { x: 1, y: 1 }), applyToPoint(m, { x: 0, y: 1 })];
    // Its top-left corner is PDF's (0, 1); its top edge runs to (1, 1).
    const topLeft = corners[3] as Point;
    const topRight = corners[2] as Point;
    const bottomLeft = corners[0] as Point;
    const iw = Math.hypot(topRight.x - topLeft.x, topRight.y - topLeft.y);
    const ih = Math.hypot(bottomLeft.x - topLeft.x, bottomLeft.y - topLeft.y);
    if (iw < 0.01 || ih < 0.01) return;
    const rotation = (Math.atan2(topRight.y - topLeft.y, topRight.x - topLeft.x) * 180) / Math.PI;
    // Mirrored pictures (a negative determinant once flipped to the frame) are flipped.
    const det = (topRight.x - topLeft.x) * (bottomLeft.y - topLeft.y) - (topRight.y - topLeft.y) * (bottomLeft.x - topLeft.x);
    const centre = { x: (topLeft.x + (corners[1] as Point).x) / 2, y: (topLeft.y + (corners[1] as Point).y) / 2 };
    const paint = { ...imagePaint(hash), flipY: det < 0 } as Paint;
    add({ type: 'RECTANGLE', props: { name, x: centre.x - iw / 2, y: centre.y - ih / 2, width: iw, height: ih, rotation: Math.abs(rotation) < 0.01 ? 0 : rotation, fills: [paint], strokes: [] }, children: [] }, state.clip);
  };

  const showText = (glyphs: unknown): void => {
    if (!Array.isArray(glyphs)) return;
    const t = state.text;
    const font = t.font ? fontObject(page, t.font) : null;
    if (font?.vertical) {
      warnings.add('Vertical text was left out.');
      return;
    }
    const fontMatrix = asMatrix(font?.fontMatrix) ?? ([0.001, 0, 0, 0.001, 0, 0] as Matrix);
    const parsed = fontFromPdfName(String(font?.name ?? font?.loadedName ?? 'Inter'), { bold: !!font?.bold, italic: !!font?.italic, black: !!font?.black });
    // Text rendering modes: 3 is invisible (the text layer of a scanned page), 7 only clips.
    if (t.mode === 3 || t.mode === 7) {
      warnings.add('Invisible text (such as the searchable text over a scanned page) was left out.');
      advance(glyphs, fontMatrix);
      return;
    }
    const renderMatrix = multiply(multiply(state.ctm, t.matrix), [t.size * t.hScale, 0, 0, t.size, 0, t.rise]);
    const origin = applyToPoint(renderMatrix, { x: 0, y: 0 });
    const vertical = Math.hypot(renderMatrix[2], renderMatrix[3]);
    const fontSize = Math.round(vertical * 100) / 100;
    const rotation = rotationOf(renderMatrix);
    const chosen = (t.mode === 1 || t.mode === 5 ? effectiveStroke() : effectiveFill({ x: origin.x, y: origin.y - fontSize, width: fontSize, height: fontSize })) ?? solidPaint({ r: 0, g: 0, b: 0 });
    // Text filled with a tiling pattern takes the pattern's colour.
    const fill = chosen.type === 'IMAGE' ? solidPaint(state.fillTile?.color ?? { r: 0.5, g: 0.5, b: 0.5 }, (state.fillTile?.opacity ?? 1) * state.fillAlpha) : chosen;
    let characters = '';
    for (const glyph of glyphs) {
      if (typeof glyph === 'number') {
        // A large negative adjustment is the space between words some files write instead of a space.
        if (glyph < -250 && !characters.endsWith(' ')) characters += ' ';
        continue;
      }
      if (glyph && typeof glyph === 'object') characters += String((glyph as { unicode?: unknown }).unicode ?? '');
    }
    advance(glyphs, fontMatrix);
    const end = applyToPoint(multiply(multiply(state.ctm, t.matrix), [t.size * t.hScale, 0, 0, t.size, 0, t.rise]), { x: 0, y: 0 });
    if (characters === '') return;
    // The same line, look and font, carrying on from where the last run ended: one layer.
    const same =
      text !== null &&
      text.family === parsed.family &&
      text.weight === parsed.weight &&
      text.italic === parsed.italic &&
      Math.abs(text.fontSize - fontSize) < 0.05 &&
      Math.abs(text.rotation - rotation) < 0.5 &&
      sameBox(text.clip, state.clip) &&
      JSON.stringify(text.fill) === JSON.stringify(fill);
    if (same && text) {
      const r = (rotation * Math.PI) / 180;
      // How far along the line and off it this run starts from the last one's end.
      const dx = origin.x - text.end.x;
      const dy = origin.y - text.end.y;
      const along = dx * Math.cos(r) + dy * Math.sin(r);
      const across = -dx * Math.sin(r) + dy * Math.cos(r);
      if (Math.abs(across) < fontSize * 0.2 && along > -fontSize * 0.3 && along < fontSize * 1.5) {
        if (along > fontSize * 0.25 && !text.characters.endsWith(' ') && !characters.startsWith(' ')) text.characters += ' ';
        text.characters += characters;
        text.end = end;
        return;
      }
    }
    flushText();
    text = { characters, family: parsed.family, weight: parsed.weight, italic: parsed.italic, fontSize, fill, origin, end, rotation, clip: state.clip };
  };

  /** Moves the text matrix past glyphs and adjustments, as PDF does. */
  const advance = (glyphs: unknown[], fontMatrix: Matrix): void => {
    const t = state.text;
    let x = 0;
    for (const glyph of glyphs) {
      if (typeof glyph === 'number') {
        x += (-glyph * t.size * t.hScale) / 1000;
        continue;
      }
      if (!glyph || typeof glyph !== 'object') continue;
      const g = glyph as { width?: number; isSpace?: boolean };
      x += ((Number(g.width) || 0) * fontMatrix[0] * t.size + t.charSpacing + (g.isSpace ? t.wordSpacing : 0)) * t.hScale;
    }
    t.matrix = multiply(t.matrix, [1, 0, 0, 1, x, 0]);
  };

  const count = Math.min(list.fnArray.length, MAX_PDF_OPERATIONS);
  if (list.fnArray.length > MAX_PDF_OPERATIONS) warnings.add(`Page ${number} has more than ${MAX_PDF_OPERATIONS.toLocaleString('en')} drawing operations; only the first ones were imported.`);
  for (let i = 0; i < count; i++) {
    const fn = list.fnArray[i];
    const args = (list.argsArray[i] ?? []) as unknown[];
    switch (fn) {
      case OPS.save:
        stack.push(copyState(state));
        break;
      case OPS.restore:
        if (stack.length > 0) state = stack.pop() as GraphicsState;
        break;
      case OPS.transform: {
        const m = asMatrix(args);
        if (m) state.ctm = multiply(state.ctm, m);
        break;
      }
      case OPS.paintFormXObjectBegin: {
        stack.push(copyState(state));
        const m = asMatrix(args[0]);
        if (m) state.ctm = multiply(state.ctm, m);
        break;
      }
      case OPS.paintFormXObjectEnd:
        if (stack.length > 0) state = stack.pop() as GraphicsState;
        break;
      case OPS.beginGroup: {
        flushText();
        stack.push(copyState(state));
        const group = args[0] as { matrix?: unknown; smask?: { subtype?: unknown } } | undefined;
        const m = asMatrix(group?.matrix);
        if (m) state.ctm = multiply(state.ctm, m);
        if (group?.smask) {
          // A soft mask's own drawing: gathered into the mask layer, drawn plainly.
          state.softMask = null;
          state.blend = 'NORMAL';
          captures.push({ entries: [], depth: stack.length, kind: 'mask', maskType: group.smask.subtype === 'Luminosity' ? 'LUMINANCE' : 'ALPHA' });
        }
        break;
      }
      case OPS.endGroup: {
        flushText();
        const capture = captures[captures.length - 1];
        if (capture && capture.kind === 'mask' && capture.depth === stack.length) {
          captures.pop();
          const layers = assemble(capture.entries);
          const props = { isMask: true, maskType: capture.maskType } as LayerPatch;
          if (layers.length === 0) warnings.add('A soft mask with nothing drawn in it was left out.');
          pendingMask = layers.length === 0 ? null : { layer: layers.length === 1 ? { ...(layers[0] as ImportedLayer), props: { ...(layers[0] as ImportedLayer).props, ...props } } : { type: 'GROUP', props: { name: 'Mask', ...props }, children: layers } };
        }
        if (stack.length > 0) state = stack.pop() as GraphicsState;
        break;
      }
      case OPS.beginAnnotation: {
        flushText();
        // An annotation's appearance (a form field's look, a highlight, a stamp): drawn in its box, as PDF.js draws it.
        const id = String(args[0] ?? '');
        drawnAnnotations.add(id);
        const info = annotationInfo.get(id);
        const rect = Array.isArray(args[1]) || ArrayBuffer.isView(args[1]) ? Array.from(args[1] as ArrayLike<number>).map(Number) : null;
        const transform = asMatrix(args[2]) ?? ([1, 0, 0, 1, 0, 0] as Matrix);
        const matrix = asMatrix(args[3]) ?? ([1, 0, 0, 1, 0, 0] as Matrix);
        stack.push(copyState(state));
        const inner = initialState(base);
        inner.clip = state.clip;
        if (rect && rect.length >= 4 && rect.every(Number.isFinite)) {
          const box = boundsOfPoints([applyToPoint(base, { x: rect[0] as number, y: rect[1] as number }), applyToPoint(base, { x: rect[2] as number, y: rect[3] as number })]);
          if (box) inner.clip = inner.clip ? intersect(inner.clip, box) : box;
        }
        inner.ctm = multiply(multiply(base, transform), matrix);
        state = inner;
        const name = info ? (info.subtype === 'Widget' ? `Field “${info.fieldName || 'Untitled'}”` : `${info.subtype} annotation`) : 'Annotation';
        captures.push({ entries: [], depth: stack.length, kind: 'annotation', name, clip: inner.clip, outerClip: state === inner ? (stack[stack.length - 1] as GraphicsState).clip : null });
        break;
      }
      case OPS.endAnnotation: {
        flushText();
        const capture = captures[captures.length - 1];
        if (capture && capture.kind === 'annotation' && capture.depth === stack.length) {
          captures.pop();
          // What is drawn in the annotation's own box is not clipped by it (it is made to fit); the group keeps the page's clip.
          const layers = assemble(capture.entries.map((entry) => (sameBox(entry.clip, capture.clip ?? null) ? { ...entry, clip: null } : entry)));
          const target = captures.length > 0 ? (captures[captures.length - 1] as { entries: Entry[] }).entries : made;
          const clip = capture.outerClip ?? null;
          if (layers.length === 1) target.push({ layer: { ...(layers[0] as ImportedLayer), props: { ...(layers[0] as ImportedLayer).props, name: capture.name } }, clip });
          else if (layers.length > 1) target.push({ layer: { type: 'GROUP', props: { name: capture.name }, children: layers }, clip });
        }
        if (stack.length > 0) state = stack.pop() as GraphicsState;
        break;
      }
      case OPS.setLineWidth:
        state.lineWidth = Number(args[0]) || 0;
        break;
      case OPS.setLineCap:
        state.cap = args[0] === 1 ? 'ROUND' : args[0] === 2 ? 'SQUARE' : 'NONE';
        break;
      case OPS.setLineJoin:
        state.join = args[0] === 1 ? 'ROUND' : args[0] === 2 ? 'BEVEL' : 'MITER';
        break;
      case OPS.setDash:
        state.dash = Array.isArray(args[0]) ? (args[0] as unknown[]).map(Number).filter(Number.isFinite) : [];
        break;
      case OPS.setGState:
        for (const entry of (Array.isArray(args[0]) ? args[0] : []) as unknown[][]) {
          const [key, value] = entry;
          if (key === 'ca' && typeof value === 'number') state.fillAlpha = Math.min(1, Math.max(0, value));
          else if (key === 'CA' && typeof value === 'number') state.strokeAlpha = Math.min(1, Math.max(0, value));
          else if (key === 'LW' && typeof value === 'number') state.lineWidth = value;
          else if (key === 'LC') state.cap = value === 1 ? 'ROUND' : value === 2 ? 'SQUARE' : 'NONE';
          else if (key === 'LJ') state.join = value === 1 ? 'ROUND' : value === 2 ? 'BEVEL' : 'MITER';
          else if (key === 'D' && Array.isArray(value)) state.dash = Array.isArray(value[0]) ? (value[0] as unknown[]).map(Number).filter(Number.isFinite) : [];
          else if (key === 'Font' && Array.isArray(value)) {
            state.text.font = typeof value[0] === 'string' ? value[0] : state.text.font;
            state.text.size = Number(value[1]) || state.text.size;
          } else if (key === 'SMask') {
            // PDF.js has drawn the mask's group just before (beginGroup … endGroup, above): it applies from here.
            flushText();
            state.softMask = value ? pendingMask : null;
          } else if (key === 'BM') {
            flushText();
            state.blend = typeof value === 'string' ? (BLEND_MODES[value] ?? 'NORMAL') : 'NORMAL';
          }
        }
        break;
      case OPS.setFillRGBColor: {
        const c = hexColour(args[0]);
        state.fill = c ? solidPaint(c.color, c.opacity) : state.fill;
        state.fillShading = null;
        state.fillTile = null;
        break;
      }
      case OPS.setStrokeRGBColor: {
        const c = hexColour(args[0]);
        state.stroke = c ? solidPaint(c.color, c.opacity) : state.stroke;
        break;
      }
      case OPS.setFillColorN:
      case OPS.setStrokeColorN: {
        const fill = fn === OPS.setFillColorN;
        const kind = args[0];
        if (kind === 'Shading' && typeof args[1] === 'string') {
          const ir = await objectOf(page, args[1]);
          const matrix = asMatrix(args[2]);
          if (Array.isArray(ir) && fill) {
            state.fillShading = { ir, matrix };
            state.fill = null;
          } else if (Array.isArray(ir)) {
            state.stroke = shadingPaint(ir, matrix ? multiply(base, matrix) : base, pageBox, 1, warnings) ?? state.stroke;
          }
        } else if (kind === 'TilingPattern') {
          // [kind, colour (uncoloured patterns), operator list, matrix, box, x step, y step, paint type]: the cell drawn as a picture, tiled.
          const rgb = args[1] && typeof (args[1] as ArrayLike<number>).length === 'number' && (args[1] as ArrayLike<number>).length >= 3 ? Array.from(args[1] as ArrayLike<number>).slice(0, 3).map((v) => Number(v) / 255) : null;
          const tile = rasterizeTile(args[2], { ops: OPS, matrix: asMatrix(args[3]) ?? ([1, 0, 0, 1, 0, 0] as Matrix), base, xstep: Number(args[5]), ystep: Number(args[6]), paintType: Number(args[7]), color: rgb ? { r: rgb[0] as number, g: rgb[1] as number, b: rgb[2] as number } : null });
          if (!tile) {
            warnings.add('A tiling pattern that could not be drawn was filled with a plain grey instead.');
            if (fill) {
              state.fill = solidPaint({ r: 0.5, g: 0.5, b: 0.5 });
              state.fillShading = null;
              state.fillTile = null;
            } else state.stroke = solidPaint({ r: 0.5, g: 0.5, b: 0.5 });
            break;
          }
          if (tile.partial) warnings.add('Text and pictures inside tiling patterns were left out of their tiles.');
          if (fill) {
            const png = await encodePng(tile.width, tile.height, tile.rgba, env.deflate);
            const hash = await env.sha256Hex(png);
            images[hash] ??= { mimeType: 'image/png', bytes: png, width: tile.width, height: tile.height };
            state.fill = { ...imagePaint(hash), scaleMode: 'TILE', tileScale: tile.pixelSize } as Paint;
            state.fillShading = null;
            state.fillTile = tile.average;
          } else {
            // A stroke takes the pattern's colour.
            state.stroke = solidPaint(tile.average.color, tile.average.opacity);
          }
        }
        break;
      }
      case OPS.clip:
        pendingClip = 'NONZERO';
        break;
      case OPS.eoClip:
        pendingClip = 'EVENODD';
        break;
      case OPS.constructPath: {
        // [paint operation, [path data], bounds] (PDF.js 5 and later).
        const paint = Number(args[0]);
        const paths = args[1] as ArrayLike<ArrayLike<number> | null> | undefined;
        pathLayer(paths?.[0] ?? null, paint);
        break;
      }
      case OPS.shadingFill: {
        const ir = typeof args[0] === 'string' ? await objectOf(page, args[0]) : null;
        if (!Array.isArray(ir)) {
          warnings.add('A gradient that could not be read was left out.');
          break;
        }
        // It paints the whole clip, in the space it was drawn in.
        const box = state.clip ?? pageBox;
        const paint = shadingPaint(ir, state.ctm, box, state.fillAlpha, warnings);
        if (paint) add({ type: 'RECTANGLE', props: { name: 'Gradient', ...box, fills: [paint], strokes: [] }, children: [] }, state.clip);
        break;
      }
      case OPS.beginText:
        state.text.matrix = [1, 0, 0, 1, 0, 0];
        state.text.lineMatrix = [1, 0, 0, 1, 0, 0];
        break;
      case OPS.endText:
        break;
      case OPS.setFont:
        state.text.font = typeof args[0] === 'string' ? args[0] : null;
        state.text.size = Number(args[1]) || 0;
        if (state.text.size < 0) state.text.size = -state.text.size;
        break;
      case OPS.setCharSpacing:
        state.text.charSpacing = Number(args[0]) || 0;
        break;
      case OPS.setWordSpacing:
        state.text.wordSpacing = Number(args[0]) || 0;
        break;
      case OPS.setHScale:
        state.text.hScale = (Number(args[0]) || 100) / 100;
        break;
      case OPS.setLeading:
        state.text.leading = Number(args[0]) || 0;
        break;
      case OPS.setLeadingMoveText:
        state.text.leading = -(Number(args[1]) || 0);
        moveText(Number(args[0]) || 0, Number(args[1]) || 0);
        break;
      case OPS.setTextRise:
        state.text.rise = Number(args[0]) || 0;
        break;
      case OPS.setTextRenderingMode:
        state.text.mode = Number(args[0]) || 0;
        break;
      case OPS.setTextMatrix: {
        const m = asMatrix(Array.isArray(args[0]) || ArrayBuffer.isView(args[0]) ? args[0] : args);
        if (m) {
          state.text.matrix = m;
          state.text.lineMatrix = m;
        }
        break;
      }
      case OPS.moveText:
        moveText(Number(args[0]) || 0, Number(args[1]) || 0);
        break;
      case OPS.nextLine:
        moveText(0, -state.text.leading);
        break;
      case OPS.showText:
      case OPS.showSpacedText:
        showText(args[0]);
        break;
      case OPS.nextLineShowText:
        moveText(0, -state.text.leading);
        showText(args[0]);
        break;
      case OPS.nextLineSetSpacingShowText:
        state.text.wordSpacing = Number(args[0]) || 0;
        state.text.charSpacing = Number(args[1]) || 0;
        moveText(0, -state.text.leading);
        showText(args[2]);
        break;
      case OPS.paintImageXObject:
      case OPS.paintImageXObjectRepeat:
        if (typeof args[0] === 'string') await imageLayer(await objectOf(page, args[0]), false, 'Image');
        if (fn === OPS.paintImageXObjectRepeat) warnings.add('A picture repeated many times was imported once.');
        break;
      case OPS.paintInlineImageXObject:
        await imageLayer(args[0] && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : null, false, 'Image');
        break;
      case OPS.paintImageMaskXObject:
        await imageLayer(args[0] && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : null, true, 'Mask');
        break;
      case OPS.paintImageMaskXObjectGroup:
      case OPS.paintImageMaskXObjectRepeat:
      case OPS.paintInlineImageXObjectGroup:
      case OPS.paintSolidColorImageMask:
        warnings.add('Some small stencil pictures (such as bitmap glyphs) were left out.');
        break;
      default:
        break;
    }
    // Text gathered so far ends when anything else is drawn over it.
    if (text && fn !== OPS.showText && fn !== OPS.showSpacedText && fn !== OPS.nextLineShowText && fn !== OPS.nextLineSetSpacingShowText && (fn === OPS.constructPath || fn === OPS.paintImageXObject || fn === OPS.shadingFill || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject)) flushText();
  }
  flushText();

  function moveText(x: number, y: number): void {
    state.text.lineMatrix = multiply(state.text.lineMatrix, [1, 0, 0, 1, x, y]);
    state.text.matrix = state.text.lineMatrix;
  }

  // Annotations PDF.js had no appearance for (comments, mostly) are not drawn.
  if (drawsAnnotations && [...annotationInfo.keys()].some((id) => !drawnAnnotations.has(id))) warnings.add('Annotations without an appearance of their own (such as comments) were left out.');
  // Groups left open at the end of the page are closed.
  while (captures.length > 0) {
    const capture = captures.pop() as { entries: Entry[] };
    (captures.length > 0 ? (captures[captures.length - 1] as { entries: Entry[] }).entries : made).push(...capture.entries);
  }
  return { name: `Page ${number}`, width, height, layers: assemble(made) };
}

/** Layers drawn under the same clip, one after another, put in one frame that clips them. */
function assemble(made: readonly { layer: ImportedLayer; clip: Box | null }[]): ImportedLayer[] {
  const layers: ImportedLayer[] = [];
  let group: { clip: Box; children: ImportedLayer[] } | null = null;
  for (const { layer, clip } of made) {
    if (clip === null || clip.width <= 0 || clip.height <= 0) {
      group = null;
      if (clip === null) layers.push(layer);
      continue;
    }
    if (!group || !sameBox(group.clip, clip)) {
      group = { clip, children: [] };
      layers.push({ type: 'FRAME', props: { name: 'Clip', ...clip, fills: [], clipsContent: true }, children: group.children });
    }
    group.children.push(layer);
  }
  // A clipping frame with only one picture or shape in it that it does not cut is just that layer.
  const simplified = layers.map((layer) => {
    if (layer.type !== 'FRAME' || layer.children.length !== 1) return layer;
    const only = layer.children[0] as ImportedLayer;
    const box = layer.props as Box;
    const inner = only.props as Partial<Box> & { rotation?: number };
    const inside = !inner.rotation && inner.x !== undefined && inner.y !== undefined && inner.width !== undefined && inner.height !== undefined && inner.x >= box.x - 0.01 && inner.y >= box.y - 0.01 && inner.x + inner.width <= box.x + box.width + 0.01 && inner.y + inner.height <= box.y + box.height + 0.01;
    return inside ? only : layer;
  });
  return simplified;
}

/** Whether subpaths are one closed rectangle with upright sides. */
function isAxisRectangle(subpaths: readonly Subpath[]): boolean {
  if (subpaths.length !== 1) return false;
  const only = subpaths[0] as Subpath;
  const curves = only.curves.filter((c) => !(c.p0.x === c.p3.x && c.p0.y === c.p3.y));
  if (curves.length < 3 || curves.length > 4) return false;
  const straight = curves.every((c) => c.p1.x === c.p0.x && c.p1.y === c.p0.y && c.p2.x === c.p3.x && c.p2.y === c.p3.y);
  if (!straight) return false;
  const upright = curves.every((c) => Math.abs(c.p0.x - c.p3.x) < 1e-6 || Math.abs(c.p0.y - c.p3.y) < 1e-6);
  if (!upright) return false;
  const first = curves[0] as PathCurve;
  const last = curves[curves.length - 1] as PathCurve;
  const closes = only.closed || (Math.abs(first.p0.x - last.p3.x) < 1e-6 && Math.abs(first.p0.y - last.p3.y) < 1e-6);
  return closes && (curves.length === 4 || only.closed);
}

/**
 * A PDF.js shading ("RadialAxial", with its type, box, stops and points) as a
 * gradient of a layer whose box in the frame's space is given; `matrix` takes
 * the shading's space to the frame's. Mesh shadings become their middle colour.
 */
function shadingPaint(ir: unknown[], matrix: Matrix, box: Box, alpha: number, warnings: Set<string>): Paint | null {
  if (ir[0] !== 'RadialAxial') {
    warnings.add('Mesh gradients were filled with a plain colour instead.');
    return solidPaint({ r: 0.5, g: 0.5, b: 0.5 }, alpha);
  }
  const type = ir[1];
  const rawStops = (Array.isArray(ir[3]) ? ir[3] : []) as [number, string][];
  const stops: GradientStop[] = [];
  for (const [offset, colour] of rawStops) {
    const c = hexColour(colour);
    if (!c) continue;
    // The transparent stops PDF.js adds at the ends of a gradient that does not extend are dropped.
    if (c.opacity === 0 && (offset === 0 || offset === 1) && colour === 'transparent') continue;
    const position = Math.min(1, Math.max(0, Number(offset) || 0));
    stops.push({ position: position < 1e-4 ? 0 : position > 1 - 1e-4 ? 1 : position, color: c.color, opacity: c.opacity });
  }
  if (stops.length === 0) return null;
  if (stops.length === 1) return solidPaint((stops[0] as GradientStop).color, alpha);
  const unit = (p: Point): Point => {
    const placed = applyToPoint(matrix, p);
    return { x: box.width > 0 ? (placed.x - box.x) / box.width : 0, y: box.height > 0 ? (placed.y - box.y) / box.height : 0 };
  };
  const p0 = (ir[4] ?? [0, 0]) as number[];
  const p1 = (ir[5] ?? [1, 0]) as number[];
  if (type === 'radial') {
    const r1 = Number(ir[7]) || 0;
    const centre = { x: Number(p1[0]) || 0, y: Number(p1[1]) || 0 };
    if (Number(ir[6]) > 0) warnings.add('Radial gradients with two circles were simplified to one circle.');
    const paint: GradientPaint = { type: 'GRADIENT_RADIAL', stops, from: unit(centre), to: unit({ x: centre.x + r1, y: centre.y }), opacity: alpha, visible: true };
    return paint;
  }
  const paint: GradientPaint = { type: 'GRADIENT_LINEAR', stops, from: unit({ x: Number(p0[0]) || 0, y: Number(p0[1]) || 0 }), to: unit({ x: Number(p1[0]) || 0, y: Number(p1[1]) || 0 }), opacity: alpha, visible: true };
  return paint;
}

/** Where page frames go when a file is placed: side by side, with a gap. */
export function pdfPagePositions(pages: readonly { width: number; height: number }[]): Point[] {
  const out: Point[] = [];
  let x = 0;
  for (const page of pages) {
    out.push({ x, y: 0 });
    x += page.width + PDF_PAGE_GAP;
  }
  return out;
}

/**
 * Puts the pages read from a PDF file into a document: one frame a page (white,
 * clipping, named "<file> — Page N"), side by side from `at`, with the
 * pictures' descriptions added to the document's assets (their bytes are kept
 * by whoever stores assets). Returns the document and the frames.
 */
export function placePdf(doc: Document, parentId: NodeId, imported: ImportedPdf, name: string, at: Point): { doc: Document; ids: NodeId[] } {
  const assets: Record<string, AssetInfo> = { ...doc.assets };
  for (const [hash, image] of Object.entries(imported.images)) assets[hash] ??= { mimeType: image.mimeType, width: image.width, height: image.height, name: `${name}.png` };
  let next: Document = { ...doc, assets };
  const ids: NodeId[] = [];
  const positions = pdfPagePositions(imported.pages);
  imported.pages.forEach((page, index) => {
    const position = positions[index] as Point;
    const title = imported.pages.length === 1 ? name : `${name} — ${page.name}`;
    const placed = placeSvg(next, parentId, { width: page.width, height: page.height, layers: page.layers, warnings: [] }, title, { x: at.x + position.x, y: at.y + position.y });
    next = placed.doc;
    const frame = next.nodes[placed.id];
    if (isLayer(frame)) next = { ...next, nodes: { ...next.nodes, [placed.id]: { ...frame, fills: [solidPaint({ r: 1, g: 1, b: 1 })] } } };
    ids.push(placed.id);
  });
  return { doc: next, ids };
}
