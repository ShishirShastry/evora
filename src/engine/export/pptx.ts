import {
  baseCharacterStyle,
  deckForExport,
  effectiveRadii,
  EXPORT_MIME_TYPES,
  getAncestorIds,
  getChildIds,
  getWorldBounds,
  getWorldMatrix,
  hasArc,
  isLayer,
  isSkipped,
  isVideoPaint,
  rangeCharacterStyle,
  regionPainting,
  resolveLineHeight,
  safeHyperlink,
  SLIDE_THEME_VARIABLES,
  slideOf,
  slidesOf,
  slideSteps,
  slideThemeOf,
  unionRects,
  writeZip,
  type CharacterStyle,
  type Document,
  type FrameNode,
  type GradientPaint,
  type ImagePaint,
  type LayerNode,
  type NodeId,
  type Paint,
  type Rect,
  type RGB,
  type TextNode,
  type ThemeColor,
  type Transition,
  type ZipEntry,
} from '../../core';
import { expandRepeats } from '../../core/ops/repeat';
import { paintOrderChildIds } from '../../core/layout/stacking';
import { strokeIsFilled } from '../render/variableStroke';
import { strokeSideBands, traceLayerPath } from '../render/paint';
import { getRenderBounds, strokeAlignOf } from '../render/scene';
import { draw, ExportError, type ExportEnvironment } from './export';
import { PathRecorder, type Segment } from './vector';

/**
 * A deck as a PowerPoint file (Office Open XML, ECMA-376). Text stays text,
 * shapes stay shapes, pictures stay the files they are, frames and groups
 * become groups; notes, links, transitions, hidden slides and parts that
 * appear one by one are PowerPoint's own. Only what PowerPoint has no way of
 * showing is drawn as a picture, layer by layer, and the list returned says
 * which layers those are.
 *
 * A theme of the deck becomes the theme of the presentation, so that its
 * colours and fonts can be changed there too.
 */

/** English Metric Units to a point, and to a slide 13⅓ inches wide. */
const EMU_POINT = 12700;
const DECK_WIDTH = 12_192_000;
/** The sizes a slide of a presentation can have. */
const MIN_SIDE = 914_400;
const MAX_SIDE = 51_206_400;
/** The most pixels a picture of a layer is drawn with. */
const PICTURE_PIXELS = 8_000_000;

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const TYPE = 'application/vnd.openxmlformats-officedocument.presentationml';

/** Text for XML: escaped, without the characters XML cannot hold at all. */
function esc(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const sameRgb = (a: RGB, b: RGB): boolean => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 0.003;

/** The styles of a text's characters: at a place, and as runs of one style between two places. */
function textStylesOf(node: TextNode): { at(index: number): CharacterStyle; between(from: number, to: number): { start: number; end: number; style: CharacterStyle }[] } {
  const base = baseCharacterStyle(node);
  const ranges = node.styleRanges.map((range) => ({ start: range.start, end: range.end, style: rangeCharacterStyle(node, range) }));
  return {
    at: (index) => ranges.find((range) => range.start <= index && range.end > index)?.style ?? base,
    between(from, to) {
      const out: { start: number; end: number; style: CharacterStyle }[] = [];
      let at = from;
      for (const range of ranges) {
        if (range.end <= at || range.start >= to) continue;
        if (range.start > at) out.push({ start: at, end: range.start, style: base });
        const end = Math.min(range.end, to);
        out.push({ start: Math.max(range.start, at), end, style: range.style });
        at = end;
      }
      if (at < to) out.push({ start: at, end: to, style: base });
      return out;
    },
  };
}

const hexOf = ({ r, g, b }: RGB): string => [r, g, b].map((value) => Math.round(Math.min(1, Math.max(0, value)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
const percent = (value: number): number => Math.round(value * 100_000);
const angleOf = (degrees: number): number => Math.round((((degrees % 360) + 360) % 360) * 60_000) % 21_600_000;
const shown = (paint: Paint): boolean => paint.visible && paint.opacity > 0;

/** The colours of the presentation's theme, by the place each colour of a slide theme has in it. */
const SCHEME: Record<ThemeColor, string> = { BACKGROUND: 'bg1', TEXT: 'tx1', SURFACE: 'bg2', QUIET: 'tx2', ACCENT: 'accent1', SECOND: 'accent2', ON_ACCENT: 'accent3' };

/** A picture file of the presentation. */
interface Media {
  path: string;
  extension: string;
  bytes: Uint8Array;
}

/** One part of the package with what it refers to. */
class Part {
  private readonly targets = new Map<string, string>();
  private readonly lines: string[] = [];

  /** The ID of a relationship, the same one for the same target. */
  rel(type: string, target: string, external = false): string {
    const key = `${type} ${target}`;
    let id = this.targets.get(key);
    if (!id) {
      id = `rId${this.lines.length + 1}`;
      this.targets.set(key, id);
      this.lines.push(`<Relationship Id="${id}" Type="${REL}/${type}" Target="${esc(target)}"${external ? ' TargetMode="External"' : ''}/>`);
    }
    return id;
  }

  xml(): string {
    return `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${this.lines.join('')}</Relationships>`;
  }
}

/** What a layer cannot be in PowerPoint, as the reason it is written as a picture. */
type Reason = 'MASK' | 'BLEND' | 'BLUR' | 'PAINT' | 'IMAGE' | 'CLIP' | 'STROKE' | 'TEXT' | 'FILLS';
const REASONS: Record<Reason, string> = {
  MASK: 'it is masked',
  BLEND: 'of its blend mode',
  BLUR: 'of its blur, noise or texture',
  PAINT: 'of a gradient, pattern or shader PowerPoint does not have',
  IMAGE: 'its image is adjusted, turned or in a format PowerPoint cannot show',
  CLIP: 'what is in it is cut off at its edge',
  STROKE: 'of the way its stroke is drawn',
  TEXT: 'its text runs along a path or is mirrored',
  FILLS: 'it has several fills',
};

export interface PptxExport {
  bytes: Uint8Array;
  /** What is in the file another way than in the deck, in words. */
  notWritten: string[];
}

class DeckWriter {
  readonly entries: ZipEntry[] = [];
  private readonly media = new Map<string, Media>();
  private readonly pictures = new Map<Reason, string[]>();
  private readonly notes = new Set<string>();
  readonly doc: Document;
  readonly slides: FrameNode[];
  readonly size: { width: number; height: number };
  /** The one theme all slides have; null when they have several, or none. */
  readonly theme: ReturnType<typeof slideThemeOf>;

  constructor(source: Document, readonly pageId: NodeId, private readonly env: ExportEnvironment) {
    const whole = expandRepeats(source);
    // The numbers are put right as for a PDF; the skipped slides are written too, as hidden ones.
    const settled = deckForExport(whole, pageId);
    this.doc = { ...settled, nodes: { ...settled.nodes, ...Object.fromEntries(slidesOf(whole, pageId).map((slide) => [slide.id, slide])) } };
    this.slides = slidesOf(this.doc, pageId);
    const first = this.slides[0];
    if (!first) throw new ExportError('There are no slides to export.');
    const ratio = first.height / Math.max(1, first.width);
    this.size = { width: DECK_WIDTH, height: Math.round(Math.min(MAX_SIDE, Math.max(MIN_SIDE, DECK_WIDTH * ratio))) };
    this.theme = this.slides.every((slide) => slide.slideTheme === first.slideTheme) ? slideThemeOf(first.slideTheme) : null;
  }

  note(text: string): void {
    this.notes.add(text);
  }

  asPicture(reason: Reason, name: string): void {
    const names = this.pictures.get(reason) ?? [];
    names.push(name);
    this.pictures.set(reason, names);
  }

  notWritten(): string[] {
    const out: string[] = [];
    for (const [reason, names] of this.pictures) {
      const named = names.slice(0, 5).map((name) => `“${name}”`).join(', ');
      out.push(names.length > 5 ? `As a picture, because ${REASONS[reason]}: ${named} and ${names.length - 5} more.` : `As a picture, because ${REASONS[reason]}: ${named}.`);
    }
    return [...out, ...this.notes];
  }

  add(name: string, text: string): void {
    this.entries.push({ name, bytes: new TextEncoder().encode(text) });
  }

  addMedia(key: string, bytes: Uint8Array, mimeType: string): Media {
    let media = this.media.get(key);
    if (!media) {
      const extension = mimeType === 'image/jpeg' ? 'jpeg' : mimeType === 'image/gif' ? 'gif' : 'png';
      media = { path: `media/image${this.media.size + 1}.${extension}`, extension, bytes };
      this.media.set(key, media);
      this.entries.push({ name: `ppt/${media.path}`, bytes });
    }
    return media;
  }

  /** The file of an image, when PowerPoint can show it as it is. */
  async image(hash: string): Promise<{ media: Media; width: number; height: number } | null> {
    const info = this.doc.assets[hash];
    if (!info) return null;
    if (!['image/png', 'image/jpeg', 'image/gif'].includes(info.mimeType)) return null;
    let media = this.media.get(hash);
    if (!media) {
      const asset = await this.env.loadAsset(hash);
      if (!asset) return null;
      media = this.addMedia(hash, new Uint8Array(asset.bytes), info.mimeType);
    }
    return { media, width: info.width, height: info.height };
  }

  /**
   * A picture of some layers of one parent (or of the parent's own fills when
   * `ids` is empty), as nothing else is there. Its box is in the parent's own
   * space. Null when there is nothing to see.
   */
  async picture(parentId: NodeId, ids: readonly NodeId[], scale: number): Promise<{ media: Media; box: Rect } | null> {
    const parent = this.doc.nodes[parentId];
    if (!isLayer(parent)) return null;
    const nodes = { ...this.doc.nodes };
    const plain = { rotation: 0, opacity: 1, blendMode: 'NORMAL' as const, effects: [] };
    for (const id of [parentId, ...getAncestorIds(this.doc, parentId)]) {
      const node = nodes[id];
      if (isLayer(node)) nodes[id] = { ...node, ...plain } as LayerNode;
    }
    const own = ids.length === 0;
    if (!own) nodes[parentId] = { ...parent, ...plain, fills: [], strokes: [], ...(parent.type === 'FRAME' ? { cornerRadius: 0, cornerRadii: null } : {}) } as LayerNode;
    else nodes[parentId] = { ...parent, ...plain, strokes: [] } as LayerNode;
    for (const id of getChildIds(this.doc, parentId)) if (!ids.includes(id)) nodes[id] = { ...(nodes[id] as LayerNode), visible: false };
    // Its opacity is the picture's, and what blends with what is beneath cannot do that in a picture.
    if (ids.length === 1) nodes[ids[0] as NodeId] = { ...(nodes[ids[0] as NodeId] as LayerNode), opacity: 1, blendMode: 'NORMAL' };
    const doc: Document = { ...this.doc, nodes };
    let bounds = own ? getWorldBounds(doc, parentId) : unionRects(ids.map((id) => getRenderBounds(doc, id)));
    if (!bounds) return null;
    const slide = slideOf(doc, parentId);
    if (slide) {
      // Nothing outside the slide is seen; a border around keeps soft edges from being cut.
      const x = Math.max(bounds.x, slide.x - 10);
      const y = Math.max(bounds.y, slide.y - 10);
      bounds = { x, y, width: Math.min(bounds.x + bounds.width, slide.x + slide.width + 10) - x, height: Math.min(bounds.y + bounds.height, slide.y + slide.height + 10) - y };
    }
    if (bounds.width < 0.01 || bounds.height < 0.01) return null;
    const density = Math.min(2, Math.max(0.1, (2 * 1920 * scale) / 6350), Math.sqrt(PICTURE_PIXELS / (bounds.width * bounds.height)));
    const canvas = draw(doc, { pageId: this.pageId, bounds, roots: [parentId] }, density, null, this.env);
    const bytes = await this.env.encode(canvas, 'image/png', 1);
    const origin = getWorldMatrix(doc, parentId);
    return { media: this.addMedia(`${parentId} ${ids.join(' ')}`, bytes, 'image/png'), box: { x: bounds.x - origin[4], y: bounds.y - origin[5], width: bounds.width, height: bounds.height } };
  }
}

/** Writes one slide's shapes. */
class SlideWriter {
  readonly rels = new Part();
  private nextId = 2;
  /** The shape each layer lying directly on the slide became, for its step. */
  private readonly shapes = new Map<NodeId, number>();
  private readonly placeholders = new Set<string>();
  private readonly scale: number;
  private readonly left: number;
  private readonly top: number;

  constructor(private readonly deck: DeckWriter, private readonly slide: FrameNode, private readonly index: number) {
    this.scale = Math.min(deck.size.width / Math.max(1, slide.width), deck.size.height / Math.max(1, slide.height));
    this.left = (deck.size.width - slide.width * this.scale) / 2;
    this.top = (deck.size.height - slide.height * this.scale) / 2;
    this.rels.rel('slideLayout', '../slideLayouts/slideLayout1.xml');
  }

  private emu(value: number): number {
    return Math.round(value * this.scale);
  }

  /** A length as PowerPoint counts type, in hundredths of a point. */
  private points(value: number): number {
    return Math.round((value * this.scale * 100) / EMU_POINT);
  }

  // ---------------------------------------------------------------- paints

  private colorXml(color: RGB, opacity: number, variable?: string): string {
    const role = variable === undefined ? undefined : SLIDE_THEME_VARIABLES[variable];
    const alpha = opacity < 0.9995 ? `<a:alpha val="${percent(Math.max(0, opacity))}"/>` : '';
    const theme = this.deck.theme;
    // Only while the slide has the colour of the theme as it came: one changed in the file is written as it is.
    if (theme && role && role in theme.colors && sameRgb(theme.colors[role as ThemeColor], color)) return `<a:schemeClr val="${SCHEME[role as ThemeColor]}">${alpha}</a:schemeClr>`;
    return `<a:srgbClr val="${hexOf(color)}">${alpha}</a:srgbClr>`;
  }

  /** A linear gradient; the stops are moved to where the box's own corners are along it, which is what an angle means in PowerPoint. */
  private gradientXml(paint: GradientPaint, width: number, height: number, opacity: number): string | null {
    if (paint.type !== 'GRADIENT_LINEAR') return null;
    const from = { x: paint.from.x * width, y: paint.from.y * height };
    const dx = paint.to.x * width - from.x;
    const dy = paint.to.y * height - from.y;
    const length = dx * dx + dy * dy;
    if (length < 1e-6) return null;
    const along = [[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => (((x as number) - from.x) * dx + ((y as number) - from.y) * dy) / length);
    const low = Math.min(...along);
    const high = Math.max(...along);
    const colorAt = (at: number): { color: RGB; opacity: number } => {
      const { stops } = paint;
      const after = stops.findIndex((stop) => stop.position >= at);
      const b = stops[after < 0 ? stops.length - 1 : after] as GradientPaint['stops'][number];
      const a = stops[after <= 0 ? (after < 0 ? stops.length - 1 : 0) : after - 1] as GradientPaint['stops'][number];
      const t = b.position > a.position ? (at - a.position) / (b.position - a.position) : 0;
      const mix = (p: number, q: number): number => p + (q - p) * t;
      return { color: { r: mix(a.color.r, b.color.r), g: mix(a.color.g, b.color.g), b: mix(a.color.b, b.color.b) }, opacity: mix(a.opacity, b.opacity) };
    };
    const positions = [low, ...paint.stops.map((stop) => stop.position).filter((at) => at > low + 1e-4 && at < high - 1e-4), high];
    const stops = positions.map((at) => {
      const { color, opacity: there } = colorAt(at);
      return `<a:gs pos="${percent((at - low) / (high - low))}">${this.colorXml(color, there * paint.opacity * opacity)}</a:gs>`;
    });
    return `<a:gradFill rotWithShape="1"><a:gsLst>${stops.join('')}</a:gsLst><a:lin ang="${angleOf((Math.atan2(dy, dx) * 180) / Math.PI)}" scaled="0"/></a:gradFill>`;
  }

  /** An image fill: the file, the part of it that shows and where in the shape it goes. Null when it has to be drawn. */
  private async imageXml(paint: ImagePaint, width: number, height: number, opacity: number, tag: 'a' | 'p'): Promise<string | null> {
    const adjusted = [paint.exposure, paint.contrast, paint.saturation, paint.temperature, paint.tint, paint.highlights, paint.shadows, paint.rotation].some((value) => value !== undefined && value !== 0);
    if (adjusted || paint.flipX || paint.flipY) return null;
    const file = await this.deck.image(paint.imageHash);
    if (!file || file.width <= 0 || file.height <= 0 || width <= 0 || height <= 0) return null;
    if (isVideoPaint(paint)) this.deck.note('Videos are written as their first picture.');
    const alpha = paint.opacity * opacity;
    const blip = `<a:blip r:embed="${this.rels.rel('image', `../${file.media.path}`)}">${alpha < 0.9995 ? `<a:alphaModFix amt="${percent(alpha)}"/>` : ''}</a:blip>`;
    let source = '';
    let place = '<a:stretch><a:fillRect/></a:stretch>';
    const rect = (l: number, t: number, r: number, b: number): string => [['l', l], ['t', t], ['r', r], ['b', b]].map(([key, value]) => (percent(value as number) === 0 ? '' : ` ${key}="${percent(value as number)}"`)).join('');
    if (paint.scaleMode === 'CROP') source = `<a:srcRect${rect(paint.crop.x, paint.crop.y, 1 - paint.crop.x - paint.crop.width, 1 - paint.crop.y - paint.crop.height)}/>`;
    else if (paint.scaleMode === 'TILE') {
      // PowerPoint shows a picture at 96 dots an inch before it scales it.
      const size = percent((paint.tileScale * this.scale) / 9525);
      place = `<a:tile tx="0" ty="0" sx="${size}" sy="${size}" flip="none" algn="tl"/>`;
    } else {
      const wide = file.width / file.height / (width / height);
      if (paint.scaleMode === 'FILL') {
        const side = wide > 1 ? (1 - 1 / wide) / 2 : 0;
        const end = wide < 1 ? (1 - wide) / 2 : 0;
        source = `<a:srcRect${rect(side, end, side, end)}/>`;
      } else {
        const side = wide < 1 ? (1 - wide) / 2 : 0;
        const end = wide > 1 ? (1 - 1 / wide) / 2 : 0;
        place = `<a:stretch><a:fillRect${rect(side, end, side, end)}/></a:stretch>`;
      }
    }
    return `<${tag}:blipFill${tag === 'a' ? ' rotWithShape="1"' : ''}>${blip}${source}${place}</${tag}:blipFill>`;
  }

  /** The fill of a layer; null when PowerPoint has nothing like it. */
  private async fillXml(node: LayerNode, opacity: number): Promise<string | null> {
    const fills = node.fills.filter(shown);
    if (fills.length === 0) return '<a:noFill/>';
    if (fills.some((paint) => paint.blendMode !== undefined && paint.blendMode !== 'NORMAL')) return null;
    // An opaque paint hides the ones under it.
    const from = fills.findLastIndex((paint) => paint.opacity >= 1 && (paint.type === 'SOLID' || ('stops' in paint && paint.stops.every((stop) => stop.opacity >= 1))));
    const seen = fills.slice(Math.max(0, from));
    if (seen.every((paint) => paint.type === 'SOLID')) {
      let color: RGB = { r: 0, g: 0, b: 0 };
      let there = 0;
      for (const paint of seen) {
        const total = paint.opacity + there * (1 - paint.opacity);
        const mix = (key: keyof RGB): number => (paint.color[key] * paint.opacity + color[key] * there * (1 - paint.opacity)) / total;
        color = { r: mix('r'), g: mix('g'), b: mix('b') };
        there = total;
      }
      return `<a:solidFill>${this.colorXml(color, there * opacity, seen.length === 1 ? node.boundVariables[`fills.${node.fills.indexOf(seen[0] as Paint)}`] : undefined)}</a:solidFill>`;
    }
    const [paint] = seen;
    if (seen.length > 1 || !paint) return null;
    if (paint.type === 'IMAGE') return this.imageXml(paint, node.width, node.height, opacity, 'a');
    return 'stops' in paint ? this.gradientXml(paint, node.width, node.height, opacity) : null;
  }

  /** The outline of a layer, in `a:ln`; null when PowerPoint cannot draw it. */
  private strokeXml(node: LayerNode, opacity: number): string | null {
    const strokes = node.strokes.filter(shown);
    const paint = strokes[strokes.length - 1];
    if (!paint || (node.strokeWeight <= 0 && !node.strokeSides)) return '<a:ln><a:noFill/></a:ln>';
    if (strokes.length > 1 || strokeSideBands(node) || strokeIsFilled(node)) return null;
    const fill = paint.type === 'SOLID' ? `<a:solidFill>${this.colorXml(paint.color, paint.opacity * opacity, node.boundVariables[`strokes.${node.strokes.indexOf(paint)}`])}</a:solidFill>` : 'stops' in paint ? this.gradientXml(paint, node.width, Math.max(1, node.height), opacity) : null;
    if (fill === null) return null;
    const dashes = node.dashPattern.filter((value) => value >= 0);
    let dash = '';
    if (dashes.length > 0 && dashes.some((value) => value > 0)) {
      const even = dashes.length % 2 === 0 ? dashes : [...dashes, ...dashes];
      const part = (value: number | undefined): number => percent((value ?? 0) / node.strokeWeight);
      dash = `<a:custDash>${even.flatMap((_, i) => (i % 2 === 0 ? [`<a:ds d="${part(even[i])}" sp="${part(even[i + 1])}"/>`] : [])).join('')}</a:custDash>`;
    }
    const cap = node.strokeCap === 'ROUND' ? 'rnd' : node.strokeCap === 'SQUARE' ? 'sq' : 'flat';
    const join = node.strokeJoin === 'ROUND' ? '<a:round/>' : node.strokeJoin === 'BEVEL' ? '<a:bevel/>' : '<a:miter lim="800000"/>';
    let ends = '';
    if (node.type === 'LINE' || node.type === 'VECTOR') {
      const heads = { NONE: '', LINE: 'arrow', TRIANGLE: 'triangle', TRIANGLE_REVERSED: 'triangle', CIRCLE: 'oval', DIAMOND: 'diamond' } as const;
      if (heads[node.startArrow]) ends += `<a:headEnd type="${heads[node.startArrow]}"/>`;
      if (heads[node.endArrow]) ends += `<a:tailEnd type="${heads[node.endArrow]}"/>`;
    }
    return `<a:ln w="${Math.min(20_116_800, this.emu(node.strokeWeight))}" cap="${cap}">${fill}${dash}${join}${ends}</a:ln>`;
  }

  private effectsXml(node: LayerNode, opacity: number): string {
    const shadows = node.effects.flatMap((effect) => (effect.visible && (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') ? [effect] : []));
    const outer = shadows.filter((shadow) => shadow.type === 'DROP_SHADOW');
    const inner = shadows.filter((shadow) => shadow.type === 'INNER_SHADOW');
    if (outer.length > 1 || inner.length > 1) this.deck.note('PowerPoint has one shadow of each kind on a shape: the strongest one is kept.');
    if (node.effects.some((effect) => effect.visible && (effect.type === 'BACKGROUND_BLUR' || effect.type === 'GLASS'))) this.deck.note('Glass and background blur are left out.');
    const write = (list: typeof shadows, tag: string): string => {
      const shadow = [...list].sort((a, b) => b.opacity * (b.blur + 1) - a.opacity * (a.blur + 1))[0];
      if (!shadow) return '';
      const distance = Math.hypot(shadow.offsetX, shadow.offsetY);
      const grow = tag === 'outerShdw' && shadow.spread !== 0 && node.width > 0 && node.height > 0 ? ` sx="${percent(1 + (2 * shadow.spread) / node.width)}" sy="${percent(1 + (2 * shadow.spread) / node.height)}" algn="ctr"` : tag === 'outerShdw' ? ' algn="ctr"' : '';
      return `<a:${tag} blurRad="${this.emu(shadow.blur)}" dist="${this.emu(distance)}" dir="${angleOf((Math.atan2(shadow.offsetY, shadow.offsetX) * 180) / Math.PI)}"${grow}${tag === 'outerShdw' ? ' rotWithShape="0"' : ''}>${this.colorXml(shadow.color, shadow.opacity * opacity)}</a:${tag}>`;
    };
    const xml = write(inner, 'innerShdw') + write(outer, 'outerShdw');
    return xml ? `<a:effectLst>${xml}</a:effectLst>` : '';
  }

  // ---------------------------------------------------------------- shapes

  private xfrm(box: Rect, rotation: number, tag = 'a', extra = ''): string {
    return `<${tag}:xfrm${rotation % 360 !== 0 ? ` rot="${angleOf(rotation)}"` : ''}><a:off x="${this.emu(box.x)}" y="${this.emu(box.y)}"/><a:ext cx="${Math.max(0, this.emu(box.width))}" cy="${Math.max(0, this.emu(box.height))}"/>${extra}</${tag}:xfrm>`;
  }

  /** A click on the layer that goes somewhere: to a web page, a slide, or back. */
  private clickXml(node: LayerNode): string {
    const actions = node.reactions.filter((reaction) => reaction.trigger.type === 'ON_CLICK').flatMap((reaction) => reaction.actions);
    if (node.reactions.length > 0 && (node.reactions.length > 1 || actions.length !== 1)) this.deck.note('Of the interactions, only clicks that lead to a slide, a web page or back are kept.');
    for (const action of actions) {
      if (action.type === 'OPEN_LINK') {
        const url = safeHyperlink(action.expression);
        if (url && !url.startsWith('#')) return `<a:hlinkClick r:id="${this.rels.rel('hyperlink', url, true)}"/>`;
      }
      if (action.type === 'BACK') return '<a:hlinkClick r:id="" action="ppaction://hlinkshowjump?jump=lastslideviewed"/>';
      const to = action.type === 'NAVIGATE' ? this.deck.slides.findIndex((slide) => slide.id === action.destinationId) : -1;
      if (to >= 0) return `<a:hlinkClick r:id="${this.rels.rel('slide', `slide${to + 1}.xml`)}" action="ppaction://hlinksldjump"/>`;
    }
    return '';
  }

  private named(node: LayerNode, link = true, description = ''): string {
    const id = this.nextId++;
    if (!this.shapes.has(node.id)) this.shapes.set(node.id, id);
    return `<p:cNvPr id="${id}" name="${esc(node.name)}"${description ? ` descr="${esc(description)}"` : ''}>${link ? this.clickXml(node) : ''}</p:cNvPr>`;
  }

  private pathXml(node: LayerNode, part: 'fill' | 'stroke', attributes: string): string {
    const recorder = new PathRecorder();
    traceLayerPath(recorder, node, 0, part);
    if (recorder.segments.length === 0) return '';
    const at = (x: number, y: number): string => `<a:pt x="${this.emu(x)}" y="${this.emu(y)}"/>`;
    const steps = recorder.segments.map((segment: Segment) => {
      if (segment.op === 'Z') return '<a:close/>';
      if (segment.op === 'C') return `<a:cubicBezTo>${at(segment.x1, segment.y1)}${at(segment.x2, segment.y2)}${at(segment.x, segment.y)}</a:cubicBezTo>`;
      return segment.op === 'M' ? `<a:moveTo>${at(segment.x, segment.y)}</a:moveTo>` : `<a:lnTo>${at(segment.x, segment.y)}</a:lnTo>`;
    });
    return `<a:path w="${this.emu(node.width)}" h="${this.emu(node.height)}"${attributes}>${steps.join('')}</a:path>`;
  }

  /** The outline of a shape: one PowerPoint knows, or else its own points. */
  private geometryXml(node: LayerNode): string {
    const preset = (name: string, value = ''): string => `<a:prstGeom prst="${name}"><a:avLst>${value}</a:avLst></a:prstGeom>`;
    if (node.type === 'LINE') return preset('line');
    if (node.type === 'ELLIPSE' && !hasArc(node)) return preset('ellipse');
    if (node.type === 'RECTANGLE' || node.type === 'FRAME') {
      const radii = effectiveRadii(node.width, node.height, node.cornerRadius, node.cornerRadii);
      if (radii.every((radius) => radius < 0.01)) return preset('rect');
      const smooth = Array.isArray(node.cornerSmoothing) ? node.cornerSmoothing.some((value) => value > 0) : (node.cornerSmoothing ?? 0) > 0;
      if (!smooth && radii.every((radius) => Math.abs(radius - (radii[0] as number)) < 0.01)) return preset('roundRect', `<a:gd name="adj" fmla="val ${Math.min(50_000, percent((radii[0] as number) / Math.min(node.width, node.height)))}"/>`);
    }
    const filled = node.fills.some(shown);
    const stroked = node.strokes.some(shown);
    const paths = node.type === 'VECTOR' && stroked ? `${filled ? this.pathXml(node, 'fill', ' stroke="0"') : ''}${this.pathXml(node, 'stroke', ' fill="none"')}` : this.pathXml(node, 'fill', '');
    if (!paths) return preset('rect');
    return `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst>${paths}</a:pathLst></a:custGeom>`;
  }

  /** Why a layer cannot be written as a shape of its own; null when it can (its paints are looked at as they are written). */
  private reason(node: LayerNode): Reason | null {
    if (node.blendMode !== 'NORMAL') return 'BLEND';
    if (node.effects.some((effect) => effect.visible && ['LAYER_BLUR', 'NOISE', 'TEXTURE'].includes(effect.type))) return 'BLUR';
    if (node.type === 'TEXT' && (node.textPath || node.flipX || node.flipY)) return 'TEXT';
    if (node.type === 'VECTOR' && regionPainting(node)) return 'FILLS';
    if (node.type === 'FRAME' && node.clipsContent) {
      const box = getWorldBounds(this.deck.doc, node.id);
      for (const id of getChildIds(this.deck.doc, node.id)) {
        const child = this.deck.doc.nodes[id];
        if (!isLayer(child) || !child.visible) continue;
        const inside = getWorldBounds(this.deck.doc, id);
        const slack = 1;
        if (inside.x < box.x - slack || inside.y < box.y - slack || inside.x + inside.width > box.x + box.width + slack || inside.y + inside.height > box.y + box.height + slack) return 'CLIP';
      }
    }
    return null;
  }

  private async drawn(node: LayerNode, ids: readonly NodeId[], opacity: number, reason: Reason): Promise<string> {
    const out = await this.deck.picture(node.parentId, ids, this.scale);
    if (!out) return '';
    this.deck.asPicture(reason, node.name);
    const alpha = opacity * (ids.length === 1 ? node.opacity : 1);
    const xml = `<p:pic><p:nvPicPr>${this.named(node, true, node.name)}<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${this.rels.rel('image', `../${out.media.path}`)}">${alpha < 0.9995 ? `<a:alphaModFix amt="${percent(alpha)}"/>` : ''}</a:blip><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${this.xfrm(out.box, 0)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    for (const id of ids) this.shapes.set(id, this.nextId - 1);
    return xml;
  }

  /** What is in a container, back to front; the layers a mask governs together as one picture. */
  private async children(parentId: NodeId, opacity: number): Promise<string> {
    const { doc } = this.deck;
    const ids = paintOrderChildIds(doc, parentId).filter((id) => {
      const node = doc.nodes[id];
      return isLayer(node) && node.visible && node.type !== 'SLICE';
    });
    let xml = '';
    for (let i = 0; i < ids.length; i++) {
      const node = doc.nodes[ids[i] as NodeId] as LayerNode;
      if (!node.isMask) {
        xml += await this.layer(node, opacity);
        continue;
      }
      let end = i + 1;
      while (end < ids.length && !(doc.nodes[ids[end] as NodeId] as LayerNode).isMask) end++;
      const run = ids.slice(i, end);
      if (run.length > 1) xml += await this.drawn(doc.nodes[run[1] as NodeId] as LayerNode, run, opacity, 'MASK');
      i = end - 1;
    }
    return xml;
  }

  private async layer(node: LayerNode, inherited: number): Promise<string> {
    const opacity = inherited * node.opacity;
    if (opacity <= 0) return '';
    if ('code' in node && node.code) this.deck.note('Code layers do not run in PowerPoint; their boxes are kept.');
    const reason = this.reason(node);
    if (reason) return this.drawn(node, [node.id], inherited, reason);
    if (node.type === 'TEXT') return this.text(node, opacity);
    const holds = (node.type === 'FRAME' || node.type === 'GROUP') && getChildIds(this.deck.doc, node.id).some((id) => (this.deck.doc.nodes[id] as LayerNode).visible);
    if (node.type === 'GROUP' && !holds) return '';
    if (!holds) return (await this.shape(node, opacity)) ?? this.drawn(node, [node.id], inherited, await this.whyNot(node));
    // A container: its own box behind what is in it, all of it one group.
    const name = this.named(node);
    const box = { x: node.x, y: node.y, width: node.width, height: node.height };
    let own = '';
    if (node.type === 'FRAME' && (node.fills.some(shown) || (node.strokes.some(shown) && node.strokeWeight > 0))) {
      const back = { ...node, x: 0, y: 0, rotation: 0, reactions: [], name: `${node.name} background` } as LayerNode;
      const shape = await this.shape(back, opacity);
      if (shape === null) return this.drawn(node, [node.id], inherited, await this.whyNot(node));
      own = shape;
    }
    const inside = await this.children(node.id, opacity);
    if (opacity < 1) this.deck.note('PowerPoint has no opacity for a whole group: it is given to each layer in it.');
    const child = `<a:chOff x="0" y="0"/><a:chExt cx="${Math.max(0, this.emu(node.width))}" cy="${Math.max(0, this.emu(node.height))}"/>`;
    return `<p:grpSp><p:nvGrpSpPr>${name}<p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr>${this.xfrm(box, node.rotation, 'a', child)}${node.type === 'GROUP' ? this.effectsXml(node, opacity) : ''}</p:grpSpPr>${own}${inside}</p:grpSp>`;
  }

  private async whyNot(node: LayerNode): Promise<Reason> {
    if ((await this.fillXml(node, 1)) !== null) return 'STROKE';
    const fills = node.fills.filter(shown);
    return fills.length > 1 ? 'FILLS' : fills[0]?.type === 'IMAGE' ? 'IMAGE' : 'PAINT';
  }

  /** A shape without text, or a picture when an image is all it is. Null when it has to be drawn. */
  private async shape(node: LayerNode, opacity: number): Promise<string | null> {
    const fill = await this.fillXml(node, opacity);
    const line = this.strokeXml(node, opacity);
    if (fill === null || line === null) return null;
    let box: Rect = { x: node.x, y: node.y, width: node.width, height: node.height };
    let outline = node;
    // PowerPoint's strokes lie on the edge: for a stroke inside or outside it the box moves instead.
    const align = strokeAlignOf(node);
    if (align !== 'CENTER' && node.strokes.some(shown) && node.strokeWeight > 0) {
      const by = align === 'INSIDE' ? -node.strokeWeight / 2 : node.strokeWeight / 2;
      if ((node.type === 'RECTANGLE' || node.type === 'FRAME' || (node.type === 'ELLIPSE' && !hasArc(node))) && node.width + 2 * by > 0 && node.height + 2 * by > 0) {
        box = { x: box.x - by, y: box.y - by, width: box.width + 2 * by, height: box.height + 2 * by };
        outline = { ...node, ...box, ...('cornerRadius' in node && typeof node.cornerRadius === 'number' && node.cornerRadius > 0 ? { cornerRadius: Math.max(0, node.cornerRadius + by) } : {}) } as LayerNode;
      } else this.deck.note('Strokes inside or outside a drawn outline are centred on it.');
    }
    const [only] = node.fills.filter(shown);
    if (node.type === 'RECTANGLE' && only?.type === 'IMAGE' && only.scaleMode !== 'TILE' && only.scaleMode !== 'FIT') {
      const blip = await this.imageXml(only, node.width, node.height, opacity, 'p');
      if (blip) return `<p:pic><p:nvPicPr>${this.named(node, true, this.deck.doc.assets[only.imageHash]?.name ?? node.name)}<p:cNvPicPr/><p:nvPr/></p:nvPicPr>${blip}<p:spPr>${this.xfrm(box, node.rotation)}${this.geometryXml(outline)}${line}${this.effectsXml(node, opacity)}</p:spPr></p:pic>`;
    }
    const kind = node.type === 'LINE' ? 'cxnSp' : 'sp';
    const properties = kind === 'cxnSp' ? '<p:nvCxnSpPr>' : '<p:nvSpPr>';
    return `<p:${kind}>${properties}${this.named(node)}${kind === 'cxnSp' ? '<p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>' : '<p:cNvSpPr/><p:nvPr/></p:nvSpPr>'}<p:spPr>${this.xfrm(box, node.rotation)}${this.geometryXml(outline)}${kind === 'cxnSp' ? '' : fill}${line}${this.effectsXml(node, opacity)}</p:spPr></p:${kind}>`;
  }

  // ------------------------------------------------------------------ text

  private runProperties(node: TextNode, style: CharacterStyle, fill: string, line: string, effects: string, opacity: number, tag = 'a:rPr'): string {
    const attributes = [`lang="${/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(node.language ?? '') ? node.language : 'en-US'}"`, `sz="${Math.min(400_000, Math.max(100, this.points(style.fontSize)))}"`, `b="${style.fontWeight >= 600 ? 1 : 0}"`, `i="${style.italic ? 1 : 0}"`];
    if (style.textDecoration === 'UNDERLINE') attributes.push('u="sng"');
    if (style.textDecoration === 'STRIKETHROUGH') attributes.push('strike="sngStrike"');
    if (node.textCase === 'UPPER') attributes.push('cap="all"');
    if (Math.abs(style.letterSpacing) > 0.001) attributes.push(`spc="${Math.max(-400_000, Math.min(400_000, this.points(style.letterSpacing)))}"`);
    const theme = this.deck.theme;
    const role = node.boundVariables.fontFamily === undefined ? undefined : SLIDE_THEME_VARIABLES[node.boundVariables.fontFamily];
    const family = theme && role === 'HEADING' && theme.heading.family === style.fontFamily ? '+mj' : theme && role === 'BODY' && theme.body.family === style.fontFamily ? '+mn' : null;
    const font = (['latin', 'ea', 'cs'] as const).map((script) => `<a:${script} typeface="${family ? `${family}-${script === 'latin' ? 'lt' : script}` : esc(style.fontFamily)}"/>`).join('');
    const url = style.hyperlink ? safeHyperlink(style.hyperlink) : undefined;
    let link = '';
    if (url?.startsWith('#')) {
      const to = this.deck.slides.findIndex((slide) => slide.id === url.slice(1));
      if (to >= 0) link = `<a:hlinkClick r:id="${this.rels.rel('slide', `slide${to + 1}.xml`)}" action="ppaction://hlinksldjump"/>`;
    } else if (url) link = `<a:hlinkClick r:id="${this.rels.rel('hyperlink', url, true)}"/>`;
    const own = style.color ? `<a:solidFill>${this.colorXml(style.color, opacity)}</a:solidFill>` : fill;
    return `<${tag} ${attributes.join(' ')}>${line}${own}${effects}${font}${link}</${tag}>`;
  }

  private async text(node: TextNode, opacity: number): Promise<string> {
    const parent = node.parentId;
    const fills = node.fills.filter(shown);
    const fill = fills.length === 0 ? '<a:noFill/>' : await this.fillXml(node, opacity);
    const strokes = node.strokes.some(shown);
    const line = strokes ? this.strokeXml(node, opacity) : '';
    if (fill === null || fill.includes('<a:blip ') || line === null) return this.drawn(node, [node.id], opacity / node.opacity, line === null ? 'STROKE' : fills.length > 1 ? 'FILLS' : fills[0]?.type === 'IMAGE' ? 'IMAGE' : 'PAINT');
    const effects = this.effectsXml(node, opacity);

    const characters = node.textCase === 'TITLE' || node.textCase === 'LOWER' ? [...node.characters].map((char, i, all) => (node.textCase === 'LOWER' || !(i === 0 || /[\s-]/.test(all[i - 1] as string)) ? (node.textCase === 'LOWER' ? char.toLowerCase() : char) : char.toUpperCase())).join('') : node.characters;
    // Changing case can change a text's length ("ß"): the styles then no longer fit, and the text stays as typed.
    const text = characters.length === node.characters.length ? characters : node.characters;
    const styles = textStylesOf(node);
    const isNumber = node.slideField === 'NUMBER' && node.characters === String(this.index + 1);
    let start = 0;
    const lines = text.split('\n');
    const paragraphs = lines.map((paragraph, number) => {
      const end = start + paragraph.length;
      const first = styles.at(start);
      const list = first.listType !== 'NONE';
      const level = Math.max(0, Math.min(4, Math.round(first.indentLevel)));
      const step = Math.round(node.fontSize * 1.5);
      const indent = (list ? step : 0) + level * step;
      const hang = first.listType === 'NUMBERED' ? step : node.fontSize * 0.85;
      const align = { LEFT: 'l', CENTER: 'ctr', RIGHT: 'r', JUSTIFIED: 'just' }[node.textAlign] ?? 'l';
      const runs: string[] = [];
      let tallest = 0;
      for (const run of styles.between(start, end)) {
        tallest = Math.max(tallest, run.style.lineHeight ?? 0);
        const properties = this.runProperties(node, run.style, fill, line, effects, opacity);
        text.slice(run.start, run.end).split(/[\u2028\v]/).forEach((piece, i) => {
          if (i > 0) runs.push(`<a:br>${properties}</a:br>`);
          if (piece === '') return;
          runs.push(isNumber ? `<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum">${properties}<a:t>${esc(piece)}</a:t></a:fld>` : `<a:r>${properties}<a:t>${esc(piece)}</a:t></a:r>`);
        });
      }
      const height = tallest || first.lineHeight || resolveLineHeight(node);
      const after = number < lines.length - 1 ? (first.paragraphSpacing ?? node.paragraphSpacing) : 0;
      const bullet = first.listType === 'NUMBERED' ? `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="${['arabicPeriod', 'alphaLcPeriod', 'romanLcPeriod'][level % 3]}"/>` : list ? `<a:buFont typeface="Arial"/><a:buChar char="${['•', '◦', '▪'][level % 3]}"/>` : '<a:buNone/>';
      const rtl = node.direction === 'RTL' || (node.direction !== 'LTR' && /^[^A-Za-z\u00c0-\u024f]*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/.test(paragraph));
      const properties = `<a:pPr marL="${this.emu(indent)}" indent="${list ? -this.emu(hang) : this.emu(node.paragraphIndent ?? 0)}" lvl="${level}" algn="${align}"${rtl ? ' rtl="1"' : ''}><a:lnSpc><a:spcPts val="${Math.min(158_400, this.points(height))}"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="${Math.min(158_400, this.points(after))}"/></a:spcAft>${bullet}</a:pPr>`;
      const tail = runs.length === 0 ? this.runProperties(node, first, fill, '', '', opacity, 'a:endParaRPr') : '';
      start = end + 1;
      return `<a:p>${properties}${runs.join('')}${tail}</a:p>`;
    });

    // The title, the number and the footer are PowerPoint's own too, so that its outline and its screen readers find them.
    let place = '';
    const kind = node.slideField === 'NUMBER' ? 'sldNum' : node.slideField === 'FOOTER' ? 'ftr' : node.slidePart === 'Title' ? 'title' : null;
    if (kind && parent === this.slide.id && !this.placeholders.has(kind)) {
      this.placeholders.add(kind);
      place = `<p:ph type="${kind}"${kind === 'title' ? '' : ` sz="quarter" idx="${kind === 'sldNum' ? 12 : 11}"`}/>`;
    }
    const anchor = { TOP: 't', MIDDLE: 'ctr', BOTTOM: 'b' }[node.verticalAlign] ?? 't';
    const fit = node.textAutoResize === 'NONE' ? '<a:noAutofit/>' : '<a:spAutoFit/>';
    const body = `<a:bodyPr wrap="${node.textAutoResize === 'WIDTH_AND_HEIGHT' ? 'none' : 'square'}" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}" anchorCtr="0" rtlCol="0">${fit}</a:bodyPr>`;
    return `<p:sp><p:nvSpPr>${this.named(node)}<p:cNvSpPr${place ? '' : ' txBox="1"'}/><p:nvPr>${place}</p:nvPr></p:nvSpPr><p:spPr>${this.xfrm({ x: node.x, y: node.y, width: node.width, height: node.height }, node.rotation)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody>${body}<a:lstStyle/>${paragraphs.join('')}</p:txBody></p:sp>`;
  }

  // ----------------------------------------------------------------- slide

  /** The click-by-click appearance of the slide's parts. */
  private timingXml(): string {
    const steps = slideSteps(this.deck.doc, this.slide.id)
      .map((layers) => {
        const found = layers.flatMap((layer) => {
          const shape = layer.parentId === this.slide.id ? this.shapes.get(layer.id) : undefined;
          return shape === undefined ? [] : [{ shape, fade: layer.slideStepEffect !== 'APPEAR' }];
        });
        if (found.length < layers.filter((layer) => layer.visible).length) this.deck.note('A layer inside a frame or group cannot appear by itself in PowerPoint: it is there from the start.');
        return found;
      })
      .filter((step) => step.length > 0);
    if (steps.length === 0) return '';
    let id = 3;
    const clicks = steps.map((step) => {
      const outer = id++;
      const middle = id++;
      const effects = step.map(({ shape, fade }, i) => {
        const target = `<p:tgtEl><p:spTgt spid="${shape}"/></p:tgtEl>`;
        const effect = id++;
        const set = `<p:set><p:cBhvr><p:cTn id="${id++}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>${target}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>`;
        const fading = fade ? `<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${id++}" dur="350"/>${target}</p:cBhvr></p:animEffect>` : '';
        return `<p:par><p:cTn id="${effect}" presetID="${fade ? 10 : 1}" presetClass="entr" presetSubtype="0" fill="hold" nodeType="${i === 0 ? 'clickEffect' : 'withEffect'}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${set}${fading}</p:childTnLst></p:cTn></p:par>`;
      });
      return `<p:par><p:cTn id="${outer}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="${middle}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${effects.join('')}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`;
    });
    const event = (list: string, name: string): string => `<p:${list}><p:cond evt="${name}" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:${list}>`;
    return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${clicks.join('')}</p:childTnLst></p:cTn>${event('prevCondLst', 'onPrev')}${event('nextCondLst', 'onNext')}</p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;
  }

  async write(transition: Transition | undefined): Promise<string> {
    const { slide, deck } = this;
    let background = await this.fillXml(slide, 1);
    if (background === '<a:noFill/>') background = `<a:solidFill>${this.colorXml({ r: 1, g: 1, b: 1 }, 1)}</a:solidFill>`;
    if (background === null) {
      const out = await deck.picture(slide.id, [], this.scale);
      deck.asPicture((await this.whyNot(slide)) === 'STROKE' ? 'PAINT' : await this.whyNot(slide), `${slide.name} background`);
      background = out ? `<a:blipFill><a:blip r:embed="${this.rels.rel('image', `../${out.media.path}`)}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>` : '<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>';
    }
    let shapes = '';
    if (this.left > 1 || this.top > 1) {
      // A slide of another shape than the first is fitted into the presentation's.
      deck.note('A presentation has one size of slide: slides of another shape are fitted into it.');
      shapes = await this.children(slide.id, 1);
      const child = `<a:chOff x="0" y="0"/><a:chExt cx="${this.emu(slide.width)}" cy="${this.emu(slide.height)}"/>`;
      shapes = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${this.nextId++}" name="${esc(slide.name)}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="${Math.round(this.left)}" y="${Math.round(this.top)}"/><a:ext cx="${this.emu(slide.width)}" cy="${this.emu(slide.height)}"/>${child}</a:xfrm></p:grpSpPr>${shapes}</p:grpSp>`;
    } else shapes = await this.children(slide.id, 1);
    if (slide.strokes.some(shown) && slide.strokeWeight > 0) shapes += (await this.shape({ ...slide, x: 0, y: 0, fills: [], effects: [], reactions: [], id: `${slide.id} edge` } as LayerNode, 1)) ?? '';
    const change = transitionXml(transition);
    const timing = this.left > 1 || this.top > 1 ? '' : this.timingXml();
    return `${XML}<p:sld ${NS}${isSkipped(slide) ? ' show="0"' : ''}><p:cSld name="${esc(slide.name)}"><p:bg><p:bgPr>${background}<a:effectLst/></p:bgPr></p:bg>${TREE}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${change}${timing}</p:sld>`;
  }
}

const TREE = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

/** How a slide comes in. In PowerPoint that is the arriving slide's; here it is the slide's before it. */
function transitionXml(transition: Transition | undefined): string {
  if (!transition || transition.type === 'INSTANT') return '';
  const direction = { LEFT: 'l', RIGHT: 'r', TOP: 'u', BOTTOM: 'd' }[transition.direction];
  const kind = { DISSOLVE: '<p:fade/>', SMART_ANIMATE: '<p:fade/>', PUSH: `<p:push dir="${direction}"/>`, MOVE_IN: `<p:cover dir="${direction}"/>`, SLIDE_IN: `<p:cover dir="${direction}"/>`, MOVE_OUT: `<p:pull dir="${direction}"/>`, SLIDE_OUT: `<p:pull dir="${direction}"/>` }[transition.type as string];
  return kind ? `<p:transition spd="${transition.duration <= 400 ? 'fast' : transition.duration <= 900 ? 'med' : 'slow'}">${kind}</p:transition>` : '';
}

/** The colours and fonts of the presentation. */
function themeXml(name: string, theme: ReturnType<typeof slideThemeOf>): string {
  const plain: Record<ThemeColor, string> = { BACKGROUND: 'FFFFFF', TEXT: '121217', SURFACE: 'E7E7EA', QUIET: '5C5C66', ACCENT: '2563EB', SECOND: '0D9488', ON_ACCENT: 'FFFFFF' };
  const color = (role: ThemeColor): string => (theme ? hexOf(theme.colors[role]) : plain[role]);
  const slot = (tag: string, value: string): string => `<a:${tag}><a:srgbClr val="${value}"/></a:${tag}>`;
  const colors = slot('dk1', color('TEXT')) + slot('lt1', color('BACKGROUND')) + slot('dk2', color('QUIET')) + slot('lt2', color('SURFACE')) + slot('accent1', color('ACCENT')) + slot('accent2', color('SECOND')) + slot('accent3', color('ON_ACCENT')) + slot('accent4', 'E2A336') + slot('accent5', '7C3AED') + slot('accent6', 'DB2777') + slot('hlink', color('ACCENT')) + slot('folHlink', color('QUIET'));
  const font = (family: string): string => `<a:latin typeface="${esc(family)}"/><a:ea typeface=""/><a:cs typeface=""/>`;
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = `<a:ln w="9525" cap="flat" cmpd="sng" algn="ctr">${solid}<a:prstDash val="solid"/></a:ln>`;
  const effect = '<a:effectStyle><a:effectLst/></a:effectStyle>';
  return `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${esc(name)}"><a:themeElements><a:clrScheme name="${esc(name)}">${colors}</a:clrScheme><a:fontScheme name="${esc(name)}"><a:majorFont>${font(theme?.heading.family ?? 'Inter')}</a:majorFont><a:minorFont>${font(theme?.body.family ?? 'Inter')}</a:minorFont></a:fontScheme><a:fmtScheme name="Evora"><a:fillStyleLst>${solid.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${solid.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

const COLOR_MAP = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';

/** An empty placeholder of the master, the layout or a notes page. */
function placeholder(id: number, name: string, type: string, box: Rect, text: string): string {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${type}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${box.x}" y="${box.y}"/><a:ext cx="${box.width}" cy="${box.height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>${text}</p:sp>`;
}
const BODY = '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>';
const ENDBODY = '</a:t></a:r></a:p></p:txBody>';

/** The empty notes page every slide's notes are laid out by. */
const NOTES_BODY: Rect = { x: 685_800, y: 4_400_550, width: 5_486_400, height: 3_600_450 };
const NOTES_IMAGE = '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp>';

/** Writes a slides page as a .pptx file. Skipped slides are in it as hidden ones. */
export async function exportPptx(doc: Document, pageId: NodeId, env: ExportEnvironment): Promise<PptxExport> {
  const deck = new DeckWriter(doc, pageId, env);
  const { slides, size } = deck;
  const title = esc(doc.name);
  const count = slides.length;
  const layers = getChildIds(doc, pageId).length;
  if (layers > count) deck.note('What lies beside the slides on the page is left out.');

  const presentation = new Part();
  const masterId = presentation.rel('slideMaster', 'slideMasters/slideMaster1.xml');
  const hasNotes = slides.some((slide) => slide.slideNotes);
  const overrides: [string, string][] = [];
  const slideIds: string[] = [];
  for (let i = 0; i < count; i++) {
    const slide = slides[i] as FrameNode;
    const writer = new SlideWriter(deck, slide, i);
    const before = slides.slice(0, i).findLast((other) => !isSkipped(other));
    const xml = await writer.write(before?.slideTransition);
    const name = `slide${i + 1}.xml`;
    if (slide.slideNotes) {
      const notes = new Part();
      notes.rel('notesMaster', '../notesMasters/notesMaster1.xml');
      notes.rel('slide', `../slides/${name}`);
      writer.rels.rel('notesSlide', `../notesSlides/notes${name}`);
      const paragraphs = slide.slideNotes.split('\n').map((line) => `<a:p>${line ? `<a:r><a:rPr lang="en-US"/><a:t>${esc(line)}</a:t></a:r>` : '<a:endParaRPr lang="en-US"/>'}</a:p>`);
      const image = NOTES_IMAGE.replace(/<p:spPr>.*<\/p:spPr>/, '<p:spPr/>');
      const body = `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paragraphs.join('')}</p:txBody></p:sp>`;
      deck.add(`ppt/notesSlides/notes${name}`, `${XML}<p:notes ${NS}><p:cSld>${TREE}${image}${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`);
      deck.add(`ppt/notesSlides/_rels/notes${name}.rels`, notes.xml());
      overrides.push([`/ppt/notesSlides/notes${name}`, `${TYPE}.notesSlide+xml`]);
    }
    deck.add(`ppt/slides/${name}`, xml);
    deck.add(`ppt/slides/_rels/${name}.rels`, writer.rels.xml());
    overrides.push([`/ppt/slides/${name}`, `${TYPE}.slide+xml`]);
    slideIds.push(`<p:sldId id="${256 + i}" r:id="${presentation.rel('slide', `slides/${name}`)}"/>`);
  }

  // One master and one layout, with the places the title, the number and the footer have.
  const at = (x: number, y: number, width: number, height: number): Rect => ({ x: Math.round(x * size.width), y: Math.round(y * size.height), width: Math.round(width * size.width), height: Math.round(height * size.height) });
  const places =
    placeholder(2, 'Title', 'type="title"', at(0.073, 0.1, 0.854, 0.13), `${BODY}Title${ENDBODY}`) +
    placeholder(3, 'Footer', 'type="ftr" sz="quarter" idx="11"', at(0.073, 0.916, 0.677, 0.041), `${BODY}${ENDBODY}`) +
    placeholder(4, 'Slide number', 'type="sldNum" sz="quarter" idx="12"', at(0.833, 0.916, 0.094, 0.041), '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>‹#›</a:t></a:fld></a:p></p:txBody>');
  const bodyPlace = placeholder(5, 'Text', 'type="body" idx="1"', at(0.073, 0.287, 0.854, 0.583), `${BODY}Text${ENDBODY}`);
  const levels = (font: string, heading: boolean): string => Array.from({ length: heading ? 1 : 9 }, (_, i) => `<a:lvl${i + 1}pPr marL="${heading ? 0 : 342_900 + i * 342_900}" indent="${heading ? 0 : -342_900}" algn="l">${heading ? '<a:buNone/>' : '<a:buFont typeface="Arial"/><a:buChar char="•"/>'}<a:defRPr sz="${heading ? 4000 : 2400}" b="${heading ? 1 : 0}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+${font}-lt"/><a:ea typeface="+${font}-ea"/><a:cs typeface="+${font}-cs"/></a:defRPr></a:lvl${i + 1}pPr>`).join('');
  const master = new Part();
  const layoutId = master.rel('slideLayout', '../slideLayouts/slideLayout1.xml');
  master.rel('theme', '../theme/theme1.xml');
  deck.add('ppt/slideMasters/slideMaster1.xml', `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${TREE}${places}${bodyPlace}</p:spTree></p:cSld><p:clrMap ${COLOR_MAP}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="${layoutId}"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${levels('mj', true)}</p:titleStyle><p:bodyStyle>${levels('mn', false)}</p:bodyStyle><p:otherStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr></p:otherStyle></p:txStyles></p:sldMaster>`);
  deck.add('ppt/slideMasters/_rels/slideMaster1.xml.rels', master.xml());
  const layout = new Part();
  layout.rel('slideMaster', '../slideMasters/slideMaster1.xml');
  deck.add('ppt/slideLayouts/slideLayout1.xml', `${XML}<p:sldLayout ${NS} type="titleOnly" preserve="1"><p:cSld name="Slide">${TREE}${places}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
  deck.add('ppt/slideLayouts/_rels/slideLayout1.xml.rels', layout.xml());
  deck.add('ppt/theme/theme1.xml', themeXml(deck.theme ? `Evora ${deck.theme.label}` : 'Evora', deck.theme));
  overrides.push(['/ppt/slideMasters/slideMaster1.xml', `${TYPE}.slideMaster+xml`], ['/ppt/slideLayouts/slideLayout1.xml', `${TYPE}.slideLayout+xml`], ['/ppt/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml']);
  let notesMaster = '';
  if (hasNotes) {
    notesMaster = `<p:notesMasterIdLst><p:notesMasterId r:id="${presentation.rel('notesMaster', 'notesMasters/notesMaster1.xml')}"/></p:notesMasterIdLst>`;
    const notes = new Part();
    notes.rel('theme', '../theme/theme2.xml');
    deck.add('ppt/notesMasters/notesMaster1.xml', `${XML}<p:notesMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${TREE}${NOTES_IMAGE}${placeholder(3, 'Notes', 'type="body" sz="quarter" idx="1"', NOTES_BODY, `${BODY}Notes${ENDBODY}`)}</p:spTree></p:cSld><p:clrMap ${COLOR_MAP}/><p:notesStyle><a:lvl1pPr algn="l"><a:defRPr sz="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>`);
    deck.add('ppt/notesMasters/_rels/notesMaster1.xml.rels', notes.xml());
    deck.add('ppt/theme/theme2.xml', themeXml('Notes', null));
    overrides.push(['/ppt/notesMasters/notesMaster1.xml', `${TYPE}.notesMaster+xml`], ['/ppt/theme/theme2.xml', 'application/vnd.openxmlformats-officedocument.theme+xml']);
  }
  presentation.rel('presProps', 'presProps.xml');
  presentation.rel('theme', 'theme/theme1.xml');
  deck.add('ppt/presentation.xml', `${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="${masterId}"/></p:sldMasterIdLst>${notesMaster}<p:sldIdLst>${slideIds.join('')}</p:sldIdLst><p:sldSz cx="${size.width}" cy="${size.height}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  deck.add('ppt/_rels/presentation.xml.rels', presentation.xml());
  deck.add('ppt/presProps.xml', `${XML}<p:presentationPr ${NS}/>`);
  deck.add('docProps/core.xml', `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title></cp:coreProperties>`);
  deck.add('docProps/app.xml', `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Evora</Application><Slides>${count}</Slides></Properties>`);
  overrides.push(['/ppt/presentation.xml', `${TYPE}.presentation.main+xml`], ['/ppt/presProps.xml', `${TYPE}.presProps+xml`], ['/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml'], ['/docProps/app.xml', 'application/vnd.openxmlformats-officedocument.extended-properties+xml']);
  const root = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const types = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="${EXPORT_MIME_TYPES.PNG}"/><Default Extension="jpeg" ContentType="${EXPORT_MIME_TYPES.JPG}"/><Default Extension="gif" ContentType="image/gif"/>${overrides.map(([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`).join('')}</Types>`;
  const head: ZipEntry[] = [
    { name: '[Content_Types].xml', bytes: new TextEncoder().encode(types) },
    { name: '_rels/.rels', bytes: new TextEncoder().encode(root) },
  ];
  return { bytes: writeZip([...head, ...deck.entries]), notWritten: deck.notWritten() };
}

