import { createLayer, createPage, imagePaint, solidPaint, WHITE } from '../../document/factory';
import type {
  ArrowType,
  AssetInfo,
  DesignNode,
  Document,
  Effect,
  FrameNode,
  GradientPaint,
  ImagePaint,
  LayerNode,
  LayerPatch,
  LayerType,
  NodeId,
  PageNode,
  Paint,
  RGB,
  StrokeCap,
  StrokeJoin,
  TextAlign,
  TextNode,
  TextRangeStyle,
  TextStyleRange,
  Transition,
  Variable,
  VariableCollection,
  VerticalAlign,
} from '../../document/schema';
import { repairDocument } from '../../document/validate';
import { isZip, MAX_ZIP_BYTES, readZip } from '../../files/zip';
import { createId } from '../../ids';
import { transformSubpaths, type Subpath } from '../../import/pathData';
import { elements, localName, parseXml, textOf, type XmlElement } from '../../import/xml';
import type { Rect } from '../../math/geometry';
import { DEFAULT_TRANSITION, newAction, newTrigger } from '../../ops/prototype';
import { freshKeys } from '../../order';
import { arrangeSlides, SLIDE_WIDTH } from '../../slides/slides';
import { safeHyperlink } from '../../text/details';
import { layoutText, type TextMeasurer } from '../../text/layout';
import { normalizeRanges } from '../../text/ranges';
import { clamp01, FormatImportError, imageSize, round2, vectorFromSubpaths } from '../common';
import { adjustments, customPaths, isKnownPreset, presetPaths } from './shapes';
import { attribute, child, childrenOf, colorIn, DEFAULT_MAP, fromLinear, readTheme, toLinear, type Color, type Palette, type Theme } from './theme';

/**
 * PowerPoint files (`.pptx`, and the shows and templates `.ppsx` and
 * `.potx`): a ZIP archive of XML parts, as ECMA-376 describes them. A deck
 * becomes a slides page with a frame for each slide. What a slide takes from
 * its layout and master (places, type, background, decorations) is written
 * into it, because Evora's slides stand on their own; colours that are the
 * theme's are tied to variables, so the palette can still be changed in one
 * place.
 *
 * The file is untrusted. Parts are looked up by name in what was read from
 * the archive and nowhere else, so a path cannot lead outside it; nothing it
 * links to is fetched; the archive, each part, the slides, the layers and
 * how deep groups nest are all limited; and the document goes through the
 * same repair as any file that is opened.
 */

const MAX_ENTRIES = 50_000;
/** The most one XML part may be, and all of those read together. */
const MAX_PART = 64 * 2 ** 20;
const MAX_XML = 512 * 2 ** 20;
const MAX_SLIDES = 2_000;
const MAX_LAYERS = 60_000;
const MAX_DEPTH = 30;
const MAX_CELLS = 5_000;
const MAX_TEXT = 200_000;
/** What all boxes and outlines may come to: a layout is written into every slide that has it, so a small file could ask for very much. */
const MAX_ALL_TEXT = 20_000_000;
const MAX_ALL_CURVES = 3_000_000;
/** The placeholders of one layout or master that are looked through. */
const MAX_PLACES = 500;
const EMU_PER_POINT = 12_700;
const DEGREE = 60_000;

export interface PptxEnvironment {
  inflateRaw(bytes: Uint8Array, limit?: number): Promise<Uint8Array>;
  sha256Hex(bytes: Uint8Array): Promise<string>;
  measurer: TextMeasurer;
  /** Called between slides, so that a long deck does not hold up the screen. */
  pause?(): Promise<void>;
}

export interface PptxRead {
  doc: Document;
  images: Record<string, { mimeType: string; bytes: Uint8Array }>;
  /** What was in the file that was not brought over, or was in another way, a line each. */
  notConverted: string[];
}

interface Rel {
  type: string;
  /** The part's name, or the address when it is outside the file. */
  target: string;
  external: boolean;
}

/** A box on its way to a layer: in the parent's own space, unturned, with its turn and flips. */
interface Box extends Rect {
  rotation: number;
  flipH: boolean;
  flipV: boolean;
}

/** One slide, layout or master being read. */
interface Source {
  path: string;
  root: XmlElement;
  rels: ReadonlyMap<string, Rel>;
}

interface LayoutParts {
  layout: Source | null;
  master: Source | null;
  theme: Theme;
  map: ReadonlyMap<string, string>;
}

/** Where shapes are being put. */
interface Place {
  parentId: NodeId;
  from: Source;
  palette: Palette;
  parts: LayoutParts;
  slideId: NodeId;
  depth: number;
  /** Whether these are the shapes of a diagram, which cannot have a diagram in it again. */
  diagram?: true;
  /** From the file's units to the parent's space. */
  box(x: number, y: number, width: number, height: number, rotation: number, flipH: boolean, flipV: boolean): Box;
  groupFill: XmlElement | null;
  /** The layers the slide's own shapes became, by the shapes' IDs; null while a layout is read. */
  shapes: Map<string, NodeId> | null;
}

const numberOf = (text: string | undefined, otherwise = 0): number => {
  if (text === undefined || text === '') return otherwise;
  const value = Number(text);
  return Number.isFinite(value) ? Math.min(1e10, Math.max(-1e10, value)) : otherwise;
};
const num = (element: XmlElement | undefined, name: string, otherwise = 0): number => numberOf(attribute(element, name), otherwise);
const on = (value: string | undefined): boolean => value === '1' || value === 'true' || value === 'on';
const off = (value: string | undefined): boolean => value === '0' || value === 'false' || value === 'off';
/** Percentages are in hundred-thousandths, or written with the sign. */
const share = (text: string | undefined, otherwise = 0): number => (text === undefined ? otherwise : text.endsWith('%') ? numberOf(text.slice(0, -1)) / 100 : numberOf(text) / 100_000);
/** A row of elements down from one: `path(shape, 'nvSpPr', 'nvPr', 'ph')`. */
const path = (from: XmlElement | undefined | null, ...names: string[]): XmlElement | undefined => names.reduce<XmlElement | undefined>((at, name) => child(at, name), from ?? undefined);
const turnOf = (degrees: number): number => {
  const turn = ((((degrees + 180) % 360) + 360) % 360) - 180;
  return Math.abs(turn) < 1e-6 ? 0 : round2(turn);
};

/** Where a relationship leads, as a part's name: from the folder of the part it is in, never out of the archive. */
export function partName(base: string, target: string): string {
  let clean = target.split('#')[0] as string;
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // Written with a stray percent sign: taken as it is.
  }
  clean = clean.replace(/\\/g, '/');
  const out = clean.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const step of clean.split('/')) {
    if (step === '..') out.pop();
    else if (step !== '' && step !== '.') out.push(step);
  }
  return out.join('/');
}

const FILLS = new Set(['noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill']);
const fillIn = (properties: XmlElement | undefined | null): XmlElement | undefined => (properties ? elements(properties).find((each) => FILLS.has(localName(each.name))) : undefined);

/** Shapes, in the order they are painted. An element with alternatives gives the one written for programs that do not know the newer one. */
function shapesIn(tree: XmlElement): XmlElement[] {
  const out: XmlElement[] = [];
  for (const each of elements(tree)) {
    if (localName(each.name) !== 'AlternateContent') out.push(each);
    else {
      const fallback = child(each, 'Fallback');
      const from = fallback && elements(fallback).length > 0 ? fallback : child(each, 'Choice');
      if (from) out.push(...elements(from));
    }
  }
  return out;
}

interface RunStyle {
  size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  caps: boolean;
  spacing: number;
  font: string | null;
  color: Color | null;
  link?: string;
}

interface ParagraphStyle {
  align: string;
  level: number;
  list: 'NONE' | 'BULLETED' | 'NUMBERED';
  /** A share of the usual line height, or points. */
  line: { share: number } | { points: number };
  before: { share: number } | { points: number };
  after: { share: number } | { points: number };
  rtl: boolean;
}

const PLAIN_RUN: RunStyle = { size: 18, bold: false, italic: false, underline: false, strike: false, caps: false, spacing: 0, font: null, color: null };
const PLAIN_PARAGRAPH: ParagraphStyle = { align: 'l', level: 0, list: 'NONE', line: { share: 1 }, before: { points: 0 }, after: { points: 0 }, rtl: false };

const ARROWS = new Map<string, ArrowType>([['triangle', 'TRIANGLE'], ['stealth', 'TRIANGLE'], ['arrow', 'LINE'], ['oval', 'CIRCLE'], ['diamond', 'DIAMOND']]);
const DASHES = new Map<string, number[]>([['dash', [4, 3]], ['sysDash', [3, 1]], ['dot', [1, 3]], ['sysDot', [1, 1]], ['lgDash', [8, 3]], ['dashDot', [4, 3, 1, 3]], ['lgDashDot', [8, 3, 1, 3]], ['lgDashDotDot', [8, 3, 1, 3, 1, 3]], ['sysDashDot', [3, 1, 1, 1]], ['sysDashDotDot', [3, 1, 1, 1, 1, 1]]]);
/** The placeholder a type stands for when a layout or master has none of exactly that type. */
const kindOfPlace = (type: string): string => (type === 'ctrTitle' ? 'title' : ['title', 'dt', 'ftr', 'sldNum'].includes(type) ? type : 'body');

class PptxReader {
  private readonly missed = new Map<string, number>();
  private readonly nodes: Record<NodeId, DesignNode> = {};
  private readonly orders = new Map<NodeId, NodeId[]>();
  private readonly images: PptxRead['images'] = {};
  private readonly assets: Record<string, AssetInfo> = {};
  private readonly hashes = new Map<string, Promise<string | null>>();
  private readonly themes = new Map<string, Theme>();
  private readonly sources = new Map<string, Source | null>();
  private readonly layouts = new Map<string, LayoutParts>();
  private readonly variables: Record<string, Variable> = {};
  private readonly collections: Record<string, VariableCollection> = {};
  private readonly slots = new Map<string, Map<string, string>>();
  private readonly slideIds = new Map<string, NodeId>();
  private xmlRead = 0;
  private layers = 0;
  private textRead = 0;
  private curves = 0;
  private readonly places = new Map<Source, { shape: XmlElement; ph: XmlElement }[]>();
  /** Units of the canvas for one of the file's. */
  private scale = 1;
  private defaults: XmlElement | undefined;

  constructor(private readonly files: Map<string, Uint8Array>, private readonly name: string, private readonly env: PptxEnvironment, private readonly names: readonly string[]) {}

  private miss(what: string, count = 1): void {
    this.missed.set(what, (this.missed.get(what) ?? 0) + count);
  }

  // ----------------------------------------------------------------- parts

  private xml(part: string): XmlElement | null {
    const bytes = this.files.get(part);
    if (!bytes) return null;
    this.xmlRead += bytes.length;
    if (bytes.length > MAX_PART || this.xmlRead > MAX_XML) throw new FormatImportError('The PowerPoint file has more text in it than is read.');
    const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
    try {
      return parseXml(new TextDecoder(wide).decode(bytes));
    } catch {
      this.miss('Damaged parts of the file');
      return null;
    }
  }

  private relsOf(part: string): Map<string, Rel> {
    const cut = part.lastIndexOf('/') + 1;
    const root = this.xml(`${part.slice(0, cut)}_rels/${part.slice(cut)}.rels`);
    const out = new Map<string, Rel>();
    for (const rel of root ? childrenOf(root, 'Relationship') : []) {
      const target = rel.attributes.Target ?? '';
      const external = rel.attributes.TargetMode === 'External';
      out.set(rel.attributes.Id ?? '', { type: (rel.attributes.Type ?? '').split('/').pop() ?? '', target: external ? target : partName(part, target), external });
    }
    return out;
  }

  private source(part: string | undefined): Source | null {
    if (!part) return null;
    let found = this.sources.get(part);
    if (found === undefined) {
      const root = this.xml(part);
      found = root ? { path: part, root, rels: this.relsOf(part) } : null;
      this.sources.set(part, found);
    }
    return found;
  }

  private static related(source: Source | null, type: string): string | undefined {
    for (const rel of source?.rels.values() ?? []) if (rel.type === type && !rel.external) return rel.target;
    return undefined;
  }

  private theme(part: string | undefined): Theme {
    let theme = this.themes.get(part ?? '');
    if (!theme) {
      theme = readTheme(part ? this.xml(part) : null);
      this.themes.set(part ?? '', theme);
    }
    return theme;
  }

  private layoutOf(slide: Source): LayoutParts {
    const part = PptxReader.related(slide, 'slideLayout') ?? '';
    let parts = this.layouts.get(part);
    if (!parts) {
      const layout = this.source(part);
      const master = this.source(PptxReader.related(layout, 'slideMaster'));
      const map = new Map(DEFAULT_MAP);
      for (const [key, value] of Object.entries(child(master?.root, 'clrMap')?.attributes ?? {})) map.set(key, value);
      parts = { layout, master, theme: this.theme(PptxReader.related(master, 'theme')), map };
      this.layouts.set(part, parts);
    }
    return parts;
  }

  // ---------------------------------------------------------------- layers

  private put(type: LayerType, parentId: NodeId, props: LayerPatch, id: NodeId = createId()): LayerNode {
    const node = { ...createLayer(type, parentId, 'a0', props), id } as LayerNode;
    this.nodes[id] = node;
    this.layers++;
    const siblings = this.orders.get(parentId);
    if (siblings) siblings.push(id);
    else this.orders.set(parentId, [id]);
    return node;
  }

  private drop(id: NodeId): void {
    const node = this.nodes[id];
    if (!node) return;
    const siblings = this.orders.get(node.parentId as NodeId);
    if (siblings) this.orders.set(node.parentId as NodeId, siblings.filter((other) => other !== id));
    delete this.nodes[id];
  }

  /** The variable of a colour that is exactly one of the theme's. */
  private variableOf(theme: Theme, slot: string | undefined): string | null {
    const color = slot === undefined ? undefined : theme.colors.get(slot);
    if (!color) return null;
    // A file can have the same theme once for every master (LibreOffice writes it so): that is one palette.
    const key = JSON.stringify([theme.name, [...theme.colors]]);
    let held = this.slots.get(key);
    if (!held) {
      const collectionId = createId();
      const modeId = createId();
      held = new Map();
      const labels: [string, string][] = [['dk1', 'Text 1'], ['lt1', 'Background 1'], ['dk2', 'Text 2'], ['lt2', 'Background 2'], ...([1, 2, 3, 4, 5, 6] as const).map((i): [string, string] => [`accent${i}`, `Accent ${i}`]), ['hlink', 'Link'], ['folHlink', 'Followed link']];
      for (const [key, label] of labels) {
        const id = createId();
        held.set(key, id);
        this.variables[id] = { id, name: label, description: '', collectionId, type: 'COLOR', scopes: [], valuesByMode: { [modeId]: { ...(theme.colors.get(key) as RGB), a: 1 } }, remote: null };
      }
      const named = `Theme colours: ${theme.name.slice(0, 80)}`;
      this.collections[collectionId] = { id: collectionId, name: named, modes: [{ id: modeId, name: 'Default' }], remote: null };
      this.slots.set(key, held);
    }
    return held.get(slot as string) ?? null;
  }

  // -------------------------------------------------------------- pictures

  private image(from: Source, blip: XmlElement | undefined): Promise<string | null> {
    const id = attribute(blip, 'embed');
    if (!id) {
      this.miss(attribute(blip, 'link') ? 'Pictures that are only linked to, not in the file' : 'Pictures that are missing from the file');
      return Promise.resolve(null);
    }
    const rel = from.rels.get(id);
    if (!rel || rel.external) {
      this.miss(rel ? 'Pictures that are only linked to, not in the file' : 'Pictures that are missing from the file');
      return Promise.resolve(null);
    }
    let found = this.hashes.get(rel.target);
    if (!found) {
      found = this.keep(rel.target);
      this.hashes.set(rel.target, found);
    }
    return found.then((hash) => {
      if (!hash) this.miss(/\.(emf|wmf)$/i.test(rel.target) ? 'Pictures in Windows Metafile format (EMF, WMF)' : 'Pictures in a format that cannot be shown (TIFF, say), or damaged');
      return hash;
    });
  }

  private async keep(part: string): Promise<string | null> {
    const bytes = this.files.get(part);
    if (!bytes) return null;
    const { mimeType, width, height } = imageSize(bytes);
    if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(mimeType) || width <= 0 || height <= 0) return null;
    const hash = await this.env.sha256Hex(bytes);
    this.images[hash] = { mimeType, bytes };
    this.assets[hash] = { mimeType, width, height, name: part.slice(part.lastIndexOf('/') + 1) };
    return hash;
  }

  /** A picture as a fill of a box this big. */
  private async imageFill(from: Source, fill: XmlElement, width: number, height: number): Promise<ImagePaint | null> {
    const blip = child(fill, 'blip');
    const hash = await this.image(from, blip);
    if (!hash) return null;
    const size = this.assets[hash] as AssetInfo;
    const paint = imagePaint(hash);
    for (const effect of blip ? elements(blip) : []) {
      const kind = localName(effect.name);
      if (kind === 'alphaModFix') paint.opacity = clamp01(share(attribute(effect, 'amt'), 1));
      else if (kind === 'grayscl') paint.saturation = -1;
      else if (kind === 'lum') {
        paint.exposure = Math.min(1, Math.max(-1, share(attribute(effect, 'bright'))));
        paint.contrast = Math.min(1, Math.max(-1, share(attribute(effect, 'contrast'))));
      } else if (['duotone', 'biLevel', 'clrChange', 'clrRepl', 'fillOverlay', 'blur', 'hsl', 'tint'].includes(kind)) this.miss('Recolouring of pictures');
    }
    const tile = child(fill, 'tile');
    if (tile) {
      const scale = (share(attribute(tile, 'sx'), 1) * 9525 * this.scale * 100) / 100;
      return { ...paint, scaleMode: 'TILE', tileScale: Math.min(100, Math.max(0.01, Math.abs(scale))) };
    }
    const cut = child(fill, 'srcRect');
    const [l, t, r, b] = ['l', 't', 'r', 'b'].map((side) => share(attribute(cut, side))) as [number, number, number, number];
    const over = path(fill, 'stretch', 'fillRect');
    const [fl, ft, fr, fb] = ['l', 't', 'r', 'b'].map((side) => share(attribute(over, side))) as [number, number, number, number];
    const shape = width / Math.max(0.01, height);
    if ([l, t, r, b].every((side) => side === 0) && (fl > 0.001 || ft > 0.001 || fr > 0.001 || fb > 0.001)) {
      const inner = (width * (1 - fl - fr)) / Math.max(0.01, height * (1 - ft - fb));
      if (Math.abs(inner / (size.width / size.height) - 1) < 0.03) return { ...paint, scaleMode: 'FIT' };
      this.miss('Pictures set in from the edge of their shape (they fill it)');
    }
    // The part that shows: what is cut off, and of the rest what a picture larger than its shape leaves outside it.
    const seen = (from1: number, to: number, out1: number, out2: number): [number, number] => {
      const length = Math.max(0.001, 1 - from1 - to);
      const wide = Math.max(0.001, 1 - Math.min(0, out1) - Math.min(0, out2));
      return [from1 + (length * -Math.min(0, out1)) / wide, length / wide];
    };
    const [x, w] = seen(l, r, fl, fr);
    const [y, h] = seen(t, b, ft, fb);
    if (x < -0.001 || y < -0.001 || x + w > 1.001 || y + h > 1.001) this.miss('Pictures with an empty margin around them (the margin is left out)');
    const left = Math.min(0.999, Math.max(0, x));
    const top = Math.min(0.999, Math.max(0, y));
    const crop = { x: left, y: top, width: Math.max(0.001, Math.min(1, x + w) - left), height: Math.max(0.001, Math.min(1, y + h) - top) };
    const whole = crop.width > 0.9995 && crop.height > 0.9995;
    if (whole && Math.abs(shape / (size.width / size.height) - 1) < 0.01) return paint;
    return { ...paint, scaleMode: 'CROP', crop };
  }

  // ---------------------------------------------------------------- paints

  private gradient(fill: XmlElement, palette: Palette, width: number, height: number): GradientPaint | null {
    const stops = childrenOf(child(fill, 'gsLst'), 'gs')
      .slice(0, 64)
      .flatMap((stop) => {
        const color = colorIn(stop, palette);
        return color ? [{ position: clamp01(share(attribute(stop, 'pos'))), color: color.color, opacity: color.alpha }] : [];
      })
      .sort((a, b) => a.position - b.position);
    if (stops.length === 0) return null;
    if (stops.length === 1) stops.push({ ...(stops[0] as (typeof stops)[number]), position: 1 });
    const round = child(fill, 'path');
    if (round) {
      if (attribute(round, 'path') !== 'circle') this.miss('Gradients in the shape of a box (they are round)');
      const to = child(round, 'fillToRect');
      const x = clamp01((share(attribute(to, 'l'), 0.5) + 1 - share(attribute(to, 'r'), 0.5)) / 2);
      const y = clamp01((share(attribute(to, 't'), 0.5) + 1 - share(attribute(to, 'b'), 0.5)) / 2);
      // It ends at the corner farthest away.
      const far = Math.max(x, 1 - x) * Math.SQRT2;
      return { type: 'GRADIENT_RADIAL', stops, from: { x, y }, to: { x: x + (x > 0.5 ? -far : far), y }, opacity: 1, visible: true };
    }
    let angle = ((num(child(fill, 'lin'), 'ang') / DEGREE) * Math.PI) / 180;
    if (on(attribute(child(fill, 'lin'), 'scaled')) && width > 0 && height > 0) angle = Math.atan2(Math.sin(angle) * height, Math.cos(angle) * width);
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const half = (Math.abs(width * dx) + Math.abs(height * dy)) / 2;
    const w = Math.max(0.01, width);
    const h = Math.max(0.01, height);
    return { type: 'GRADIENT_LINEAR', stops, from: { x: 0.5 - (dx * half) / w, y: 0.5 - (dy * half) / h }, to: { x: 0.5 + (dx * half) / w, y: 0.5 + (dy * half) / h }, opacity: 1, visible: true };
  }

  /** What an element of a fill is as a paint, with the theme's variable when it is one of its colours. Null: nothing is painted. */
  private async paint(fill: XmlElement, from: Source, palette: Palette, width: number, height: number, groupFill: XmlElement | null = null): Promise<{ paint: Paint; variable: string | null } | null> {
    const kind = localName(fill.name);
    if (kind === 'solidFill') {
      const color = colorIn(fill, palette);
      return color && { paint: solidPaint(color.color, color.alpha), variable: this.variableOf(palette.theme, color.slot) };
    }
    if (kind === 'gradFill') {
      const paint = this.gradient(fill, palette, width, height);
      return paint && { paint, variable: null };
    }
    if (kind === 'blipFill') {
      const paint = await this.imageFill(from, fill, width, height);
      return paint && { paint, variable: null };
    }
    if (kind === 'pattFill') {
      this.miss('Pattern fills (a plain colour instead)');
      const front = colorIn(child(fill, 'fgClr'), palette);
      const back = colorIn(child(fill, 'bgClr'), palette);
      const percent = Number(/^pct(\d+)$/.exec(attribute(fill, 'prst') ?? '')?.[1] ?? 35) / 100;
      const a = front?.color ?? { r: 0, g: 0, b: 0 };
      const c = back?.color ?? WHITE;
      const mix = (key: keyof RGB): number => a[key] * percent + c[key] * (1 - percent);
      return { paint: solidPaint({ r: mix('r'), g: mix('g'), b: mix('b') }), variable: null };
    }
    if (kind === 'grpFill' && groupFill && localName(groupFill.name) !== 'grpFill') return this.paint(groupFill, from, palette, width, height);
    return null;
  }

  /** The fill, stroke and effects of a shape: its own, else those of the placeholder it fills, else those of its style. */
  private async looks(properties: readonly (XmlElement | undefined)[], style: XmlElement | undefined, place: Place, box: Rect): Promise<LayerPatch> {
    const { palette, from } = place;
    const bound: Record<string, string> = {};
    const styled = (name: string): Palette => ({ ...palette, own: colorIn(child(style, name), palette) });
    const patch: LayerPatch = { fills: [], strokes: [], effects: [] };

    const own = properties.map(fillIn).find((found) => found !== undefined);
    const fillRef = child(style, 'fillRef');
    const index = num(fillRef, 'idx');
    const fromTheme = index >= 1000 ? palette.theme.backgrounds[index - 1001] : palette.theme.fills[index - 1];
    const fill = own ?? (index > 0 ? fromTheme : undefined);
    if (fill) {
      const found = await this.paint(fill, from, own ? palette : styled('fillRef'), box.width, box.height, place.groupFill);
      if (found) {
        patch.fills = [found.paint];
        if (found.variable) bound['fills.0'] = found.variable;
      }
    }

    const lines = properties.map((each) => child(each, 'ln')).filter((line): line is XmlElement => line !== undefined);
    const lineRef = child(style, 'lnRef');
    const themeLine = num(lineRef, 'idx') > 0 ? palette.theme.lines[num(lineRef, 'idx') - 1] : undefined;
    const all = themeLine ? [...lines, themeLine] : lines;
    const strokeFill = all.map(fillIn).find((found) => found !== undefined);
    if (strokeFill) {
      const found = await this.paint(strokeFill, from, lines.some((line) => fillIn(line) === strokeFill) ? palette : styled('lnRef'), box.width, box.height);
      const first = (name: string): XmlElement | undefined => all.map((line) => child(line, name)).find((each) => each !== undefined);
      const width = numberOf(all.map((line) => attribute(line, 'w')).find((value) => value !== undefined), 9525) * this.scale;
      if (found && width > 0) {
        if (found.variable) bound['strokes.0'] = found.variable;
        patch.strokes = [found.paint];
        patch.strokeWeight = round2(Math.max(0.05, width));
        patch.strokeAlign = 'CENTER';
        const cap = all.map((line) => attribute(line, 'cap')).find((value) => value !== undefined);
        patch.strokeCap = ({ rnd: 'ROUND', sq: 'SQUARE' } as Record<string, StrokeCap>)[cap ?? ''] ?? 'NONE';
        const join: StrokeJoin = first('round') ? 'ROUND' : first('bevel') ? 'BEVEL' : 'MITER';
        patch.strokeJoin = join;
        const weight = patch.strokeWeight;
        const custom = first('custDash');
        const dash = custom ? childrenOf(custom, 'ds').slice(0, 16).flatMap((each) => [share(attribute(each, 'd')), share(attribute(each, 'sp'))]) : DASHES.get(attribute(first('prstDash'), 'val') ?? '');
        if (dash?.some((length) => length > 0)) patch.dashPattern = dash.map((length) => round2(Math.max(0, length) * weight));
        const head = ARROWS.get(attribute(first('headEnd'), 'type') ?? '');
        const tail = ARROWS.get(attribute(first('tailEnd'), 'type') ?? '');
        if (head) (patch as { startArrow?: ArrowType }).startArrow = head;
        if (tail) (patch as { endArrow?: ArrowType }).endArrow = tail;
      }
    }

    const effectRef = num(child(style, 'effectRef'), 'idx');
    const effects = properties.map((each) => child(each, 'effectLst')).find((each) => each !== undefined) ?? (effectRef > 0 ? child(palette.theme.effects[effectRef - 1], 'effectLst') : undefined);
    if (effects) patch.effects = this.effects(effects, effectRef > 0 ? styled('effectRef') : palette, box);
    if (properties.some((each) => child(each, 'effectDag'))) this.miss('Effects of a newer kind');
    if (properties.some((each) => child(each, 'sp3d') || attribute(path(each, 'scene3d', 'camera'), 'prst')?.match(/perspective|isometric|oblique/))) this.miss('Three-dimensional looks (the shape is flat)');
    if (Object.keys(bound).length > 0) patch.boundVariables = bound;
    return patch;
  }

  private effects(list: XmlElement, palette: Palette, box: Rect): Effect[] {
    const out: Effect[] = [];
    for (const effect of elements(list).slice(0, 10)) {
      const kind = localName(effect.name);
      if (kind === 'outerShdw' || kind === 'innerShdw') {
        const color = colorIn(effect, palette) ?? { color: { r: 0, g: 0, b: 0 }, alpha: 0.4 };
        const angle = ((num(effect, 'dir') / DEGREE) * Math.PI) / 180;
        const far = num(effect, 'dist') * this.scale;
        const grow = kind === 'outerShdw' ? ((share(attribute(effect, 'sx'), 1) - 1) * box.width) / 2 : 0;
        out.push({ type: kind === 'outerShdw' ? 'DROP_SHADOW' : 'INNER_SHADOW', color: color.color, opacity: color.alpha, offsetX: round2(Math.cos(angle) * far), offsetY: round2(Math.sin(angle) * far), blur: round2(Math.min(1000, Math.max(0, num(effect, 'blurRad') * this.scale))), spread: round2(Math.min(1000, Math.max(-1000, grow))), visible: true });
      } else if (kind === 'glow') {
        const color = colorIn(effect, palette);
        if (color) out.push({ type: 'DROP_SHADOW', color: color.color, opacity: color.alpha, offsetX: 0, offsetY: 0, blur: round2(Math.min(1000, num(effect, 'rad') * this.scale)), spread: 0, visible: true });
      } else if (kind === 'reflection') this.miss('Reflections');
      else if (kind === 'softEdge') this.miss('Soft edges');
      else this.miss('Effects of other kinds');
    }
    return out;
  }

  // ----------------------------------------------------------------- shapes

  /** A part of a box as a box of its own, turned with it. */
  private static within(box: Box, part: Rect): { x: number; y: number; width: number; height: number; rotation: number } {
    const turn = (box.rotation * Math.PI) / 180;
    const dx = part.x + part.width / 2 - box.width / 2;
    const dy = part.y + part.height / 2 - box.height / 2;
    const x = box.x + box.width / 2 + dx * Math.cos(turn) - dy * Math.sin(turn);
    const y = box.y + box.height / 2 + dx * Math.sin(turn) + dy * Math.cos(turn);
    return { x: x - part.width / 2, y: y - part.height / 2, width: part.width, height: part.height, rotation: turnOf(box.rotation) };
  }

  /** The outline of a shape as a layer. */
  private outline(properties: readonly (XmlElement | undefined)[], box: Box, looks: LayerPatch, name: string, parentId: NodeId): { node: LayerNode; plain: boolean } {
    const { width, height } = box;
    const custom = properties.map((each) => child(each, 'custGeom')).find((each) => each !== undefined);
    const named = properties.map((each) => child(each, 'prstGeom')).find((each) => each !== undefined);
    const preset = attribute(named, 'prst') ?? 'rect';
    const adjust = adjustments(named);
    const { startArrow, endArrow, ...plainLooks } = looks as LayerPatch & { startArrow?: ArrowType; endArrow?: ArrowType };
    const arrows = { ...(startArrow ? { startArrow } : {}), ...(endArrow ? { endArrow } : {}) };
    const common = { name, ...PptxReader.within(box, { x: 0, y: 0, width: Math.max(0.01, width), height: Math.max(0.01, height) }) };
    let subpaths: Subpath[] | null = null;
    if (custom && !named) {
      subpaths = this.curves > MAX_ALL_CURVES ? null : customPaths(custom, width, height, width / this.scale, height / this.scale);
      for (const each of subpaths ?? []) this.curves += each.curves.length + 1;
      if (!subpaths) this.miss('Drawn shapes that are empty or too large (a box instead)');
    } else if (preset === 'line' || preset === 'straightConnector1') {
      const [x1, x2] = box.flipH ? [width, 0] : [0, width];
      const [y1, y2] = box.flipV ? [height, 0] : [0, height];
      const length = Math.max(0.01, Math.hypot(width, height));
      const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
      const at = { x: box.x + width / 2 - length / 2, y: box.y + height / 2 };
      return { node: this.put('LINE', parentId, { ...plainLooks, ...arrows, name, fills: [], boundVariables: strokesOnly(plainLooks.boundVariables), ...at, width: length, height: 0, rotation: turnOf(angle + box.rotation) } as LayerPatch), plain: false };
    } else if (preset !== 'rect' && preset !== 'roundRect' && preset !== 'ellipse' && preset !== 'flowChartProcess') {
      if (isKnownPreset(preset)) subpaths = presetPaths(preset, width, height, adjust);
      else this.miss(`Shapes Evora has no outline for (a box instead): ${preset.replace(/[^\w]/g, '').slice(0, 40)}`);
    }
    if (subpaths && (box.flipH || box.flipV)) subpaths = transformSubpaths(subpaths, [box.flipH ? -1 : 1, 0, 0, box.flipV ? -1 : 1, box.flipH ? width : 0, box.flipV ? height : 0]);
    const drawn = subpaths && vectorFromSubpaths(subpaths, 'EVENODD');
    if (drawn && subpaths) {
      const at = drawn.props as Rect;
      const open = subpaths.every((each) => !each.closed);
      const lines = /[cC]onnector|^arc$|Bracket$|Brace$/.test(preset) || (open && custom !== undefined && (looks.fills ?? []).length === 0);
      return { node: this.put('VECTOR', parentId, { ...drawn.props, ...plainLooks, ...(lines ? { fills: [], boundVariables: strokesOnly(plainLooks.boundVariables) } : {}), ...(open ? arrows : {}), name, ...PptxReader.within(box, { x: at.x, y: at.y, width: at.width, height: at.height }) } as LayerPatch), plain: false };
    }
    if (preset === 'ellipse') return { node: this.put('ELLIPSE', parentId, { ...plainLooks, ...common }), plain: false };
    const cornerRadius = preset === 'roundRect' ? round2(Math.min(width, height) * Math.min(0.5, Math.max(0, adjust('adj', 0.16667)))) : 0;
    return { node: this.put('RECTANGLE', parentId, { ...plainLooks, ...common, cornerRadius } as LayerPatch), plain: true };
  }

  /** Where the text of a shape lies in it: PowerPoint keeps it inside round and pointed shapes. */
  private static textArea(preset: string, width: number, height: number): Rect {
    const by = (x: number, y: number): Rect => ({ x: width * x, y: height * y, width: width * (1 - 2 * x), height: height * (1 - 2 * y) });
    if (['ellipse', 'flowChartConnector', 'cloud', 'octagon', 'donut'].includes(preset)) return by(0.146, 0.146);
    if (['diamond', 'flowChartDecision', 'star4', 'star5', 'star6', 'star8'].includes(preset)) return by(0.25, 0.25);
    if (['hexagon', 'parallelogram', 'flowChartInputOutput', 'trapezoid', 'chevron', 'flowChartPreparation'].includes(preset)) return by(0.15, 0.05);
    if (preset === 'triangle') return { x: width / 4, y: height / 2, width: width / 2, height: height / 2 };
    if (preset === 'rightArrow' || preset === 'leftArrow' || preset === 'leftRightArrow') return by(0.05, 0.25);
    return { x: 0, y: 0, width, height };
  }

  // ------------------------------------------------------------------- text

  private runStyle(from: RunStyle, properties: XmlElement | undefined, place: Pick<Place, 'from' | 'palette'>): RunStyle {
    if (!properties) return from;
    const next = { ...from };
    const size = attribute(properties, 'sz');
    if (size !== undefined) next.size = Math.min(4000, Math.max(1, numberOf(size, 1800) / 100));
    const bold = attribute(properties, 'b');
    if (bold !== undefined) next.bold = on(bold);
    const italic = attribute(properties, 'i');
    if (italic !== undefined) next.italic = on(italic);
    const underline = attribute(properties, 'u');
    if (underline !== undefined) next.underline = underline !== 'none';
    const strike = attribute(properties, 'strike');
    if (strike !== undefined) next.strike = strike !== 'noStrike';
    const caps = attribute(properties, 'cap');
    if (caps !== undefined) next.caps = caps === 'all' || caps === 'small';
    const spacing = attribute(properties, 'spc');
    if (spacing !== undefined) next.spacing = numberOf(spacing) / 100;
    if (num(properties, 'baseline') !== 0) this.miss('Raised and lowered letters (they are on the line)');
    const face = attribute(child(properties, 'latin'), 'typeface') || (from.font === null ? attribute(child(properties, 'ea'), 'typeface') : undefined);
    if (face) {
      const { theme } = place.palette;
      next.font = face.startsWith('+mj') ? theme.major : face.startsWith('+mn') ? theme.minor : face;
    }
    const fill = fillIn(properties);
    if (fill) {
      const kind = localName(fill.name);
      if (kind === 'solidFill') next.color = colorIn(fill, place.palette) ?? next.color;
      else if (kind === 'gradFill') {
        this.miss('Gradients and pictures in text (one colour instead)');
        next.color = colorIn(childrenOf(child(fill, 'gsLst'), 'gs')[0], place.palette) ?? next.color;
      } else if (kind === 'noFill') next.color = { ...(next.color ?? { color: { r: 0, g: 0, b: 0 }, alpha: 1 }), alpha: 0 };
      else this.miss('Gradients and pictures in text (one colour instead)');
    }
    if (child(properties, 'ln') && fillIn(child(properties, 'ln')) && localName((fillIn(child(properties, 'ln')) as XmlElement).name) !== 'noFill') this.miss('Outlines of letters');
    const link = child(properties, 'hlinkClick');
    if (link) {
      const to = this.linkOf(place.from, link);
      if (to) {
        next.link = to;
        next.underline = true;
        const color = place.palette.theme.colors.get(place.palette.map.get('hlink') ?? 'hlink');
        if (color && !fill) next.color = { color, alpha: 1, slot: place.palette.map.get('hlink') ?? 'hlink' };
      }
    }
    return next;
  }

  private static paragraphStyle(from: ParagraphStyle, properties: XmlElement | undefined): ParagraphStyle {
    if (!properties) return from;
    const next = { ...from };
    const align = attribute(properties, 'algn');
    if (align !== undefined) next.align = align;
    const rtl = attribute(properties, 'rtl');
    if (rtl !== undefined) next.rtl = on(rtl);
    for (const each of elements(properties)) {
      const kind = localName(each.name);
      if (kind === 'buNone') next.list = 'NONE';
      else if (kind === 'buChar' || kind === 'buBlip') next.list = 'BULLETED';
      else if (kind === 'buAutoNum') next.list = 'NUMBERED';
      else if (kind === 'lnSpc' || kind === 'spcBef' || kind === 'spcAft') {
        const points = child(each, 'spcPts');
        const value = points ? { points: Math.min(1584, Math.max(0, num(points, 'val') / 100)) } : { share: Math.min(20, Math.max(0, share(attribute(child(each, 'spcPct'), 'val'), 1))) };
        next[kind === 'lnSpc' ? 'line' : kind === 'spcBef' ? 'before' : 'after'] = value;
      }
    }
    return next;
  }

  private linkOf(from: Source, link: XmlElement): string | null {
    const rel = from.rels.get(attribute(link, 'id') ?? '');
    if (!rel) return null;
    if (rel.external) return safeHyperlink(rel.target) ?? null;
    const slide = this.slideIds.get(rel.target);
    return slide ? `#${slide}` : null;
  }

  /** Text as a layer's settings; null when there is none. */
  private text(body: XmlElement, styles: readonly (XmlElement | undefined)[], base: Color | null, place: Pick<Place, 'from' | 'palette'>, fit: { font: number; line: number }): LayerPatch | null {
    const paragraphs = childrenOf(body, 'p');
    if (this.textRead > MAX_ALL_TEXT) {
      this.miss('Boxes of text beyond what is read of one file');
      return null;
    }
    const defaults = new Map<number, { paragraph: ParagraphStyle; run: RunStyle }>();
    const levelStyle = (level: number): { paragraph: ParagraphStyle; run: RunStyle } => {
      let found = defaults.get(level);
      if (!found) {
        found = { paragraph: { ...PLAIN_PARAGRAPH, level }, run: { ...PLAIN_RUN, font: place.palette.theme.minor } };
        styles.forEach((list, i) => {
          for (const tag of ['defPPr', `lvl${level + 1}pPr`]) {
            const properties = child(list, tag);
            found = { paragraph: PptxReader.paragraphStyle((found as { paragraph: ParagraphStyle }).paragraph, properties), run: this.runStyle((found as { run: RunStyle }).run, child(properties, 'defRPr'), place) };
          }
          // The colour a shape's style gives its text goes over the deck's own, under what the shape itself says.
          if (i === 1 && base) found = { paragraph: (found as { paragraph: ParagraphStyle }).paragraph, run: { ...(found as { run: RunStyle }).run, color: base } };
        });
        defaults.set(level, found);
      }
      return found;
    };

    const runs: { text: string; style: RunStyle; paragraph: ParagraphStyle; gap: number }[] = [];
    const styled: ParagraphStyle[] = [];
    let length = 0;
    paragraphs.forEach((paragraph, index) => {
      if (length > MAX_TEXT || this.textRead > MAX_ALL_TEXT) return;
      this.textRead += 10;
      const properties = child(paragraph, 'pPr');
      const level = Math.min(8, Math.max(0, Math.round(num(properties, 'lvl'))));
      const from = levelStyle(level);
      const style = PptxReader.paragraphStyle(from.paragraph, properties);
      styled.push(style);
      const start = runs.length;
      let last = from.run;
      const add = (text: string, run: RunStyle): void => {
        const clean = text.replace(/\r\n?|\n/g, '\u2028').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
        if (!clean) return;
        length += clean.length;
        // A run costs more than its letters.
        this.textRead += clean.length + 20;
        runs.push({ text: run.caps ? clean.toUpperCase() : clean, style: run, paragraph: style, gap: 0 });
        last = run;
      };
      for (const piece of elements(paragraph)) {
        const kind = localName(piece.name);
        if (kind === 'r' || kind === 'fld') add(textOf(child(piece, 't') ?? { name: '', attributes: {}, children: [] }), this.runStyle(from.run, child(piece, 'rPr'), place));
        else if (kind === 'br') add('\n', this.runStyle(from.run, child(piece, 'rPr'), place));
        else if (kind === 'AlternateContent' || kind === 'm') this.miss('Formulas');
      }
      if (runs.length === start) last = this.runStyle(from.run, child(paragraph, 'endParaRPr'), place);
      // The end of a line is no part of the link the line ends with.
      if (index < paragraphs.length - 1) runs.push({ text: '\n', style: { ...last, link: undefined }, paragraph: style, gap: 0 });
    });
    if (length > MAX_TEXT) this.miss('Text beyond 200,000 characters in one box');
    // Empty paragraphs at the end leave nothing but space.
    if (!runs.some((run) => run.text.trim() !== '')) return null;
    if (runs[runs.length - 1]?.text === '\n') runs.pop();

    const px = (points: number): number => round2(points * EMU_PER_POINT * this.scale);
    const sizeOf = (run: RunStyle): number => Math.max(1, px(run.size * fit.font));
    // The style of most of the text is the layer's; the rest differ from it.
    const weight = new Map<string, { style: RunStyle; paragraph: ParagraphStyle; count: number }>();
    for (const run of runs) {
      const key = JSON.stringify([run.style, run.paragraph.list, run.paragraph.level]);
      const held = weight.get(key);
      if (held) held.count += run.text.length;
      else weight.set(key, { style: run.style, paragraph: run.paragraph, count: run.text.length });
    }
    const most = [...weight.values()].reduce((a, b) => (b.count > a.count ? b : a));
    const valuesOf = (run: RunStyle, paragraph: ParagraphStyle): Required<Pick<TextRangeStyle, 'fontFamily' | 'fontSize' | 'fontWeight' | 'italic' | 'letterSpacing' | 'textDecoration' | 'listType' | 'indentLevel'>> & { lineHeight: number } => ({
      fontFamily: (run.font ?? 'Arial').slice(0, 200),
      fontSize: sizeOf(run),
      fontWeight: run.bold ? 700 : 400,
      italic: run.italic,
      letterSpacing: px(run.spacing),
      textDecoration: run.strike ? 'STRIKETHROUGH' : run.underline ? 'UNDERLINE' : 'NONE',
      listType: paragraph.list,
      indentLevel: paragraph.list === 'NONE' ? 0 : Math.min(4, paragraph.level),
      lineHeight: 0,
    });
    // One number for a line: the largest type of its paragraph, times what the paragraph says.
    const largest = new Map<ParagraphStyle, number>();
    for (const run of runs) largest.set(run.paragraph, Math.max(largest.get(run.paragraph) ?? 0, sizeOf(run.style)));
    const lineOf = (paragraph: ParagraphStyle): number => round2(Math.max(1, 'points' in paragraph.line ? px(paragraph.line.points) : (largest.get(paragraph) ?? 0) * 1.2 * Math.max(0.1, paragraph.line.share - fit.line)));
    const spaceOf = (value: ParagraphStyle['before'], paragraph: ParagraphStyle): number => ('points' in value ? px(value.points * fit.font) : (largest.get(paragraph) ?? 0) * 1.2 * value.share);
    const gapAfter = new Map<ParagraphStyle, number>();
    styled.forEach((paragraph, i) => {
      const next = styled[i + 1];
      gapAfter.set(paragraph, next ? round2(spaceOf(paragraph.after, paragraph) + spaceOf(next.before, next)) : 0);
    });

    const base0 = valuesOf(most.style, most.paragraph);
    const baseColor = most.style.color ?? { color: place.palette.theme.colors.get(place.palette.map.get('tx1') ?? 'dk1') ?? { r: 0, g: 0, b: 0 }, alpha: 1, slot: place.palette.map.get('tx1') ?? 'dk1' };
    const baseLine = lineOf(most.paragraph);
    const baseGap = gapAfter.get(most.paragraph) ?? 0;
    const ranges: TextStyleRange[] = [];
    let at = 0;
    for (const run of runs) {
      const values = valuesOf(run.style, run.paragraph);
      const range: TextStyleRange = { start: at, end: at + run.text.length };
      for (const key of ['fontFamily', 'fontSize', 'fontWeight', 'italic', 'letterSpacing', 'textDecoration', 'listType', 'indentLevel'] as const) {
        const otherwise = key === 'indentLevel' ? 0 : base0[key];
        if (values[key] !== otherwise) Object.assign(range, { [key]: values[key] });
      }
      const line = lineOf(run.paragraph);
      if (line !== baseLine) range.lineHeight = line;
      const gap = gapAfter.get(run.paragraph) ?? 0;
      if (gap !== baseGap) range.paragraphSpacing = gap;
      const color = run.style.color ?? baseColor;
      if (color.slot !== baseColor.slot || color.color.r !== baseColor.color.r || color.color.g !== baseColor.color.g || color.color.b !== baseColor.color.b) {
        range.color = { ...color.color };
        const variable = this.variableOf(place.palette.theme, color.slot);
        if (variable) range.boundVariables = { color: variable };
      }
      if (run.style.link) range.hyperlink = run.style.link;
      ranges.push(range);
      at = range.end;
    }
    const characters = runs.map((run) => run.text).join('');
    const aligns = new Set(styled.filter((paragraph) => runs.some((run) => run.paragraph === paragraph && run.text !== '\n')).map((paragraph) => paragraph.align));
    if (aligns.size > 1) this.miss('Boxes whose paragraphs are aligned differently (all as most of the text)');
    const fill = this.variableOf(place.palette.theme, baseColor.slot);
    return {
      characters,
      fontFamily: base0.fontFamily,
      fontSize: base0.fontSize,
      fontWeight: base0.fontWeight,
      italic: base0.italic,
      letterSpacing: base0.letterSpacing,
      textDecoration: base0.textDecoration,
      listType: base0.listType,
      lineHeight: baseLine,
      paragraphSpacing: baseGap,
      styleRanges: normalizeRanges(ranges, characters.length),
      textAlign: ({ ctr: 'CENTER', r: 'RIGHT', just: 'JUSTIFIED', dist: 'JUSTIFIED', justLow: 'JUSTIFIED', thaiDist: 'JUSTIFIED' } as Record<string, TextAlign>)[most.paragraph.align] ?? 'LEFT',
      ...(styled.some((paragraph) => paragraph.rtl) ? { direction: styled.every((paragraph) => paragraph.rtl) ? ('RTL' as const) : ('AUTO' as const) } : {}),
      fills: [solidPaint(baseColor.color, baseColor.alpha)],
      ...(fill ? { boundVariables: { 'fills.0': fill } } : {}),
    } as LayerPatch;
  }

  /** The text of a shape as a layer of its own, laid out in the shape's box. */
  private textLayer(body: XmlElement, bodies: readonly (XmlElement | undefined)[], styles: readonly (XmlElement | undefined)[], base: Color | null, place: Place, box: Box, area: Rect, name: string, parentId: NodeId, margins?: XmlElement): TextNode | null {
    const settings = bodies.map((each) => child(each, 'bodyPr'));
    // A table's cells keep their margins under names of their own.
    const margin: Record<string, string> = { lIns: 'marL', rIns: 'marR', tIns: 'marT', bIns: 'marB' };
    const said = (key: string): string | undefined => (margin[key] ? attribute(margins, margin[key]) : undefined) ?? settings.map((each) => attribute(each, key)).find((value) => value !== undefined);
    const auto = settings.flatMap((each) => (each ? elements(each).filter((one) => /Autofit$/i.test(localName(one.name))) : []))[0];
    const shrunk = auto && localName(auto.name) === 'normAutofit' ? auto : undefined;
    const props = this.text(body, styles, base, place, { font: Math.min(1, Math.max(0.05, share(attribute(shrunk, 'fontScale'), 1))), line: Math.min(0.9, Math.max(0, share(attribute(shrunk, 'lnSpcReduction'), 0))) });
    if (!props) return null;
    const inset = (key: string, otherwise: number): number => numberOf(said(key), otherwise) * this.scale;
    let inner: Rect = { x: area.x + inset('lIns', 91_440), y: area.y + inset('tIns', 45_720), width: area.width, height: area.height };
    inner = { ...inner, width: Math.max(1, area.width - (inner.x - area.x) - inset('rIns', 91_440)), height: Math.max(1, area.height - (inner.y - area.y) - inset('bIns', 45_720)) };
    const anchor = attribute(margins, 'anchor') ?? said('anchor');
    const verticalAlign: VerticalAlign = anchor === 'ctr' ? 'MIDDLE' : anchor === 'b' ? 'BOTTOM' : 'TOP';
    if (numberOf(said('numCol'), 1) > 1) this.miss('Text in columns (it is in one)');
    if (path(settings[0], 'prstTxWarp') && attribute(path(settings[0], 'prstTxWarp'), 'prst') !== 'textNoShape') this.miss('Bent text (it is straight)');
    const vertical = attribute(margins, 'vert') ?? said('vert') ?? 'horz';
    let turn = num(settings[0], 'rot') / DEGREE;
    if (vertical !== 'horz') {
      // Lines that run up or down: the box is laid on its side.
      turn += vertical === 'vert270' ? -90 : 90;
      if (vertical !== 'vert' && vertical !== 'vert270') this.miss('Text set letter below letter (it is turned instead)');
      inner = { x: inner.x + (inner.width - inner.height) / 2, y: inner.y + (inner.height - inner.width) / 2, width: inner.height, height: inner.width };
    }
    let resize: TextNode['textAutoResize'] = auto && localName(auto.name) === 'spAutoFit' && verticalAlign === 'TOP' ? 'HEIGHT' : 'NONE';
    if (said('wrap') === 'none') {
      // Text that does not wrap keeps to its own width, whatever font is there.
      resize = 'WIDTH_AND_HEIGHT';
      const draft = createLayer('TEXT', parentId, 'a0', { ...props, ...inner, textAutoResize: resize }) as TextNode;
      const size = layoutText(draft, this.env.measurer);
      const width = Math.max(1, Math.ceil(size.width));
      const height = Math.max(1, Math.ceil(size.height));
      const align = draft.textAlign;
      // PowerPoint lets such a line grow out of the middle of its box, or away from the side it is aligned to.
      const x = align === 'CENTER' || on(said('anchorCtr')) ? inner.x + (inner.width - width) / 2 : align === 'RIGHT' ? inner.x + inner.width - width : inner.x;
      const y = verticalAlign === 'MIDDLE' ? inner.y + (inner.height - height) / 2 : verticalAlign === 'BOTTOM' ? inner.y + inner.height - height : inner.y;
      inner = { x, y, width, height };
    }
    const at = PptxReader.within({ ...box, rotation: box.rotation }, inner);
    return this.put('TEXT', parentId, { ...props, name, ...at, rotation: turnOf(at.rotation + turn), verticalAlign, textAutoResize: resize } as LayerPatch) as TextNode;
  }

  // ------------------------------------------------------------ placeholders

  /** The shapes of the layout and the master that a slide's placeholder fills, nearest first. */
  private inherited(place: Place, holder: XmlElement | undefined): XmlElement[] {
    if (!holder) return [];
    const type = attribute(holder, 'type') ?? 'obj';
    const index = attribute(holder, 'idx');
    const holders = (source: Source | null): { shape: XmlElement; ph: XmlElement }[] => {
      if (!source) return [];
      let found = this.places.get(source);
      if (!found) {
        found = shapesIn(path(source.root, 'cSld', 'spTree') ?? { name: '', attributes: {}, children: [] }).flatMap((shape) => {
          const ph = path(elements(shape).find((each) => /^nv\w*Pr$/.test(localName(each.name))), 'nvPr', 'ph');
          return ph ? [{ shape, ph }] : [];
        }).slice(0, MAX_PLACES);
        this.places.set(source, found);
      }
      return found;
    };
    const typeOf = (ph: XmlElement): string => attribute(ph, 'type') ?? 'obj';
    const out: XmlElement[] = [];
    let seek = type;
    if (place.from !== place.parts.layout && place.from !== place.parts.master) {
      const all = holders(place.parts.layout);
      const found = (index !== undefined ? all.find(({ ph }) => attribute(ph, 'idx') === index) : undefined) ?? all.find(({ ph }) => typeOf(ph) === type) ?? all.find(({ ph }) => kindOfPlace(typeOf(ph)) === kindOfPlace(type) && kindOfPlace(type) !== 'body');
      if (found) {
        out.push(found.shape);
        if (type === 'obj') seek = typeOf(found.ph);
      }
    }
    if (place.from !== place.parts.master) {
      const found = holders(place.parts.master).find(({ ph }) => kindOfPlace(typeOf(ph)) === kindOfPlace(seek));
      if (found) out.push(found.shape);
    }
    return out;
  }

  // ------------------------------------------------------------------ shapes

  private boxOf(place: Place, frames: readonly (XmlElement | undefined)[]): Box | null {
    const frame = frames.find((each) => each && child(each, 'ext'));
    if (!frame) return null;
    const at = child(frame, 'off');
    const size = child(frame, 'ext');
    return place.box(num(at, 'x'), num(at, 'y'), Math.max(0, num(size, 'cx')), Math.max(0, num(size, 'cy')), num(frame, 'rot') / DEGREE, on(attribute(frame, 'flipH')), on(attribute(frame, 'flipV')));
  }

  /** What a click on a shape does. */
  private click(place: Place, info: XmlElement | undefined): LayerPatch {
    const link = child(info, 'hlinkClick');
    if (!link) return {};
    const to = this.linkOf(place.from, link);
    const jump = /hlinkshowjump\?jump=(\w+)/.exec(attribute(link, 'action') ?? '')?.[1];
    const action = to?.startsWith('#') ? newAction('NAVIGATE', { destinationId: to.slice(1) }) : to ? newAction('OPEN_LINK', { expression: to }) : jump === 'lastslideviewed' ? newAction('BACK') : null;
    if (!action) {
      if (!attribute(link, 'action')?.startsWith('ppaction://media')) this.miss('Clicks that do something else than open a page or a slide');
      return {};
    }
    return { reactions: [{ id: createId(), trigger: newTrigger('ON_CLICK'), actions: [action] }] };
  }

  private async shapes(tree: XmlElement, place: Place): Promise<void> {
    for (const shape of shapesIn(tree)) {
      if (this.layers >= MAX_LAYERS) {
        this.miss(`Shapes beyond the first ${MAX_LAYERS.toLocaleString('en')}`);
        continue;
      }
      const kind = localName(shape.name);
      let id: NodeId | null = null;
      if (kind === 'sp' || kind === 'cxnSp') id = await this.shape(shape, place);
      else if (kind === 'pic') id = await this.picture(shape, place);
      else if (kind === 'grpSp') id = await this.group(shape, place);
      else if (kind === 'graphicFrame') id = await this.graphic(shape, place);
      else if (kind === 'contentPart') this.miss('Handwriting');
      const info = child(elements(shape).find((each) => /^nv\w*Pr$/.test(localName(each.name))), 'cNvPr');
      const number = attribute(info, 'id');
      if (id && number !== undefined && place.shapes) place.shapes.set(number, id);
      if (id && on(attribute(info, 'hidden'))) this.nodes[id] = { ...(this.nodes[id] as LayerNode), visible: false };
    }
  }

  private async shape(shape: XmlElement, place: Place): Promise<NodeId | null> {
    const inLayout = place.shapes === null;
    const facts = elements(shape).find((each) => /^nv\w*Pr$/.test(localName(each.name)));
    const holder = path(facts, 'nvPr', 'ph');
    // A layout's own placeholders are only places.
    if (holder && inLayout) return null;
    const above = this.inherited(place, holder);
    const chain = [shape, ...above];
    const properties = chain.map((each) => child(each, 'spPr'));
    const box = this.boxOf(place, properties.map((each) => child(each, 'xfrm')));
    const info = child(facts, 'cNvPr');
    const type = holder ? (attribute(holder, 'type') ?? 'obj') : null;
    const name = (attribute(info, 'name') || 'Shape').slice(0, 200);
    if (!box) return null;
    const style = child(shape, 'style');
    const looks = await this.looks(properties, style, place, box);
    const body = child(shape, 'txBody');
    const bodies = chain.map((each) => child(each, 'txBody'));
    const own = { ...this.click(place, info) };
    const seen = (looks.fills ?? []).length > 0 || (looks.strokes ?? []).length > 0;

    let text: { put(into: NodeId, box: Box, name: string): TextNode | null } | null = null;
    if (body) {
      const master = child(place.parts.master?.root, 'txStyles');
      const kind = type === null ? 'other' : kindOfPlace(type);
      const role = child(master, kind === 'title' ? 'titleStyle' : kind === 'body' ? 'bodyStyle' : 'otherStyle');
      const styles = [this.defaults, role, ...bodies.slice(1).reverse().map((each) => child(each, 'lstStyle')), child(body, 'lstStyle')];
      const preset = attribute(properties.map((each) => child(each, 'prstGeom')).find((each) => each !== undefined), 'prst') ?? 'rect';
      const color = colorIn(child(style, 'fontRef'), place.palette);
      text = { put: (into, at, label) => this.textLayer(body, bodies, styles, color, place, at, PptxReader.textArea(preset, box.width, box.height), label, into) };
    }
    const mark = (node: TextNode): void => {
      const extra: LayerPatch = {};
      if (type === 'title' || type === 'ctrTitle') extra.slidePart = 'Title';
      if (type === 'sldNum' && node.parentId === place.slideId) Object.assign(extra, { slideField: 'NUMBER', name: 'Slide number' });
      if (type === 'ftr' && node.parentId === place.slideId) Object.assign(extra, { slideField: 'FOOTER', name: 'Footer' });
      this.nodes[node.id] = { ...node, ...extra } as LayerNode;
    };
    if (!seen) {
      const node = text?.put(place.parentId, box, name) ?? null;
      if (!node) return null;
      mark(node);
      this.nodes[node.id] = { ...(this.nodes[node.id] as LayerNode), ...own, effects: looks.effects ?? [] } as LayerNode;
      return node.id;
    }
    const { node, plain } = this.outline(properties, box, looks, name, place.parentId);
    if (!text) {
      this.nodes[node.id] = { ...node, ...own } as LayerNode;
      return node.id;
    }
    const upright: Box = { x: 0, y: 0, width: box.width, height: box.height, rotation: 0, flipH: false, flipV: false };
    if (plain) {
      // A box with text in it is a frame.
      this.layers--;
      const frame = { ...createLayer('FRAME', place.parentId, 'a0', { ...looksOfFrame(node), clipsContent: false }), id: node.id } as FrameNode;
      this.nodes[node.id] = { ...frame, ...own } as LayerNode;
      this.layers++;
      const inside = text.put(node.id, upright, 'Text');
      if (inside) mark(inside);
      else this.nodes[node.id] = { ...node, ...own } as LayerNode;
      return node.id;
    }
    // Any other shape and its text are a group.
    const groupId = createId();
    this.drop(node.id);
    this.put('GROUP', place.parentId, { ...own, name, fills: [], x: box.x, y: box.y, width: box.width, height: box.height, rotation: turnOf(box.rotation) }, groupId);
    this.outline(properties, { ...upright, flipH: box.flipH, flipV: box.flipV }, looks, name, groupId);
    this.layers--;
    const inside = text.put(groupId, upright, 'Text');
    if (!inside) {
      this.drop(this.orders.get(groupId)?.[0] as NodeId);
      this.drop(groupId);
      this.layers -= 2;
      return this.outlineAlone(properties, box, looks, name, place.parentId, own);
    }
    mark(inside);
    this.fitGroup(groupId);
    return groupId;
  }

  private outlineAlone(properties: readonly (XmlElement | undefined)[], box: Box, looks: LayerPatch, name: string, parentId: NodeId, own: LayerPatch): NodeId {
    const { node } = this.outline(properties, box, looks, name, parentId);
    this.nodes[node.id] = { ...node, ...own } as LayerNode;
    return node.id;
  }

  private async picture(shape: XmlElement, place: Place): Promise<NodeId | null> {
    const facts = child(shape, 'nvPicPr');
    const holder = path(facts, 'nvPr', 'ph');
    const properties = [shape, ...this.inherited(place, holder)].map((each) => child(each, 'spPr'));
    const box = this.boxOf(place, properties.map((each) => child(each, 'xfrm')));
    if (!box) return null;
    const info = child(facts, 'cNvPr');
    const media = child(facts, 'nvPr');
    if (child(media, 'videoFile')) this.miss('Videos (their first picture is kept)');
    if (child(media, 'audioFile') || child(media, 'wavAudioFile')) this.miss('Sounds');
    const looks = await this.looks(properties, child(shape, 'style'), place, box);
    const fill = child(shape, 'blipFill');
    const paint = fill ? await this.imageFill(place.from, fill, box.width, box.height) : null;
    if (paint) {
      if (box.flipH) paint.flipX = true;
      if (box.flipV) paint.flipY = true;
      looks.fills = [...(looks.fills ?? []), paint];
    } else {
      // Its place is kept, so that it can be put back.
      looks.fills = [solidPaint({ r: 0.85, g: 0.85, b: 0.87 })];
      delete looks.boundVariables;
    }
    return this.outlineAlone(properties, box, looks, (attribute(info, 'name') || 'Picture').slice(0, 200), place.parentId, this.click(place, info));
  }

  private async group(shape: XmlElement, place: Place): Promise<NodeId | null> {
    if (place.depth >= MAX_DEPTH) {
      this.miss(`Groups inside more than ${MAX_DEPTH} others`);
      return null;
    }
    const properties = child(shape, 'grpSpPr');
    const frame = child(properties, 'xfrm');
    const inner = child(frame, 'chExt');
    const start = child(frame, 'chOff');
    const size = child(frame, 'ext');
    const info = path(shape, 'nvGrpSpPr', 'cNvPr');
    const box = this.boxOf(place, [frame]) ?? place.box(0, 0, 1, 1, 0, false, false);
    const childWidth = num(inner, 'cx') || num(size, 'cx') || 1;
    const childHeight = num(inner, 'cy') || num(size, 'cy') || 1;
    // Without a frame of its own a group's contents are where they say, in the parent's units.
    const sx = frame ? box.width / childWidth : this.scale;
    const sy = frame ? box.height / childHeight : this.scale;
    const left = num(start, 'x');
    const top = num(start, 'y');
    const at = frame ? box : { ...box, x: 0, y: 0 };
    const group = this.put('GROUP', place.parentId, { ...this.click(place, info), name: (attribute(info, 'name') || 'Group').slice(0, 200), fills: [], x: at.x, y: at.y, width: Math.max(0.01, at.width), height: Math.max(0.01, at.height), rotation: turnOf(at.rotation) });
    const own = fillIn(properties);
    await this.shapes(shape, {
      ...place,
      parentId: group.id,
      depth: place.depth + 1,
      groupFill: own && localName(own.name) !== 'grpFill' ? own : place.groupFill,
      box: (x, y, width, height, rotation, flipH, flipV) => {
        // A shape on its side is stretched the other way round.
        const quarter = Math.abs((((rotation % 180) + 180) % 180) - 90) < 45;
        const w = width * (quarter ? sy : sx);
        const h = height * (quarter ? sx : sy);
        let cx = (x + width / 2 - left) * sx;
        let cy = (y + height / 2 - top) * sy;
        let turn = rotation;
        let [mirrorH, mirrorV] = [flipH, flipV];
        if (at.flipH) {
          cx = at.width - cx;
          turn = -turn;
          mirrorH = !mirrorH;
        }
        if (at.flipV) {
          cy = at.height - cy;
          turn = -turn;
          mirrorV = !mirrorV;
        }
        return { x: cx - w / 2, y: cy - h / 2, width: w, height: h, rotation: turn, flipH: mirrorH, flipV: mirrorV };
      },
    });
    if (!this.orders.get(group.id)?.length) {
      this.drop(group.id);
      this.layers--;
      return null;
    }
    this.fitGroup(group.id);
    const effects = child(properties, 'effectLst');
    if (effects) this.nodes[group.id] = { ...(this.nodes[group.id] as LayerNode), effects: this.effects(effects, place.palette, box) } as LayerNode;
    return group.id;
  }

  /** A group is as large as what is in it, here: its box is put around that without anything moving. */
  private fitGroup(id: NodeId): void {
    const group = this.nodes[id] as LayerNode;
    let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
    const kids = (this.orders.get(id) ?? []).map((kid) => this.nodes[kid] as LayerNode);
    for (const kid of kids) {
      const turn = (kid.rotation * Math.PI) / 180;
      const w = (Math.abs(kid.width * Math.cos(turn)) + Math.abs(kid.height * Math.sin(turn))) / 2;
      const h = (Math.abs(kid.width * Math.sin(turn)) + Math.abs(kid.height * Math.cos(turn))) / 2;
      const cx = kid.x + kid.width / 2;
      const cy = kid.y + kid.height / 2;
      [x1, y1, x2, y2] = [Math.min(x1, cx - w), Math.min(y1, cy - h), Math.max(x2, cx + w), Math.max(y2, cy + h)];
    }
    if (!Number.isFinite(x1 + y1 + x2 + y2)) return;
    const box: Box = { x: group.x, y: group.y, width: group.width, height: group.height, rotation: group.rotation, flipH: false, flipV: false };
    this.nodes[id] = { ...group, ...PptxReader.within(box, { x: x1, y: y1, width: Math.max(0.01, x2 - x1), height: Math.max(0.01, y2 - y1) }) } as LayerNode;
    for (const kid of kids) this.nodes[kid.id] = { ...kid, x: kid.x - x1, y: kid.y - y1 } as LayerNode;
  }

  /** Tables, charts, diagrams and things from other programs. */
  private async graphic(shape: XmlElement, place: Place): Promise<NodeId | null> {
    const info = path(shape, 'nvGraphicFramePr', 'cNvPr');
    const name = (attribute(info, 'name') || 'Object').slice(0, 200);
    const box = this.boxOf(place, [child(shape, 'xfrm'), ...this.inherited(place, path(shape, 'nvGraphicFramePr', 'nvPr', 'ph')).map((each) => path(each, 'spPr', 'xfrm'))]);
    const data = path(shape, 'graphic', 'graphicData');
    if (!box || !data) return null;
    const table = child(data, 'tbl');
    if (table) return this.table(table, place, box, name);
    const ids = child(data, 'relIds');
    if (ids && !place.diagram) {
      const drawing = this.drawingOf(place.from, place.from.rels.get(attribute(ids, 'dm') ?? '')?.target);
      const tree = child(drawing?.root, 'spTree');
      if (drawing && tree) {
        // PowerPoint keeps the shapes it drew the diagram with: those are brought over.
        const group = this.put('GROUP', place.parentId, { name, fills: [], x: box.x, y: box.y, width: Math.max(0.01, box.width), height: Math.max(0.01, box.height), rotation: turnOf(box.rotation) });
        await this.shapes(tree, { ...place, from: drawing, parentId: group.id, depth: place.depth + 1, diagram: true, shapes: new Map(), box: (x, y, width, height, rotation, flipH, flipV) => ({ x: x * this.scale, y: y * this.scale, width: width * this.scale, height: height * this.scale, rotation, flipH, flipV }) });
        if (this.orders.get(group.id)?.length) {
          this.fitGroup(group.id);
          this.miss('SmartArt (its shapes are kept, but no longer arrange themselves)');
          return group.id;
        }
        this.drop(group.id);
        this.layers--;
      }
    }
    const picture = shapesIn(data).flatMap((each) => (localName(each.name) === 'oleObj' ? childrenOf(each, 'pic') : []))[0];
    if (picture) {
      this.miss('Objects of other programs (their picture is kept)');
      return this.picture(picture, place);
    }
    const uri = attribute(data, 'uri') ?? '';
    const kind = /chart/i.test(uri) ? 'Charts' : /diagram/i.test(uri) ? 'SmartArt' : 'Objects of other programs';
    this.miss(`${kind} (an empty box is in the place of each)`);
    return this.put('RECTANGLE', place.parentId, { name, ...PptxReader.within(box, { x: 0, y: 0, width: Math.max(1, box.width), height: Math.max(1, box.height) }), fills: [solidPaint({ r: 0.5, g: 0.5, b: 0.55 }, 0.15)] }).id;
  }

  private drawingOf(from: Source, data: string | undefined): Source | null {
    const root = data ? this.xml(data) : null;
    if (!root) return null;
    const extension = childrenOf(child(root, 'extLst'), 'ext').map((each) => child(each, 'dataModelExt')).find((each) => each !== undefined);
    const rel = from.rels.get(attribute(extension, 'relId') ?? '');
    return rel && !rel.external ? this.source(rel.target) : null;
  }

  private async table(table: XmlElement, place: Place, box: Box, name: string): Promise<NodeId> {
    const widths = childrenOf(child(table, 'tblGrid'), 'gridCol').slice(0, 200).map((column) => Math.max(0, num(column, 'w')) * this.scale);
    const rows = childrenOf(table, 'tr').slice(0, MAX_CELLS);
    const heights = rows.map((row) => Math.max(0, num(row, 'h')) * this.scale);
    const sum = (list: readonly number[], from: number, count: number): number => list.slice(from, from + count).reduce((a, b) => a + b, 0);
    const width = Math.max(1, sum(widths, 0, widths.length));
    const height = Math.max(1, sum(heights, 0, heights.length));
    const frame = this.put('FRAME', place.parentId, { name, ...PptxReader.within(box, { x: 0, y: 0, width, height }), fills: [], clipsContent: false });
    const settings = child(table, 'tblPr');
    // Tables name a style from PowerPoint's own list, which is not in the file: the usual one is known here.
    const usual = textOf(child(settings, 'tableStyleId') ?? { name: '', attributes: {}, children: [] }).trim().toUpperCase() === '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}';
    const slot = (key: string): { color: RGB; slot: string } => ({ color: place.palette.theme.colors.get(key) as RGB, slot: key });
    let left = MAX_CELLS;
    for (const [r, row] of rows.entries()) {
      const cells = childrenOf(row, 'tc');
      for (const [c, cell] of cells.entries()) {
        if (on(attribute(cell, 'hMerge')) || on(attribute(cell, 'vMerge')) || c >= widths.length) continue;
        if (left-- <= 0 || this.layers >= MAX_LAYERS) {
          this.miss(`Cells of tables beyond the first ${MAX_CELLS.toLocaleString('en')}`);
          return frame.id;
        }
        const at: Box = { x: sum(widths, 0, c), y: sum(heights, 0, r), width: Math.max(1, sum(widths, c, Math.max(1, num(cell, 'gridSpan', 1)))), height: Math.max(1, sum(heights, r, Math.max(1, num(cell, 'rowSpan', 1)))), rotation: 0, flipH: false, flipV: false };
        const properties = child(cell, 'tcPr');
        const patch: LayerPatch = { fills: [], strokes: [] };
        const bound: Record<string, string> = {};
        const own = fillIn(properties);
        let ink: Color | null = null;
        if (own) {
          const found = await this.paint(own, place.from, place.palette, at.width, at.height);
          if (found) {
            patch.fills = [found.paint];
            if (found.variable) bound['fills.0'] = found.variable;
          }
        } else if (usual) {
          const heading = r === 0 && on(attribute(settings, 'firstRow'));
          const accent = slot('accent1').color;
          const banded = on(attribute(settings, 'bandRow')) && (r - (on(attribute(settings, 'firstRow')) ? 1 : 0)) % 2 === 0;
          // Tints are mixed with white in light, not in the numbers of the colour.
          const mix = (value: number, by: number): number => fromLinear(toLinear(value) * by + 1 - by);
          const light = (by: number): RGB => ({ r: mix(accent.r, by), g: mix(accent.g, by), b: mix(accent.b, by) });
          patch.fills = [solidPaint(heading ? accent : light(banded ? 0.4 : 0.2))];
          const variable = heading ? this.variableOf(place.palette.theme, 'accent1') : null;
          if (variable) bound['fills.0'] = variable;
          if (heading) ink = { ...slot('lt1'), alpha: 1 };
          patch.strokes = [solidPaint(WHITE)];
          patch.strokeWeight = round2(EMU_PER_POINT * this.scale);
          patch.strokeAlign = 'CENTER';
        }
        const sides = { top: 0, right: 0, bottom: 0, left: 0 };
        for (const [side, tag] of [['top', 'lnT'], ['right', 'lnR'], ['bottom', 'lnB'], ['left', 'lnL']] as const) {
          const line = child(properties, tag);
          const fill = fillIn(line);
          const found = fill ? await this.paint(fill, place.from, place.palette, at.width, at.height) : null;
          if (!found) continue;
          sides[side] = round2(Math.max(0.05, num(line, 'w', 12_700) * this.scale));
          patch.strokes = [found.paint];
          patch.strokeAlign = 'CENTER';
        }
        const weights = Object.values(sides);
        if (weights.some((weight) => weight > 0)) {
          patch.strokeWeight = Math.max(...weights);
          patch.strokeSides = weights.every((weight) => weight === weights[0]) ? null : sides;
        }
        if (Object.keys(bound).length > 0) patch.boundVariables = bound;
        const node = this.put('FRAME', frame.id, { ...patch, name: `Row ${r + 1}, column ${c + 1}`, x: at.x, y: at.y, width: at.width, height: at.height, clipsContent: false });
        const body = child(cell, 'txBody');
        const style = child(child(place.parts.master?.root, 'txStyles'), 'otherStyle');
        if (body) this.textLayer(body, [body], [this.defaults, style, child(body, 'lstStyle')], ink, place, { ...at, x: 0, y: 0 }, { x: 0, y: 0, width: at.width, height: at.height }, 'Text', node.id, properties);
      }
    }
    return frame.id;
  }

  // ------------------------------------------------------------------ slides

  private async background(slide: Source, parts: LayoutParts, palette: Palette, width: number, height: number): Promise<LayerPatch> {
    for (const source of [slide, parts.layout, parts.master]) {
      const background = path(source?.root, 'cSld', 'bg');
      if (!source || !background) continue;
      const own = fillIn(child(background, 'bgPr'));
      const ref = child(background, 'bgRef');
      const index = num(ref, 'idx');
      const fill = own ?? (index >= 1001 ? palette.theme.backgrounds[index - 1001] : index > 0 ? palette.theme.fills[index - 1] : undefined);
      if (!fill) continue;
      const found = await this.paint(fill, source, ref ? { ...palette, own: colorIn(ref, palette) } : palette, width, height);
      if (found) return { fills: [found.paint], ...(found.variable ? { boundVariables: { 'fills.0': found.variable } } : {}) };
    }
    return { fills: [solidPaint(WHITE)] };
  }

  private transition(root: XmlElement): Transition | null {
    let element = child(root, 'transition');
    for (const each of childrenOf(root, 'AlternateContent')) element ??= child(child(each, 'Fallback'), 'transition') ?? child(child(each, 'Choice'), 'transition');
    const kind = element && elements(element).find((each) => !['sndAc', 'extLst'].includes(localName(each.name)));
    if (!element || !kind) return null;
    if (child(element, 'sndAc')) this.miss('Sounds');
    if (attribute(element, 'advTm') !== undefined) this.miss('Slides that go on by themselves after a time');
    const name = localName(kind.name);
    const duration = attribute(element, 'dur') ? Math.min(10_000, Math.max(0, num(element, 'dur'))) : ({ fast: 350, med: 600 } as Record<string, number>)[attribute(element, 'spd') ?? 'fast'] ?? 1000;
    const direction = ({ l: 'LEFT', r: 'RIGHT', u: 'TOP', d: 'BOTTOM' } as Record<string, Transition['direction']>)[(attribute(kind, 'dir') ?? 'l').slice(0, 1)] ?? 'LEFT';
    const type = ({ push: 'PUSH', cover: 'MOVE_IN', pull: 'MOVE_OUT', cut: 'INSTANT', fade: 'DISSOLVE' } as Record<string, Transition['type']>)[name];
    if (!type) this.miss('Slide transitions of other kinds (they fade)');
    return type === 'INSTANT' ? null : { ...DEFAULT_TRANSITION, bezier: [...DEFAULT_TRANSITION.bezier], type: type ?? 'DISSOLVE', direction, duration };
  }

  /** Which shapes appear at which click. */
  private steps(root: XmlElement, shapes: ReadonlyMap<string, NodeId>): void {
    const timing = child(root, 'timing');
    if (!timing) return;
    let main: XmlElement | null = null;
    let left = 200_000;
    // Walked without recursion: how deep it nests is up to the file.
    const walk = (from: XmlElement, visit: (element: XmlElement) => boolean): void => {
      const stack = [from];
      while (stack.length > 0 && left-- > 0) {
        const element = stack.pop() as XmlElement;
        if (!visit(element)) continue;
        const inside = elements(element);
        for (let i = inside.length - 1; i >= 0; i--) stack.push(inside[i] as XmlElement);
      }
    };
    walk(timing, (element) => {
      if (localName(element.name) === 'cTn' && attribute(element, 'nodeType') === 'mainSeq') main ??= element;
      return main === null;
    });
    const clicks = childrenOf(child(main, 'childTnLst'), 'par');
    let step = 0;
    const seen = new Set<NodeId>();
    for (const click of clicks) {
      const wait = attribute(path(click, 'cTn', 'stCondLst', 'cond'), 'delay');
      const coming = new Map<NodeId, boolean>();
      walk(click, (element) => {
        if (localName(element.name) !== 'cTn' || attribute(element, 'presetClass') === undefined) return true;
        const kind = attribute(element, 'presetClass');
        walk(element, (inner) => {
          if (localName(inner.name) !== 'spTgt') return true;
          const id = shapes.get(attribute(inner, 'spid') ?? '');
          if (kind !== 'entr') this.miss('Animations other than appearing (the layer stays as it is)');
          else if (id && !seen.has(id)) coming.set(id, coming.get(id) ?? attribute(element, 'presetID') === '1');
          if (child(inner, 'txEl')) this.miss('Text that appears paragraph by paragraph (it appears at once)');
          if (kind === 'entr' && !['1', '10'].includes(attribute(element, 'presetID') ?? '')) this.miss('Ways of appearing other than at once and fading (they fade)');
          return false;
        });
        return false;
      });
      if (coming.size === 0 || wait !== 'indefinite') continue;
      step++;
      for (const [id, sudden] of coming) {
        seen.add(id);
        this.nodes[id] = { ...(this.nodes[id] as LayerNode), slideStep: step, ...(sudden ? { slideStepEffect: 'APPEAR' as const } : {}) } as LayerNode;
      }
    }
  }

  private notes(slide: Source): string | null {
    const part = PptxReader.related(slide, 'notesSlide');
    const root = part ? this.xml(part) : null;
    const tree = path(root, 'cSld', 'spTree');
    if (!tree) return null;
    for (const shape of shapesIn(tree)) {
      if (attribute(path(shape, 'nvSpPr', 'nvPr', 'ph'), 'type') !== 'body') continue;
      const lines = childrenOf(child(shape, 'txBody'), 'p').map((paragraph) => elements(paragraph).map((piece) => (localName(piece.name) === 'br' ? '\n' : textOf(child(piece, 't') ?? { name: '', attributes: {}, children: [] }))).join(''));
      const text = lines.join('\n').trim();
      if (text) return text;
    }
    return null;
  }

  private async slide(part: string, index: number, page: PageNode, size: { width: number; height: number }): Promise<Transition | null> {
    const id = this.slideIds.get(part) as NodeId;
    const root = this.xml(part);
    const source: Source = { path: part, root: root ?? { name: 'sld', attributes: {}, children: [] }, rels: this.relsOf(part) };
    const parts = this.layoutOf(source);
    let map = parts.map;
    const override = path(source.root, 'clrMapOvr', 'overrideClrMapping') ?? path(parts.layout?.root, 'clrMapOvr', 'overrideClrMapping');
    if (override) map = new Map([...map, ...Object.entries(override.attributes)]);
    const palette: Palette = { theme: parts.theme, map };
    const frame = this.put('FRAME', page.id, { name: `Slide ${index + 1}`, ...size, ...(await this.background(source, parts, palette, size.width, size.height)), clipsContent: true }, id);
    const place: Place = {
      parentId: id,
      slideId: id,
      from: source,
      palette,
      parts,
      depth: 0,
      groupFill: null,
      shapes: null,
      box: (x, y, width, height, rotation, flipH, flipV) => ({ x: x * this.scale, y: y * this.scale, width: width * this.scale, height: height * this.scale, rotation, flipH, flipV }),
    };
    // What the master and the layout put on every slide lies under what is the slide's own, locked.
    if (!off(attribute(source.root, 'showMasterSp'))) {
      const under = [...(parts.layout && off(attribute(parts.layout.root, 'showMasterSp')) ? [] : [parts.master]), parts.layout];
      for (const from of under) {
        const tree = path(from?.root, 'cSld', 'spTree');
        if (!from || !tree) continue;
        const group = this.put('GROUP', id, { name: from === parts.master ? 'From the master' : 'From the layout', fills: [], x: 0, y: 0, ...size, locked: true });
        await this.shapes(tree, { ...place, from, parentId: group.id });
        if (this.orders.get(group.id)?.length) this.fitGroup(group.id);
        else {
          this.drop(group.id);
          this.layers--;
        }
      }
    }
    const shapes = new Map<string, NodeId>();
    const tree = path(source.root, 'cSld', 'spTree');
    if (tree) await this.shapes(tree, { ...place, shapes });
    this.steps(source.root, shapes);
    const title = (this.orders.get(id) ?? []).map((each) => this.nodes[each]).find((each): each is TextNode => each?.type === 'TEXT' && each.slidePart === 'Title');
    const extra: LayerPatch = {};
    const titled = title?.characters.replace(/\s+/g, ' ').trim().slice(0, 60);
    if (titled) extra.name = titled;
    const notes = this.notes(source);
    if (notes) extra.slideNotes = notes;
    if (off(attribute(source.root, 'show'))) extra.slideSkipped = true;
    if (PptxReader.related(source, 'comments')) this.miss('Slides with comments');
    this.nodes[id] = { ...frame, ...extra } as LayerNode;
    return this.transition(source.root);
  }

  async read(): Promise<PptxRead> {
    const root = [...this.relsOf('').values()].find((rel) => rel.type === 'officeDocument' && !rel.external)?.target ?? 'ppt/presentation.xml';
    const deck = this.source(root);
    if (!deck || localName(deck.root.name) !== 'presentation') throw new FormatImportError('There is no presentation in this file: it is not a PowerPoint file.');
    this.defaults = child(deck.root, 'defaultTextStyle');
    const size = child(deck.root, 'sldSz');
    const wide = Math.min(1e9, Math.max(1, num(size, 'cx', 12_192_000)));
    const high = Math.min(1e9, Math.max(1, num(size, 'cy', 6_858_000)));
    this.scale = SLIDE_WIDTH / wide;
    const slideSize = { width: SLIDE_WIDTH, height: Math.min(100_000, Math.max(1, round2(high * this.scale))) };

    const listed = childrenOf(child(deck.root, 'sldIdLst'), 'sldId').flatMap((each) => {
      const id = attribute(each, 'r:id') ?? Object.entries(each.attributes).find(([key]) => key.endsWith(':id'))?.[1];
      const rel = deck.rels.get(id ?? '');
      return rel && !rel.external && this.files.has(rel.target) ? [rel.target] : [];
    });
    const slides = [...new Set(listed)].slice(0, MAX_SLIDES);
    if (listed.length > MAX_SLIDES) this.miss(`Slides beyond the first ${MAX_SLIDES.toLocaleString('en')}`, listed.length - MAX_SLIDES);
    if (slides.length === 0) throw new FormatImportError('This PowerPoint file has no slides.');
    for (const part of slides) this.slideIds.set(part, createId());

    let page: PageNode = createPage('Slides', 'a0', 'SLIDES');
    let before: NodeId | null = null;
    for (const [index, part] of slides.entries()) {
      const coming = await this.slide(part, index, page, slideSize);
      // In PowerPoint a slide says how it comes in; here the slide before it does.
      if (coming && before) this.nodes[before] = { ...(this.nodes[before] as LayerNode), slideTransition: coming } as LayerNode;
      const id = this.slideIds.get(part) as NodeId;
      if ((this.nodes[id] as FrameNode).slideSkipped !== true) before = id;
      // Its text and shapes are layers now: the part is not needed again.
      this.files.delete(part);
      await this.env.pause?.();
    }
    const fields = Object.values(this.nodes).filter((node): node is TextNode => node.type === 'TEXT' && node.slideField !== undefined);
    const footers = new Map<string, number>();
    for (const node of fields) if (node.slideField === 'FOOTER') footers.set(node.characters, (footers.get(node.characters) ?? 0) + 1);
    const footer = [...footers].sort((a, b) => b[1] - a[1])[0]?.[0];
    page = { ...page, ...(fields.some((node) => node.slideField === 'NUMBER') ? { slideNumbers: true } : {}), ...(footer ? { slideFooter: footer.slice(0, 500) } : {}) };
    this.nodes[page.id] = page;
    for (const [parentId, ids] of this.orders) {
      if (!this.nodes[parentId]) continue;
      const keys = freshKeys(ids.length);
      ids.forEach((id, i) => {
        const node = this.nodes[id];
        if (node) this.nodes[id] = { ...node, order: keys[i] as string } as DesignNode;
      });
    }
    if (this.names.some((name) => /vbaProject\.bin$/i.test(name))) this.miss('Macros');
    if (this.names.some((name) => /^ppt\/fonts\//i.test(name))) this.miss('Fonts kept in the file');
    const { doc } = repairDocument({ id: createId(), name: this.name, nodes: this.nodes, assets: this.assets, styles: {}, variables: this.variables, variableCollections: this.collections, publication: null });
    return { doc: arrangeSlides(doc), images: this.images, notConverted: [...this.missed].map(([what, count]) => `${what}: ${count}`) };
  }
}

/** The bindings of a layer that keep their meaning without a fill. */
function strokesOnly(bound: Readonly<Record<string, string>> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(bound ?? {}).filter(([key]) => key.startsWith('strokes')));
}

/** A rectangle's box and looks, for the frame that takes its place. */
function looksOfFrame(node: LayerNode): LayerPatch {
  const { id: _id, type: _type, parentId: _parent, order: _order, ...rest } = node;
  return rest as LayerPatch;
}

/** Reads a PowerPoint file. Throws a `FormatImportError` that says what is wrong when it cannot be read. */
export async function readPptx(bytes: Uint8Array, name: string, env: PptxEnvironment): Promise<PptxRead> {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) throw new FormatImportError('This PowerPoint file is protected with a password, or was made by PowerPoint 2003 or earlier. Open it in PowerPoint or LibreOffice and save it as a .pptx file without a password first.');
  if (!isZip(bytes)) throw new FormatImportError('This is not a PowerPoint file: it is not a ZIP archive.');
  const names: string[] = [];
  let entries;
  try {
    // Videos, sounds and what other programs put in the file are never unpacked.
    entries = await readZip(bytes, env.inflateRaw, MAX_ZIP_BYTES, MAX_ENTRIES, (part) => {
      names.push(part);
      return /\.(xml|rels|png|jpe?g|jfif|gif|webp)$/i.test(part);
    });
  } catch (error) {
    throw new FormatImportError(`The PowerPoint file could not be opened as an archive. ${error instanceof Error ? error.message : ''}`);
  }
  // The first of two parts of one name is the one: a second cannot take its place.
  const files = new Map<string, Uint8Array>();
  for (const entry of entries) {
    const part = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!files.has(part)) files.set(part, entry.bytes);
  }
  return new PptxReader(files, name, env, names).read();
}
