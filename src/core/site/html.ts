import { withCodeOptions } from '../dev/options';
import { gridChildCss } from '../dev/gridCode';
import { CODE_SANDBOX, codeDocument, codeOf } from '../code/codeLayer';
import { videoFillOf } from '../dev/mediaCode';
import { isFrame, isLayer, type Document, type FrameNode, type ImagePaint, type LayerCode, type LayerNode, type NodeId, type Paint, type ShadowEffect } from '../document/schema';
import { TYPE_LABELS } from '../document/factory';
import { stretchedAcross } from '../layout/autoLayout';
import { gridColumns, gridRows } from '../layout/grid';
import { spreads } from '../layout/flow';
import { gridTrackCss } from '../ops/gridLayout';
import { strokeInsets, type Insets } from '../layout/strokeInset';
import { paintOrderChildIds } from '../layout/stacking';
import { isVideoPaint } from '../media/media';
import type { Rect } from '../math/geometry';
import { getChildIds, getDescendantIds } from '../scene/tree';
import { layoutText, type TextMeasurer } from '../text/layout';
import { blendCss, color, escapeHtml, linearGradient, num, percent, px, StyleSheet, type Declarations } from './css';
import { framesOfSitePage, sitePageFile, type SitePage, type SiteSettings } from './settings';
import { externalAttributes, textFonts, textHtml, writableText } from './text';

/**
 * A page of the design written as a website: an HTML file for each site
 * page and one stylesheet, with real text, links and images. At the width
 * its frame was designed at, a page looks as it does on the canvas; at other
 * widths Auto Layout, constraints and sizing do in the browser what they do
 * in the editor. What CSS cannot draw is asked for as a picture: an SVG for
 * shapes, a PNG made by the editor's own renderer for the rest.
 *
 * Nothing here draws or reads files. The answer says which files are needed
 * (`assets`) and `src/engine/export/website.ts` makes them.
 */

/** What a picture shows: a layer with everything in it, or only the look of its box (fills, strokes, inner shadows) for its contents to lie on. */
export type SitePicturePart = 'WHOLE' | 'LOOK';

export type SiteAsset =
  | { path: string; kind: 'FILE'; hash: string }
  /** A mask with the layers it covers, in `box` of what they are in. */
  | { path: string; kind: 'MASKED'; nodeId: NodeId; layers: NodeId[]; box: Rect }
  /** The layer upright and opaque, in its box grown by `reach`. */
  | { path: string; kind: 'PNG'; nodeId: NodeId; part: SitePicturePart; reach: Insets }
  | { path: string; kind: 'SVG'; nodeId: NodeId; reach: Insets };

/** Something of the design the website does not have, and the layers it is about. */
export interface SiteNote {
  message: string;
  layers: string[];
}

export interface SiteFont {
  family: string;
  weight: number;
  italic: boolean;
}

export interface SiteSource {
  pages: { path: string; html: string }[];
  /** The rules for every page, without the fonts. */
  css: string;
  assets: SiteAsset[];
  /** The fonts the text is set in. */
  fonts: SiteFont[];
  notes: SiteNote[];
}

export interface SiteOptions {
  measurer: TextMeasurer;
  /** How far what is drawn of a layer reaches beyond its box, on each side: the renderer knows. An SVG (`vector`) has none of the layer's effects. */
  reach(nodeId: NodeId, part: SitePicturePart, vector: boolean): Insets;
  /** What a mask with the layers it covers can show, in the space of the layer they are in. */
  maskedBox(maskId: NodeId, layers: readonly NodeId[]): Rect;
}

const NOTES = {
  interactions: 'Only links work on the website: clicks that open a page or an address, scroll to a layer or go back. Other interactions were left out.',
  nested: 'A link inside another link was left out: on a web page only the outer one can work.',
  lost: 'A link to a frame that is not in the website was left out.',
  motion: 'Animations made with Motion are not in the website; the layer is still.',
  glass: 'Glass is shown as a plain blur of what is behind it.',
  behind: 'A blur of what is behind the layer was left out, as the layer is a picture on the website.',
  fade: 'A progressive blur of what is behind the layer is even all over on the website.',
  effects: 'Noise, texture and progressive blur on a frame with layers in it were left out.',
  corners: 'Smooth corners are drawn as plain round corners.',
  video: 'A video behind the contents of a frame is shown as a still picture.',
  code: 'A code layer with a blur or in a mask is a still picture on the website.',
  text: 'Text that CSS cannot draw (outlined, on a path, shortened in the middle, or with a special fill) is a picture on the website.',
} as const;

const shows = (paint: Paint): boolean => paint.visible && paint.opacity > 0;

const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };

/** An image drawn just as its file is, placed the way CSS places backgrounds. */
function plainImage(paint: ImagePaint): boolean {
  const adjusted = [paint.exposure, paint.contrast, paint.saturation, paint.temperature, paint.tint, paint.highlights, paint.shadows].some((value) => (value ?? 0) !== 0);
  return !adjusted && !paint.flipX && !paint.flipY && (paint.rotation ?? 0) % 360 === 0 && (paint.scaleMode !== 'CROP' || (paint.crop.width > 0 && paint.crop.height > 0));
}

function cssPaint(paint: Paint): boolean {
  if ((paint.blendMode ?? 'NORMAL') !== 'NORMAL') return false;
  if (paint.type === 'SOLID' || paint.type === 'GRADIENT_LINEAR') return true;
  return paint.type === 'IMAGE' && plainImage(paint) && paint.opacity >= 1;
}

const vectorPaint = (paint: Paint): boolean => (paint.blendMode ?? 'NORMAL') === 'NORMAL' && (paint.type === 'SOLID' || paint.type === 'GRADIENT_LINEAR');

const strokesShown = (node: LayerNode): Paint[] => {
  const weight = node.strokeSides ? Math.max(node.strokeSides.top, node.strokeSides.right, node.strokeSides.bottom, node.strokeSides.left) : node.strokeWeight;
  return weight > 0 ? node.strokes.filter(shows) : [];
};

/** Whether CSS can draw the box of a layer: its fills and its stroke. */
function cssLook(node: LayerNode): boolean {
  if (!node.fills.filter(shows).every(cssPaint)) return false;
  const strokes = strokesShown(node);
  return strokes.length === 0 || (strokes.length === 1 && strokes[0]?.type === 'SOLID' && (strokes[0].blendMode ?? 'NORMAL') === 'NORMAL' && node.dashPattern.length === 0);
}

const smoothed = (node: LayerNode): boolean => {
  const value = node.cornerSmoothing;
  const smooth = Array.isArray(value) ? value.some((one) => one > 0) : (value ?? 0) > 0;
  return smooth && (node.type === 'FRAME' || node.type === 'RECTANGLE') && (node.cornerRadius > 0 || (node.cornerRadii?.some((r) => r > 0) ?? false));
};

const visibleEffects = (node: LayerNode) => node.effects.filter((effect) => effect.visible);

/** Effects no CSS stands for, which change every pixel of the layer. */
const pixelEffects = (node: LayerNode): boolean => visibleEffects(node).some((effect) => (effect.type === 'NOISE' && effect.density > 0) || (effect.type === 'TEXTURE' && effect.radius > 0) || (effect.type === 'LAYER_BLUR' && effect.blurType === 'PROGRESSIVE'));

type Drawing = 'BOX' | 'TEXT' | 'SVG' | 'PNG';

export function hasVisibleChildren(doc: Document, node: LayerNode): boolean {
  if (node.type !== 'FRAME' && node.type !== 'GROUP') return false;
  return getChildIds(doc, node.id).some((id) => {
    const child = doc.nodes[id];
    return isLayer(child) && child.visible && child.type !== 'SLICE';
  });
}

function isShownMask(node: Document['nodes'][string] | undefined): boolean {
  return isLayer(node) && node.isMask && node.visible;
}

/** How a layer gets onto the page: as an element with what is in it, as text, or as a picture. */
export function drawingOf(doc: Document, node: LayerNode): Drawing {
  if (node.repeat) return 'PNG';
  if (node.type === 'TEXT') return writableText(node) && !pixelEffects(node) && !visibleEffects(node).some((effect) => effect.type === 'INNER_SHADOW') ? 'TEXT' : 'PNG';
  if (node.type === 'FRAME' || node.type === 'GROUP') {
    // What a mask covers is a picture; where Auto Layout places it, so is the whole frame.
    if (isFrame(node) && node.layoutMode !== 'NONE' && getChildIds(doc, node.id).some((id) => isShownMask(doc.nodes[id]))) return 'PNG';
    if (hasVisibleChildren(doc, node)) return 'BOX';
    if (node.type === 'GROUP') return 'BOX';
  }
  if (pixelEffects(node)) return 'PNG';
  const arc = node.type === 'ELLIPSE' && (node.arcSweep < 360 || node.arcRatio > 0);
  const box = node.type === 'FRAME' || node.type === 'RECTANGLE' || (node.type === 'ELLIPSE' && !arc);
  if (box && codeOf(node)) return 'BOX';
  if (box && cssLook(node) && !smoothed(node)) return 'BOX';
  if (box && videoFillOf(node)) return 'BOX';
  const inner = visibleEffects(node).some((effect) => effect.type === 'INNER_SHADOW' || (effect.type === 'DROP_SHADOW' && effect.spread !== 0));
  return !inner && node.fills.filter(shows).every(vectorPaint) && strokesShown(node).every(vectorPaint) ? 'SVG' : 'PNG';
}

/** Where an element is: what its place and size are measured against. */
type Parent =
  | { kind: 'ROOT' }
  | { kind: 'FLOW' | 'FREE'; frame: FrameNode; top: boolean }
  /** In a group, whose layers grow with it in the directions it can grow. */
  | { kind: 'GROUP'; group: LayerNode; growsX: boolean; growsY: boolean };

const round360 = (value: number): number => ((value % 360) + 360) % 360;

/** What to call a picture for those who cannot see it: the layer's name, when someone gave it one. */
function altText(node: LayerNode): string {
  const name = node.name.trim();
  const auto = new RegExp(`^(${Object.values(TYPE_LABELS).join('|')}|Image|Union|Subtract|Intersect|Exclude)( \\d+)?$`, 'i');
  if (node.type === 'TEXT') return node.characters.trim();
  return auto.test(name) || /\.(png|jpe?g|webp|gif|svg|mp4|webm|mov)$/i.test(name) ? '' : name;
}

class SiteWriter {
  readonly sheet = new StyleSheet();
  readonly assets = new Map<string, SiteAsset>();
  private readonly notes = new Map<string, Set<string>>();
  readonly fonts = new Map<string, SiteFont>();
  /** The site page each frame is on. */
  private readonly pageOf = new Map<NodeId, SitePage>();
  /** Layers something links to, which get an id of their own. */
  private readonly targets = new Set<NodeId>();
  private page: SitePage;
  needsBack = false;

  constructor(
    private readonly doc: Document,
    private readonly pageId: NodeId,
    private readonly settings: SiteSettings,
    private readonly options: SiteOptions,
  ) {
    this.page = settings.pages[0] as SitePage;
    this.sheet.reserve('screen');
    for (const page of settings.pages) for (const frame of framesOfSitePage(doc, pageId, page)) this.pageOf.set(frame.id, page);
    for (const frameId of this.pageOf.keys()) {
      for (const id of [frameId, ...getDescendantIds(doc, frameId)]) {
        const node = doc.nodes[id];
        if (!isLayer(node)) continue;
        for (const reaction of node.reactions) for (const action of reaction.actions) if (action.type === 'SCROLL_TO' && action.destinationId) this.targets.add(action.destinationId);
        if (node.type === 'TEXT') for (const range of node.styleRanges) if (range.hyperlink?.startsWith('#')) this.targets.add(range.hyperlink.slice(1));
      }
    }
  }

  note(message: string, node: LayerNode): void {
    const layers = this.notes.get(message) ?? new Set<string>();
    layers.add(node.name || TYPE_LABELS[node.type]);
    this.notes.set(message, layers);
  }

  allNotes(): SiteNote[] {
    return [...this.notes].map(([message, layers]) => ({ message, layers: [...layers] }));
  }

  /** The file an image, video or picture is in, asked for once however often it is shown. */
  private file(hash: string): string | null {
    const info = this.doc.assets[hash];
    const extension = info && EXTENSIONS[info.mimeType];
    if (!info || !extension || !/^[0-9a-f]+$/i.test(hash)) return null;
    const path = `assets/${hash.slice(0, 16).toLowerCase()}.${extension}`;
    this.assets.set(path, { path, kind: 'FILE', hash });
    return path;
  }

  private picture(node: LayerNode, kind: 'PNG' | 'SVG', part: SitePicturePart): { path: string; reach: Insets } {
    const raw = this.options.reach(node.id, part, kind === 'SVG');
    const reach = { top: Math.ceil(raw.top), right: Math.ceil(raw.right), bottom: Math.ceil(raw.bottom), left: Math.ceil(raw.left) };
    const name = node.id.replace(/[^A-Za-z0-9_-]/g, '-');
    const path = `assets/${part === 'LOOK' ? 'box-' : 'layer-'}${name}.${kind.toLowerCase()}`;
    this.assets.set(path, kind === 'PNG' ? { path, kind, nodeId: node.id, part, reach } : { path, kind, nodeId: node.id, reach });
    return { path, reach };
  }

  /** A picture laid over a layer's box and as far beyond it as it reaches, stretching with the box. */
  private pictureTag(picture: { path: string; reach: Insets }, alt: string, under = false): string {
    const { reach } = picture;
    const place: Declarations = [
      ['position', 'absolute'],
      ['left', px(-reach.left)],
      ['top', px(-reach.top)],
      ['width', reach.left + reach.right > 0 ? `calc(100% + ${num(reach.left + reach.right)}px)` : '100%'],
      ['height', reach.top + reach.bottom > 0 ? `calc(100% + ${num(reach.top + reach.bottom)}px)` : '100%'],
      ['max-width', 'none'],
    ];
    if (under) place.push(['pointer-events', 'none']);
    return `<img class="${this.sheet.classFor(place, 'picture')}" src="${picture.path}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async">`;
  }

  private maskedPicture(mask: LayerNode, layers: NodeId[]): string {
    const raw = this.options.maskedBox(mask.id, layers);
    const box = { x: Math.floor(raw.x), y: Math.floor(raw.y), width: Math.ceil(raw.x + raw.width) - Math.floor(raw.x), height: Math.ceil(raw.y + raw.height) - Math.floor(raw.y) };
    if (box.width <= 0 || box.height <= 0) return '';
    const path = `assets/layer-${mask.id.replace(/[^A-Za-z0-9_-]/g, '-')}.png`;
    this.assets.set(path, { path, kind: 'MASKED', nodeId: mask.id, layers, box });
    const inside = layers.flatMap((id) => [id, ...getDescendantIds(this.doc, id)]).map((id) => this.doc.nodes[id]);
    if (inside.some((node) => isLayer(node) && node.reactions.length > 0)) this.note(NOTES.interactions, mask);
    const names = layers.map((id) => altText(this.doc.nodes[id] as LayerNode)).filter(Boolean);
    const cls = this.sheet.classFor([['position', 'absolute'], ['left', px(box.x)], ['top', px(box.y)], ['width', px(box.width)], ['height', px(box.height)], ['max-width', 'none']], 'picture');
    return `<img class="${cls}" src="${path}" alt="${escapeHtml(names.join(', '))}" loading="lazy" decoding="async">`;
  }

  // ---------------------------------------------------------------- links

  private pageLink(frameId: NodeId): string | null {
    const page = this.pageOf.get(frameId);
    if (!page) return null;
    return page === this.page ? '#' : sitePageFile(this.settings, page);
  }

  private anchor(id: NodeId): string {
    return `layer-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`;
  }

  /** The address of a layer: the page it is on, and where on it. */
  private layerLink(id: NodeId): string | null {
    if (this.pageOf.has(id)) return this.pageLink(id);
    let node = this.doc.nodes[id];
    if (!isLayer(node)) return null;
    while (isLayer(node) && !this.pageOf.has(node.id)) node = this.doc.nodes[node.parentId];
    const page = isLayer(node) ? this.pageOf.get(node.id) : undefined;
    if (!page) return null;
    return `${page === this.page ? '' : sitePageFile(this.settings, page)}#${this.anchor(id)}`;
  }

  private textLink(node: LayerNode, link: string): string | null {
    if (!link.startsWith('#')) return /^(https?:\/\/|mailto:|tel:)\S+$/i.test(link) ? link : null;
    const target = this.layerLink(link.slice(1));
    if (!target) this.note(NOTES.lost, node);
    return target;
  }

  /** What a click on a layer does on the website, as the attributes of a link; null when it does nothing there. */
  private linkOf(node: LayerNode): string | null {
    let found: string | null = null;
    for (const reaction of node.reactions) {
      if (reaction.trigger.type !== 'ON_CLICK' && reaction.trigger.type !== 'ON_PRESS') {
        if (reaction.actions.length > 0) this.note(NOTES.interactions, node);
        continue;
      }
      for (const action of reaction.actions) {
        let link: string | null = null;
        if (action.type === 'NAVIGATE' && action.destinationId) {
          const href = this.pageLink(action.destinationId);
          if (href === null) this.note(NOTES.lost, node);
          else link = `href="${href}"`;
        } else if (action.type === 'SCROLL_TO' && action.destinationId) {
          const href = this.layerLink(action.destinationId);
          if (href === null) this.note(NOTES.lost, node);
          else link = `href="${href}"`;
        } else if (action.type === 'OPEN_LINK') {
          const target = action.expression.trim();
          if (/^(https?:\/\/|mailto:|tel:)\S+$/i.test(target)) link = `href="${escapeHtml(target)}"${action.newTab === false ? '' : externalAttributes(target)}`;
        } else if (action.type === 'BACK') {
          this.needsBack = true;
          link = `href="${sitePageFile(this.settings, this.settings.pages[0] as SitePage)}" data-back`;
        } else this.note(NOTES.interactions, node);
        found ??= link;
      }
    }
    return found;
  }

  // ---------------------------------------------------------------- place and size

  /** Whether a frame that lays out its children is as big as they are along an axis. */
  private hugs(node: LayerNode, axis: 'x' | 'y'): boolean {
    return isFrame(node) && node.layoutMode !== 'NONE' && (axis === 'x' ? node.layoutSizingHorizontal : node.layoutSizingVertical) === 'HUG';
  }

  private ownSize(node: LayerNode, axis: 'x' | 'y'): Declarations {
    if (node.type === 'TEXT') {
      if (axis === 'x') return node.textAutoResize === 'WIDTH_AND_HEIGHT' && drawingOf(this.doc, node) === 'TEXT' ? [] : [['width', px(node.width)]];
      return node.textAutoResize !== 'NONE' && drawingOf(this.doc, node) === 'TEXT' ? [] : [['height', px(node.height)]];
    }
    if (this.hugs(node, axis) && drawingOf(this.doc, node) === 'BOX') return axis === 'x' ? [['width', 'max-content']] : [];
    return axis === 'x' ? [['width', px(node.width)]] : [['height', px(node.height)]];
  }

  /** The size limits Auto Layout keeps to. */
  private limits(node: LayerNode, inFlow: boolean): Declarations {
    if (!inFlow && !(isFrame(node) && node.layoutMode !== 'NONE')) return [];
    const out: Declarations = [];
    for (const [key, property] of [['minWidth', 'min-width'], ['maxWidth', 'max-width'], ['minHeight', 'min-height'], ['maxHeight', 'max-height']] as const) {
      const value = node[key];
      if (value !== null) out.push([property, px(value)]);
    }
    return out;
  }

  private inFlow(node: LayerNode, frame: FrameNode, index: number): Declarations {
    const out: Declarations = [];
    const across = stretchedAcross(this.doc, node);
    const upright = node.rotation === 0;
    const grid = frame.layoutMode === 'GRID';
    const main = frame.layoutMode === 'VERTICAL' ? 'y' : 'x';
    let selfAligned = false;
    for (const axis of ['x', 'y'] as const) {
      const fill = upright && (axis === 'x' ? node.layoutSizingHorizontal : node.layoutSizingVertical) === 'FILL';
      const stretched = across === (axis === 'x' ? 'horizontal' : 'vertical');
      if (grid) {
        // A stretch is written with the cell.
        if (!fill) out.push(...this.ownSize(node, axis));
      } else if (stretched || (fill && axis !== main)) {
        out.push(['align-self', 'stretch']);
        selfAligned = true;
      } else if (fill) {
        out.push(['flex', '1 1 0'], [axis === 'x' ? 'min-width' : 'min-height', '0']);
      } else out.push(...this.ownSize(node, axis));
    }
    if (grid) out.push(...withCodeOptions({ variables: false, cssUnit: 'px' }, () => gridChildCss(this.doc, node)));
    else {
      if (!out.some(([property]) => property === 'flex')) out.push(['flex-shrink', '0']);
      if (!selfAligned && frame.counterAxisAlignItems === 'STRETCH') out.push(['align-self', 'flex-start']);
    }
    // A minimum of its own wins over the zero that lets a filling layer be small.
    for (const [property, value] of this.limits(node, true)) {
      const at = out.findIndex(([known]) => known === property);
      if (at >= 0) out[at] = [property, value];
      else out.push([property, value]);
    }
    let [marginX, marginY] = [0, 0];
    if (!upright) {
      // A turned layer takes the room of the box round it.
      const r = (node.rotation * Math.PI) / 180;
      const [cos, sin] = [Math.abs(Math.cos(r)), Math.abs(Math.sin(r))];
      marginX = (node.width * cos + node.height * sin - node.width) / 2;
      marginY = (node.width * sin + node.height * cos - node.height) / 2;
    }
    // CSS has no gaps smaller than nothing: layers that overlap are pulled back.
    const pull = !grid && index > 0 && frame.itemSpacing < 0 && !spreads(frame.primaryAxisAlignItems) ? frame.itemSpacing : 0;
    if (marginX !== 0 || marginY !== 0 || pull !== 0) out.push(['margin', [marginY + (main === 'y' ? pull : 0), marginX, marginY, marginX + (main === 'x' ? pull : 0)].map(px).join(' ')]);
    return out;
  }

  /** Where a layer is in a frame that does not place it: by its constraints, as when the frame is resized in the editor. */
  private free(node: LayerNode, frame: FrameNode): Declarations {
    const out: Declarations = [];
    for (const axis of ['x', 'y'] as const) {
      const [start, size, whole] = axis === 'x' ? [node.x, node.width, frame.width] : [node.y, node.height, frame.height];
      const [near, far, extent] = axis === 'x' ? (['left', 'right', 'width'] as const) : (['top', 'bottom', 'height'] as const);
      const own = this.ownSize(node, axis);
      const fixed = own.some(([property, value]) => property === extent && value !== 'max-content');
      const constraint = axis === 'x' ? node.constraints.horizontal : node.constraints.vertical;
      if (constraint === 'STRETCH' && fixed) out.push([near, px(start)], [far, px(whole - start - size)]);
      else if (constraint === 'SCALE') out.push([near, percent(start, whole)], ...(fixed ? ([[extent, percent(size, whole)]] as Declarations) : own));
      else if (constraint === 'MAX') out.push([far, px(whole - start - size)], ...own);
      else if (constraint === 'CENTER') {
        const off = start - whole / 2;
        out.push([near, `calc(50% ${off < 0 ? '-' : '+'} ${num(Math.abs(off))}px)`], ...own);
      } else out.push([near, px(start)], ...own);
    }
    return [...out, ...this.limits(node, false)];
  }

  private inGroup(node: LayerNode, parent: Extract<Parent, { kind: 'GROUP' }>): Declarations {
    const { group } = parent;
    const x = this.ownSize(node, 'x');
    const y = this.ownSize(node, 'y');
    const out: Declarations = [];
    if (parent.growsX && group.width > 0) out.push(['left', percent(node.x, group.width)], ...(x.length > 0 ? ([['width', percent(node.width, group.width)]] as Declarations) : x));
    else out.push(['left', px(node.x)], ...x);
    if (parent.growsY && group.height > 0) out.push(['top', percent(node.y, group.height)], ...(y.length > 0 ? ([['height', percent(node.height, group.height)]] as Declarations) : y));
    else out.push(['top', px(node.y)], ...y);
    return out;
  }

  // ---------------------------------------------------------------- the look of a box

  private background(node: LayerNode): Declarations {
    const paints = node.fills.filter(shows);
    if (node.type === 'GROUP' || paints.length === 0) return [];
    const last = paints[0] as Paint;
    if (paints.length === 1 && last.type === 'SOLID') return [['background-color', color(last.color, last.opacity)]];
    const images: string[] = [];
    const positions: string[] = [];
    const sizes: string[] = [];
    const repeats: string[] = [];
    // CSS lists the topmost first.
    for (const paint of [...paints].reverse()) {
      let [image, position, size, repeat] = ['none', '0 0', 'auto', 'no-repeat'];
      if (paint.type === 'SOLID') {
        const flat = color(paint.color, paint.opacity);
        image = `linear-gradient(${flat}, ${flat})`;
      } else if (paint.type === 'GRADIENT_LINEAR') image = linearGradient(paint, node.width, node.height);
      else if (paint.type === 'IMAGE') {
        if (isVideoPaint(paint)) this.note(NOTES.video, node);
        const path = this.file(paint.imageHash);
        const info = this.doc.assets[paint.imageHash];
        if (!path || !info) continue;
        image = `url("${path}")`;
        if (paint.scaleMode === 'TILE') {
          repeat = 'repeat';
          size = `${px(Math.max(0.01, paint.tileScale) * info.width)} ${px(Math.max(0.01, paint.tileScale) * info.height)}`;
        } else if (paint.scaleMode === 'CROP') {
          const { x, y, width, height } = paint.crop;
          size = `${percent(1, width)} ${percent(1, height)}`;
          position = `${width >= 1 ? '0' : percent(x, 1 - width)} ${height >= 1 ? '0' : percent(y, 1 - height)}`;
        } else {
          size = paint.scaleMode === 'FIT' ? 'contain' : 'cover';
          position = 'center';
        }
      }
      images.push(image);
      positions.push(position);
      sizes.push(size);
      repeats.push(repeat);
    }
    if (images.length === 0) return [];
    return [['background-image', images.join(', ')], ['background-position', positions.join(', ')], ['background-size', sizes.join(', ')], ['background-repeat', repeats.join(', ')]];
  }

  private corners(node: LayerNode): number[] | null {
    if (node.type !== 'FRAME' && node.type !== 'RECTANGLE') return null;
    const radii = node.cornerRadii ?? (node.cornerRadius > 0 ? [node.cornerRadius, node.cornerRadius, node.cornerRadius, node.cornerRadius] : null);
    return radii?.some((radius) => radius > 0) ? [...radii] : null;
  }

  private radius(node: LayerNode, grow = 0): Declarations {
    if (node.type === 'ELLIPSE') return [['border-radius', '50%']];
    const radii = this.corners(node)?.map((radius) => (radius > 0 ? Math.max(0, radius + grow) : 0));
    if (!radii) return [];
    return [['border-radius', radii.every((radius) => radius === radii[0]) ? px(radii[0] as number) : radii.map(px).join(' ')]];
  }

  /**
   * A stroke, which takes no room in CSS either. On the canvas it is painted
   * over the layers in the frame, so there it is an overlay; that overlay is
   * cut off where the frame cuts off its contents, so a stroke that reaches
   * out of such a frame is an outline as well.
   */
  private stroke(node: LayerNode, holds: boolean, clips: boolean): { own: Declarations; overlay: Declarations } {
    const paint = strokesShown(node)[0];
    if (!paint || paint.type !== 'SOLID') return { own: [], overlay: [] };
    const tone = color(paint.color, paint.opacity);
    const outside = node.strokeAlign === 'INSIDE' ? 0 : node.strokeAlign === 'CENTER' ? 0.5 : 1;
    const over = (sides: [number, number, number, number], part: number): Declarations => [
      ['content', '""'],
      ['position', 'absolute'],
      ['inset', sides.map((side) => px(-side * part)).join(' ')],
      ['border', `0 solid ${tone}`],
      ['border-width', sides.map(px).join(' ')],
      ...this.radius(node, part * Math.max(...sides)),
      ['pointer-events', 'none'],
    ];
    const sides = node.strokeSides;
    if (sides && (node.type === 'FRAME' || node.type === 'RECTANGLE')) return { own: [], overlay: over([sides.top, sides.right, sides.bottom, sides.left], clips ? 0 : outside).filter(([property]) => property !== 'border-radius') };
    const weight = node.strokeWeight;
    const outline: Declarations = [['outline', `${px(weight)} solid ${tone}`], ['outline-offset', px(-weight * (1 - outside))]];
    if (!holds) return { own: outline, overlay: [] };
    const all: [number, number, number, number] = [weight, weight, weight, weight];
    if (!clips || outside === 0) return { own: [], overlay: over(all, outside) };
    const half = weight / 2;
    return { own: outline, overlay: outside === 0.5 && paint.opacity >= 1 ? over([half, half, half, half], 0) : [] };
  }

  private effects(node: LayerNode, drawing: Drawing, baked: boolean): Declarations {
    const out: Declarations = [];
    const boxShadows: string[] = [];
    const filters: string[] = [];
    let behind = 0;
    const opaque = node.fills.some((paint) => shows(paint) && ((paint.type === 'SOLID' && paint.opacity >= 1) || paint.type === 'IMAGE'));
    const clipsAll = !hasVisibleChildren(this.doc, node) || (isFrame(node) && node.clipsContent);
    const castByBox = drawing === 'BOX' && opaque && clipsAll;
    const shadowCss = (shadow: ShadowEffect): string => `${px(shadow.offsetX)} ${px(shadow.offsetY)} ${px(shadow.blur)}`;
    for (const effect of visibleEffects(node)) {
      if (effect.type === 'DROP_SHADOW') {
        const tone = color(effect.color, effect.opacity);
        if (castByBox || (drawing === 'BOX' && effect.spread !== 0)) boxShadows.push(`${shadowCss(effect)} ${px(effect.spread)} ${tone}`);
        else filters.push(`drop-shadow(${shadowCss(effect)} ${tone})`);
      } else if (effect.type === 'INNER_SHADOW') {
        if (drawing === 'BOX' && !baked) boxShadows.push(`inset ${shadowCss(effect)} ${px(effect.spread)} ${color(effect.color, effect.opacity)}`);
      } else if (effect.type === 'LAYER_BLUR') {
        if (effect.blurType === 'PROGRESSIVE') this.note(NOTES.effects, node);
        else if (effect.radius > 0) filters.push(`blur(${px(effect.radius)})`);
      } else if (effect.type === 'BACKGROUND_BLUR' || effect.type === 'GLASS') {
        if (drawing !== 'BOX') {
          this.note(NOTES.behind, node);
          continue;
        }
        const progressive = effect.type === 'BACKGROUND_BLUR' && effect.blurType === 'PROGRESSIVE';
        behind += progressive ? Math.max(effect.radius, effect.startRadius) : effect.radius;
        if (effect.type === 'GLASS') this.note(NOTES.glass, node);
        else if (progressive) this.note(NOTES.fade, node);
      } else this.note(NOTES.effects, node);
    }
    // The first shadow in CSS is on top; the last is in the design.
    if (boxShadows.length > 0) out.push(['box-shadow', boxShadows.reverse().join(', ')]);
    if (filters.length > 0) out.push(['filter', filters.join(' ')]);
    if (behind > 0) out.push(['-webkit-backdrop-filter', `blur(${px(behind)})`], ['backdrop-filter', `blur(${px(behind)})`]);
    return out;
  }

  /** Turn, opacity and blending: the same for every layer. */
  private common(node: LayerNode, root: boolean, drawing: Drawing = 'BOX'): Declarations {
    const out: Declarations = [];
    const turns: string[] = [];
    if (!root && round360(node.rotation) !== 0) turns.push(`rotate(${num(node.rotation, 3)}deg)`);
    if (drawing === 'TEXT' && node.type === 'TEXT' && (node.flipX || node.flipY)) turns.push(`scale(${node.flipX ? -1 : 1}, ${node.flipY ? -1 : 1})`);
    if (turns.length > 0) out.push(['transform', turns.join(' ')]);
    if (node.opacity < 1) out.push(['opacity', num(node.opacity, 3)]);
    if (node.blendMode !== 'NORMAL' && !root) out.push(['mix-blend-mode', blendCss(node.blendMode)]);
    return out;
  }

  // ---------------------------------------------------------------- frames

  private layout(frame: FrameNode): Declarations {
    const out: Declarations = [];
    if (frame.layoutMode === 'NONE') return out;
    const inset = strokeInsets(frame);
    if (frame.layoutMode === 'GRID') {
      // A flexible track shares the room that is left whatever is in it.
      const template = (tracks: ReturnType<typeof gridColumns>): string => tracks.map((track) => (track.type === 'FLEX' && track.min === undefined && track.max === undefined ? `minmax(0, ${num(track.value)}fr)` : gridTrackCss(track))).join(' ');
      out.push(['display', 'grid'], ['grid-template-columns', template(gridColumns(frame))], ['grid-template-rows', template(gridRows(frame))], ['grid-auto-rows', 'auto'], ['gap', `${px(frame.counterAxisSpacing)} ${px(frame.itemSpacing)}`], ['justify-items', 'start'], ['align-items', 'start']);
    } else {
      const row = frame.layoutMode === 'HORIZONTAL';
      const flat = { MIN: 'flex-start', CENTER: 'center', MAX: 'flex-end', SPACE_BETWEEN: 'space-between', SPACE_EVENLY: 'space-evenly', SPACE_AROUND: 'space-around' } as const;
      const align = { MIN: 'flex-start', CENTER: 'center', MAX: 'flex-end', STRETCH: 'stretch', BASELINE: row ? 'baseline' : 'flex-start' }[frame.counterAxisAlignItems];
      out.push(['display', 'flex'], ['flex-direction', row ? 'row' : 'column'], ['justify-content', flat[frame.primaryAxisAlignItems]], ['align-items', align]);
      const between = spreads(frame.primaryAxisAlignItems) ? 0 : Math.max(0, frame.itemSpacing);
      if (frame.layoutWrap === 'WRAP') {
        out.push(['flex-wrap', 'wrap']);
        // Lines are as tall as what is in them, and packed where the layers would be.
        const packed = { MIN: 'flex-start', CENTER: 'center', MAX: 'flex-end', STRETCH: 'stretch', BASELINE: 'flex-start' }[frame.counterAxisAlignItems];
        out.push(['align-content', frame.counterAxisAlignContent === 'AUTO' ? packed : flat[frame.counterAxisAlignContent]]);
        const lines = frame.counterAxisAlignContent === 'AUTO' ? Math.max(0, frame.counterAxisSpacing) : 0;
        if (between > 0 || lines > 0) out.push(['gap', row ? `${px(lines)} ${px(between)}` : `${px(between)} ${px(lines)}`]);
      } else if (between > 0) out.push(['gap', px(between)]);
    }
    const padding = [frame.paddingTop + inset.top, frame.paddingRight + inset.right, frame.paddingBottom + inset.bottom, frame.paddingLeft + inset.left];
    if (padding.some((side) => side !== 0)) out.push(['padding', padding.map(px).join(' ')]);
    return out;
  }

  /** The layers in a frame or group: in the order they are read in, with where each is painted when that is another. */
  private children(node: LayerNode, parent: Parent, inLink: boolean): { html: string[]; painted: number } {
    const shown = (id: NodeId): LayerNode | null => {
      const child = this.doc.nodes[id];
      return isLayer(child) && child.visible && child.opacity > 0 && child.type !== 'SLICE' ? child : null;
    };
    // A layer that is there but clear still takes its place in a layout.
    const holds = (id: NodeId): boolean => {
      const child = this.doc.nodes[id];
      return isLayer(child) && child.visible && child.type !== 'SLICE' && (child.opacity > 0 || (parent.kind === 'FLOW' && child.layoutPositioning === 'AUTO'));
    };
    const ids = getChildIds(this.doc, node.id).filter(holds);
    const painted = paintOrderChildIds(this.doc, node.id).filter(holds);
    let order = [...ids];
    if (isFrame(node) && node.layoutMode !== 'NONE' && node.itemsReversed) {
      const placed = (id: NodeId): boolean => (this.doc.nodes[id] as LayerNode).layoutPositioning === 'AUTO';
      order = [...ids.filter(placed).reverse(), ...ids.filter((id) => !placed(id))];
    }
    // A mask, with what is above it up to the next one, is one picture where the mask is.
    const masked = new Map<NodeId, NodeId[]>();
    let mask: NodeId[] | null = null;
    for (const id of ids) {
      if (isShownMask(this.doc.nodes[id])) masked.set(id, (mask = []));
      else mask?.push(id);
    }
    const covered = new Set([...masked.values()].flat());
    const restacked = order.some((id, index) => id !== painted[index]);
    let flowIndex = 0;
    const html: string[] = [];
    for (const id of order) {
      const child = this.doc.nodes[id] as LayerNode;
      if (covered.has(id)) continue;
      const under = masked.get(id);
      if (under) {
        if (under.length > 0) html.push(this.maskedPicture(child, under));
        continue;
      }
      const flows = parent.kind === 'FLOW' && child.layoutPositioning === 'AUTO';
      const place: Parent = parent.kind === 'FLOW' && !flows ? { ...parent, kind: 'FREE' } : parent;
      html.push(...this.layer(child, place, flows ? flowIndex : 0, restacked ? painted.indexOf(id) + 1 : 0, inLink, shown(id) === null));
      if (flows) flowIndex++;
    }
    return { html, painted: restacked ? painted.length : 0 };
  }

  /** The classes of an element; `after` is drawn over it. */
  private cls(node: LayerNode, declarations: Declarations, after: Declarations = []): string {
    return ` class="${this.sheet.classFor(declarations, node.name || TYPE_LABELS[node.type], after)}"`;
  }

  layer(node: LayerNode, parent: Parent, index: number, z: number, linked: boolean, clear = false): string[] {
    const root = parent.kind === 'ROOT';
    // The frame a page is made from is always its box, whatever is in it.
    const drawing = root ? 'BOX' : drawingOf(this.doc, node);
    const place: Declarations = [];
    const scrolling = parent.kind === 'FLOW' || parent.kind === 'FREE' ? node.scrollBehavior : 'SCROLLS';
    let pinned: Declarations | null = null;
    if (!root) {
      if (parent.kind === 'FLOW') {
        const sticks = scrolling !== 'SCROLLS' && (parent.top || parent.frame.overflow !== 'NONE');
        place.push(['position', sticks ? 'sticky' : 'relative']);
        // A layer that stays put starts where it is and is held there; one that sticks travels to the edge first.
        if (sticks) place.push(['top', scrolling === 'FIXED' ? px(node.y) : '0']);
        place.push(...this.inFlow(node, parent.frame, index));
      } else {
        const spot = parent.kind === 'GROUP' ? this.inGroup(node, parent) : this.free(node, parent.frame);
        const fixed = parent.kind === 'FREE' && parent.top && scrolling === 'FIXED';
        if (parent.kind === 'FREE' && parent.top && scrolling === 'STICKY') {
          // Sticking needs room to travel: a clear strip from where the layer is to the end of the frame.
          pinned = [['position', 'absolute'], ...spot.filter(([property]) => !['height', 'bottom'].includes(property)), ['bottom', '0'], ['pointer-events', 'none']];
          if (!pinned.some(([property]) => property === 'top')) pinned.push(['top', px(node.y)]);
          place.push(['position', 'sticky'], ['top', '0'], ['pointer-events', 'auto'], ...this.ownSize(node, 'y'));
        } else place.push(['position', fixed ? 'fixed' : 'absolute'], ...(fixed ? this.fixedPlace(spot, parent.frame) : spot));
      }
    }
    if (z > 0) (pinned ?? place).push(['z-index', String(z)]);
    if (clear) return [`<div${this.cls(node, place)}></div>`];

    // Links: one inside another cannot be.
    const link = this.linkOf(node);
    const href = link && !linked ? link : null;
    if (link && linked) this.note(NOTES.nested, node);
    const inLink = linked || href !== null;
    if (isFrame(node) && node.motion && node.motion.tracks.length > 0) this.note(NOTES.motion, node);
    const attributes = `${this.targets.has(node.id) ? ` id="${this.anchor(node.id)}"` : ''}${href ? ` ${href}` : ''}`;
    const wrap = (lines: string[]): string[] => (pinned ? [`<div${this.cls(node, pinned)}>`, ...lines, '</div>'] : lines);
    const element = (declarations: Declarations, inner: string[], after: Declarations = [], extra = '', tag = 'div'): string[] => {
      const name = href ? 'a' : tag;
      if (name === 'a' && !declarations.some(([property]) => property === 'display')) declarations.push(['display', 'block']);
      const open = `<${name}${this.cls(node, declarations, after)}${attributes}${extra}>`;
      if (inner.length <= 1) return wrap([`${open}${inner[0] ?? ''}</${name}>`]);
      return wrap([open, ...inner.map((line) => `  ${line}`), `</${name}>`]);
    };

    if (drawing === 'TEXT' && node.type === 'TEXT') return this.text(node, place, inLink, element);
    if (drawing === 'PNG' || drawing === 'SVG') {
      if (node.type === 'TEXT') this.note(NOTES.text, node);
      if ([node.id, ...getDescendantIds(this.doc, node.id)].some((id) => codeOf(this.doc.nodes[id]))) this.note(NOTES.code, node);
      if (isFrame(node) && getDescendantIds(this.doc, node.id).some((id) => (this.doc.nodes[id] as LayerNode).reactions.length > 0)) this.note(NOTES.interactions, node);
      const picture = this.picture(node, drawing, 'WHOLE');
      // A PNG has the layer's effects in it already.
      const effects = drawing === 'SVG' ? this.effects(node, drawing, false) : [];
      if (drawing === 'PNG' && visibleEffects(node).some((effect) => effect.type === 'BACKGROUND_BLUR' || effect.type === 'GLASS')) this.note(NOTES.behind, node);
      return element([...place, ...this.common(node, root, drawing), ...effects], [this.pictureTag(picture, altText(node))]);
    }
    return this.box(node, parent, place, inLink, element);
  }

  /** Where a layer that stays put while the page scrolls is in the window. A frame of a fixed width is in the middle of it. */
  private fixedPlace(spot: Declarations, frame: FrameNode): Declarations {
    if (isFluid(this.doc, frame)) return spot;
    return spot.map(([property, value]): [string, string] => {
      if (property === 'left' || property === 'right') return [property, `calc(50% - ${num(frame.width / 2)}px + ${value === '0' ? '0px' : value})`];
      return [property, value];
    });
  }

  private text(node: Extract<LayerNode, { type: 'TEXT' }>, place: Declarations, inLink: boolean, element: (declarations: Declarations, inner: string[], after?: Declarations, extra?: string, tag?: string) => string[]): string[] {
    for (const style of textFonts(node)) this.fonts.set(`${style.family}|${style.weight}|${style.italic}`, style);
    const text = textHtml(node, this.sheet, this.options.measurer, inLink ? null : (link) => this.textLink(node, link), node.name);
    const limits: Declarations = [];
    let html = text.html;
    let blocks = text.blocks;
    const maxLines = node.maxLines ?? null;
    const layout = layoutText(node, this.options.measurer);
    if ((node.textTruncation ?? 'DISABLED') === 'ENDING') {
      // As many lines as the design shows, the last one ending in dots.
      const lines = node.textAutoResize === 'NONE' ? layout.lines.length : maxLines;
      if (lines !== null) {
        const cut = this.sheet.classFor([['display', '-webkit-box'], ['-webkit-box-orient', 'vertical'], ['-webkit-line-clamp', String(Math.max(1, lines))], ['overflow', 'hidden']], 'cut-off');
        html = `<div class="${cut}">${html}</div>`;
        blocks = true;
      }
    } else if (maxLines !== null) limits.push(['max-height', px(layout.height)], ['overflow', 'hidden']);
    const effects = this.effects(node, 'TEXT', false);
    return element([...place, ...text.declarations, ...limits, ...this.common(node, false, 'TEXT'), ...effects], [html], [], node.language ? ` lang="${escapeHtml(node.language)}"` : '', blocks ? 'div' : 'p');
  }

  private box(node: LayerNode, parent: Parent, place: Declarations, inLink: boolean, element: (declarations: Declarations, inner: string[], after?: Declarations, extra?: string) => string[]): string[] {
    const root = parent.kind === 'ROOT';
    const holds = hasVisibleChildren(this.doc, node);
    const frame = isFrame(node) ? node : null;
    const clips = frame !== null && frame.clipsContent && holds;
    const video = videoFillOf(node);
    const code = codeOf(node);
    const baked = !video && !code && node.type !== 'GROUP' && !cssLook(node);
    const declarations: Declarations = [...place, ...this.common(node, root), ...(frame ? this.layout(frame) : [])];
    if (smoothed(node) && !baked) this.note(NOTES.corners, node);
    const inner: string[] = [];
    const single = node.fills.filter(shows);
    const only = single.length === 1 ? (single[0] as Paint) : null;
    const insetShadow = visibleEffects(node).some((effect) => effect.type === 'INNER_SHADOW');
    declarations.push(...this.radius(node));
    if (video) {
      const tag = this.videoTag(node, video);
      if (tag) inner.push(tag);
    } else if (code) inner.push(this.codeTag(node, code));
    else if (baked) inner.push(this.pictureTag(this.picture(node, 'PNG', 'LOOK'), holds ? '' : altText(node), true));
    else if (!holds && !insetShadow && node.type !== 'GROUP' && only?.type === 'IMAGE' && (only.scaleMode === 'FILL' || only.scaleMode === 'FIT')) {
      // A picture on its own is an image: it can be saved, and read out.
      const path = this.file(only.imageHash);
      if (path) inner.push(`<img class="${this.sheet.classFor([['position', 'absolute'], ['inset', '0'], ['width', '100%'], ['height', '100%'], ['object-fit', only.scaleMode === 'FIT' ? 'contain' : 'cover'], ['border-radius', 'inherit']], 'image')}" src="${path}" alt="${escapeHtml(altText(node))}" loading="lazy" decoding="async">`);
    } else declarations.push(...this.background(node));
    const stroke = baked ? { own: [], overlay: [] } : this.stroke(node, holds || inner.length > 0, clips);
    declarations.push(...stroke.own, ...this.effects(node, 'BOX', baked));

    if (holds) {
      let within: Parent;
      if (frame) within = { kind: frame.layoutMode === 'NONE' ? 'FREE' : 'FLOW', frame, top: root };
      else {
        const grows = (axis: 'x' | 'y'): boolean => {
          if (parent.kind === 'GROUP') return axis === 'x' ? parent.growsX : parent.growsY;
          if (parent.kind !== 'FREE') return false;
          const constraint = axis === 'x' ? node.constraints.horizontal : node.constraints.vertical;
          return constraint === 'STRETCH' || constraint === 'SCALE';
        };
        within = { kind: 'GROUP', group: node, growsX: grows('x'), growsY: grows('y') };
      }
      const children = this.children(node, within, inLink);
      inner.push(...children.html);
      if (children.painted > 0) {
        declarations.push(['isolation', 'isolate']);
        if (stroke.overlay.length > 0) stroke.overlay.push(['z-index', String(children.painted + 1)]);
      }
    }
    if (frame && clips && !root) {
      const scroll = { NONE: 'hidden', HORIZONTAL: 'auto hidden', VERTICAL: 'hidden auto', BOTH: 'auto' }[frame.overflow];
      declarations.push(['overflow', scroll]);
    }
    if (root && frame) {
      declarations.push(...this.rootSize(frame));
      // Cut off without becoming something that scrolls, so that what sticks still can.
      if (frame.clipsContent) declarations.push(['overflow', 'clip']);
    }
    return element(declarations, inner, stroke.overlay);
  }

  /** A code layer runs for visitors as it does in the editor: in a frame with an origin of its own and no network. */
  private codeTag(node: LayerNode, code: LayerCode): string {
    const cls = this.sheet.classFor([['position', 'absolute'], ['inset', '0'], ['width', '100%'], ['height', '100%'], ['border', '0'], ['border-radius', 'inherit'], ['background', '#ffffff']], 'code');
    return `<iframe class="${cls}" title="${escapeHtml(altText(node) || node.name || 'Code')}" sandbox="${CODE_SANDBOX}" loading="lazy" srcdoc="${escapeHtml(codeDocument(code))}"></iframe>`;
  }

  private videoTag(node: LayerNode, paint: NonNullable<ReturnType<typeof videoFillOf>>): string | null {
    const source = this.file(paint.video.hash);
    const poster = this.file(paint.imageHash);
    if (!source) return poster ? `<img class="${this.sheet.classFor([['position', 'absolute'], ['inset', '0'], ['width', '100%'], ['height', '100%'], ['object-fit', 'cover'], ['border-radius', 'inherit']], 'image')}" src="${poster}" alt="${escapeHtml(altText(node))}">` : null;
    const cls = this.sheet.classFor([['position', 'absolute'], ['inset', '0'], ['width', '100%'], ['height', '100%'], ['object-fit', paint.scaleMode === 'FIT' ? 'contain' : 'cover'], ['border-radius', 'inherit']], 'image');
    // Browsers only start a video by itself when it is silent.
    const flags = [paint.video.autoplay ? 'autoplay' : '', paint.video.loop ? 'loop' : '', paint.video.muted || (paint.video.autoplay && !paint.video.controls) ? 'muted' : '', 'playsinline', paint.video.controls || !paint.video.autoplay ? 'controls' : ''].filter(Boolean).join(' ');
    return `<video class="${cls}" src="${source}"${poster ? ` poster="${poster}"` : ''} ${flags}${altText(node) ? ` aria-label="${escapeHtml(altText(node))}"` : ''}></video>`;
  }

  // ---------------------------------------------------------------- pages

  /** How wide and tall the frame a page is made from is in the window. */
  private rootSize(frame: FrameNode): Declarations {
    const out: Declarations = [['position', 'relative']];
    const fluid = isFluid(this.doc, frame);
    out.push(...(fluid ? ([['width', '100%']] as Declarations) : ([['width', px(frame.width)], ['margin', '0 auto']] as Declarations)));
    let height = frame.height;
    if (frame.layoutMode === 'NONE' && frame.overflow !== 'NONE') {
      // A screen that scrolls in the prototype is as long as what is on it.
      for (const id of getChildIds(this.doc, frame.id)) {
        const child = this.doc.nodes[id];
        if (isLayer(child) && child.visible && child.type !== 'SLICE') height = Math.max(height, child.y + child.height);
      }
    }
    if (frame.layoutMode === 'NONE') out.push(['height', px(height)]);
    else if (!this.hugs(frame, 'y')) out.push(['min-height', px(height)]);
    return out;
  }

  /** The name of the page as search results and tabs show it. */
  private titleOf(page: SitePage): string {
    const site = this.settings.title.trim();
    const own = page.title.trim();
    if (page === this.settings.pages[0]) return site || own || 'Home';
    if (!own) return site || page.path;
    return site ? `${own} – ${site}` : own;
  }

  write(page: SitePage): string {
    this.page = page;
    this.needsBack = false;
    const frames = framesOfSitePage(this.doc, this.pageId, page);
    const body: string[] = [];
    frames.forEach((frame, index) => {
      const before = frames[index - 1];
      const after = frames[index + 1];
      // Each frame is for windows about as wide as it is: it takes over half-way from the one before.
      const from = before ? Math.round((before.width + frame.width) / 2) : 0;
      const to = after ? Math.round((frame.width + after.width) / 2) : 0;
      const classes = ['screen'];
      const backdrop = [...frame.fills].reverse().find((paint) => shows(paint) && paint.type === 'SOLID' && paint.opacity >= 1);
      const ground = this.sheet.classFor([['background-color', backdrop?.type === 'SOLID' ? color(backdrop.color) : '#ffffff']], 'ground');
      classes.push(ground);
      if (from > 0) classes.push(this.only(`from-${from}`, `(max-width: ${from - 0.02}px)`));
      if (to > 0) classes.push(this.only(`to-${to}`, `(min-width: ${to}px)`));
      body.push(`<div class="${classes.join(' ')}">`, ...this.layer(frame, { kind: 'ROOT' }, 0, 0, false).map((line) => `  ${line}`), '</div>');
    });
    const smallest = frames[0];
    // A page only designed wide and for one width is shown whole on a phone, as desktop pages are.
    const viewport = smallest && !isFluid(this.doc, smallest) && smallest.width > 600 ? `width=${Math.round(smallest.width)}` : 'width=device-width, initial-scale=1';
    const title = escapeHtml(this.titleOf(page));
    const description = escapeHtml((page.description?.trim() || this.settings.description.trim()).replace(/\s+/g, ' '));
    const head = [
      '<meta charset="utf-8">',
      `<meta name="viewport" content="${viewport}">`,
      `<title>${title}</title>`,
      ...(description ? [`<meta name="description" content="${description}">`] : []),
      `<meta property="og:title" content="${title}">`,
      ...(description ? [`<meta property="og:description" content="${description}">`] : []),
      '<meta property="og:type" content="website">',
      '<meta name="generator" content="Evora">',
      '<link rel="icon" href="data:,">',
      '<link rel="stylesheet" href="style.css">',
    ];
    const script = this.needsBack ? ["<script>addEventListener('click', function (event) { var link = event.target.closest && event.target.closest('[data-back]'); if (link && history.length > 1) { event.preventDefault(); history.back(); } });</script>"] : [];
    return ['<!DOCTYPE html>', `<html lang="${escapeHtml(this.settings.language)}">`, '<head>', ...head.map((line) => `  ${line}`), '</head>', '<body>', ...body, ...script, '</body>', '</html>', ''].join('\n');
  }

  private readonly widths = new Set<string>();

  /** A class that hides a frame in windows that another one is for. */
  private only(name: string, query: string): string {
    if (!this.widths.has(name)) {
      this.widths.add(name);
      this.sheet.reserve(name);
      this.sheet.add(`@media ${query} {\n  .${name} {\n    display: none;\n  }\n}`);
    }
    return name;
  }
}

/** Whether a frame follows the width of the window: it lays out its layers, or some of them are tied to its other edge. */
export function isFluid(doc: Document, frame: FrameNode): boolean {
  if (frame.layoutMode !== 'NONE') return true;
  return getChildIds(doc, frame.id).some((id) => {
    const child = doc.nodes[id];
    return isLayer(child) && child.visible && child.type !== 'SLICE' && child.constraints.horizontal !== 'MIN';
  });
}

const BASE_CSS = `*, *::before, *::after {
  box-sizing: border-box;
}

html {
  scroll-behavior: smooth;
  -webkit-text-size-adjust: 100%;
  text-size-adjust: 100%;
}

body, p {
  margin: 0;
}

a {
  color: inherit;
  text-decoration: none;
}

.screen {
  position: relative;
  min-height: 100vh;
  overflow-x: clip;
}

@media (prefers-reduced-motion: reduce) {
  html {
    scroll-behavior: auto;
  }
}`;

/** Writes the website of a page of the design. */
export function buildSite(doc: Document, pageId: NodeId, settings: SiteSettings, options: SiteOptions): SiteSource {
  const writer = new SiteWriter(doc, pageId, settings, options);
  writer.sheet.add(BASE_CSS);
  const pages = settings.pages.map((page) => ({ path: sitePageFile(settings, page), html: writer.write(page) }));
  return { pages, css: writer.sheet.toString(), assets: [...writer.assets.values()], fonts: [...writer.fonts.values()], notes: writer.allNotes() };
}
