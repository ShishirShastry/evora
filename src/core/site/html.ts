import { isInstance, setOf } from '../components/instances';
import { withCodeOptions } from '../dev/options';
import { gridChildCss } from '../dev/gridCode';
import { CODE_SANDBOX, codeDocument, codeOf } from '../code/codeLayer';
import { codePropsOf } from '../code/reactLayer';
import { videoFillOf } from '../dev/mediaCode';
import { isFrame, isLayer, type Document, type FrameNode, type ImagePaint, type LayerCode, type LayerNode, type NodeId, type Paint, type Reaction, type ShadowEffect, type Transition } from '../document/schema';
import type { Motion, MotionTrack } from '../document/motionTypes';
import { TYPE_LABELS } from '../document/factory';
import { altText, headingLevels, reactionsOfLayer, type HeadingLevel } from '../scene/reading';
import { stretchedAcross } from '../layout/autoLayout';
import { restoreLayout } from '../layout/restore';
import { swapInstances } from '../ops/components';
import { directionVector } from '../prototype/stage';
import { gridColumns, gridRows } from '../layout/grid';
import { spreads } from '../layout/flow';
import { gridTrackCss } from '../ops/gridLayout';
import { strokeInsets, type Insets } from '../layout/strokeInset';
import { paintOrderChildIds } from '../layout/stacking';
import { isVideoPaint } from '../media/media';
import type { Rect } from '../math/geometry';
import { getChildIds, getDescendantIds } from '../scene/tree';
import { layoutText, type TextMeasurer } from '../text/layout';
import { blendCss, color, escapeHtml, linearGradient, num, percent, px, StyleSheet, type Declarations, type SheetState } from './css';
import { canRepeat, documentFor, type SiteCollection, type SiteItem } from './collections';
import { evenBlurOf } from '../prototype/motion';
import { delayedTrack, isSplitProperty, lastRank, localOffset, splitDelay, splitOf } from '../prototype/textSplit';
import { motionKeyframes, transitionCss } from './motion';
import { SITE_SCRIPT, scriptPolicy } from './script';
import { framesOfSitePage, itemFile, sitePageFile, templateOf, type SitePage, type SiteSettings } from './settings';
import { externalAttributes, textFonts, textHtml, writableText, type TextSplitHtml } from './text';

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
  | (SiteDrawing & {
      /** The design it is drawn from, when that is not the one the site is made of: a layer in another variant, or showing an item. */
      doc?: Document;
    });

type SiteDrawing =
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
  /** Each with the page of the settings it is from: a template is written once for each item. */
  pages: { path: string; title: string; page: SitePage; html: string }[];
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
  reach(nodeId: NodeId, part: SitePicturePart, vector: boolean, doc: Document): Insets;
  /** What a mask with the layers it covers can show, in the space of the layer they are in. */
  maskedBox(maskId: NodeId, layers: readonly NodeId[], doc: Document): Rect;
  /** The script React layers run on (`ReactRun`), when there are any. */
  reactScript?: string;
}

const NOTES = {
  interactions: 'On the website, clicks open pages, addresses and overlays, scroll to a layer or go back, and instances change to another variant while hovered or pressed. Other interactions were left out.',
  nested: 'A link inside another link was left out: on a web page only the outer one can work.',
  lost: 'A link to a frame that is not in the website was left out.',
  motion: 'An animation that only starts on an interaction, or of a layer that is part of a picture, was left out; the layer is still.',
  split: 'A text that is animated by letter, word or line is animated as a whole on the website where it is a picture or is cut short.',
  lines: 'A text that is animated line by line has the design’s lines on every screen.',
  sound: 'The sound on a timeline was left out: a website plays its animations without it.',
  moving: 'The colour or corners of a layer drawn as a picture are not animated on the website.',
  list: 'A layer is repeated for the items of a collection only in a frame with Auto Layout (a row or a column).',
  empty: 'A link to the pages of a collection was left out, as it has no items.',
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
  /** One of the looks of a layer that changes while it is hovered or pressed, in an element that has its place. */
  | { kind: 'STATE'; fillX: boolean; fillY: boolean; rest: boolean }
  | { kind: 'OVERLAY' }
  /** In a group, whose layers grow with it in the directions it can grow. */
  | { kind: 'GROUP'; group: LayerNode; growsX: boolean; growsY: boolean };

const round360 = (value: number): number => ((value % 360) + 360) % 360;

const reactionsOf = reactionsOfLayer;

class SiteWriter {
  readonly sheet = new StyleSheet();
  readonly assets = new Map<string, SiteAsset>();
  /** The texts of the page being written that are headings. */
  private headings = new Map<NodeId, HeadingLevel>();
  private readonly notes = new Map<string, Set<string>>();
  readonly fonts = new Map<string, SiteFont>();
  /** The site page each frame is on. */
  private readonly pageOf = new Map<NodeId, SitePage>();
  /** Layers something links to, which get an id of their own. */
  private readonly targets = new Set<NodeId>();
  private page: SitePage;
  private needsScript = false;
  /** The design as it is now being written: with a layer in another variant, or showing an item. */
  private doc: Document;
  /** What such a design adds to the names of the pictures drawn from it. */
  private suffix = '';
  /** The item being written for, on a page or in a list. */
  private item: { collection: SiteCollection; item: SiteItem } | null = null;
  /** Layers whose hovered and pressed looks are being written already. */
  private readonly inStates = new Set<NodeId>();
  /** A layer whose link is known: one that looks different while it is hovered has the same link in all its looks. */
  private given: { layer: NodeId; link: string | null; bare: boolean } | null = null;
  /** The overlay being written, and those this page opens. */
  private overlay: NodeId | null = null;
  private overlays = new Map<NodeId, Transition>();
  /** The timelines the layers in the site move by. */
  /** Texts written in the parts they are animated by. */
  private readonly byPart = new Set<NodeId>();
  private readonly moving = new Map<NodeId, { frame: NodeId; motion: Motion; tracks: MotionTrack[] }>();
  private readonly moved = new Map<string, string>();
  private readonly movedLayers = new Set<NodeId>();
  private readonly groups = new Map<string, string>();

  constructor(
    private readonly design: Document,
    private readonly pageId: NodeId,
    private readonly settings: SiteSettings,
    private readonly options: SiteOptions,
  ) {
    const doc = design;
    this.doc = design;
    this.page = settings.pages[0] as SitePage;
    for (const name of ['screen', 'js', 'seen', 'moves', 'states', 'has-hover', 'has-press', 'state-rest', 'state-hover', 'state-press', 'overlay']) this.sheet.reserve(name);
    for (const page of settings.pages) for (const frame of framesOfSitePage(doc, pageId, page)) this.pageOf.set(frame.id, page);
    const roots = new Set(this.pageOf.keys());
    // Overlays are added while they are gone through: one can open another.
    for (const frameId of roots) {
      for (const id of [frameId, ...getDescendantIds(doc, frameId)]) {
        const node = doc.nodes[id];
        if (!isLayer(node)) continue;
        if (isFrame(node) && (node.motion?.sounds ?? []).length > 0) this.note(NOTES.sound, node);
        if (isFrame(node) && node.motion && node.motion.trigger !== 'NONE') {
          for (const track of node.motion.tracks) {
            if (track.keyframes.length === 0) continue;
            const known = this.moving.get(track.nodeId);
            // A layer moves by one timeline: that of the frame nearest to it.
            if (known && known.frame === id) known.tracks.push(track);
            else this.moving.set(track.nodeId, { frame: id, motion: node.motion, tracks: [track] });
          }
        }
        for (const reaction of reactionsOf(doc, node)) {
          for (const action of reaction.actions) {
            if (action.type === 'SCROLL_TO' && action.destinationId) this.targets.add(action.destinationId);
            if ((action.type === 'OPEN_OVERLAY' || action.type === 'SWAP_OVERLAY') && action.destinationId && isFrame(doc.nodes[action.destinationId])) roots.add(action.destinationId);
          }
        }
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

  /** The design a picture is drawn from, when it is not the site's own. */
  private drawnFrom(): { doc?: Document } {
    return this.doc === this.design ? {} : { doc: this.doc };
  }

  private picture(node: LayerNode, kind: 'PNG' | 'SVG', part: SitePicturePart): { path: string; reach: Insets } {
    const raw = this.options.reach(node.id, part, kind === 'SVG', this.doc);
    const reach = { top: Math.ceil(raw.top), right: Math.ceil(raw.right), bottom: Math.ceil(raw.bottom), left: Math.ceil(raw.left) };
    const name = node.id.replace(/[^A-Za-z0-9_-]/g, '-');
    const path = `assets/${part === 'LOOK' ? 'box-' : 'layer-'}${name}${this.suffix}.${kind.toLowerCase()}`;
    this.assets.set(path, kind === 'PNG' ? { path, kind, nodeId: node.id, part, reach, ...this.drawnFrom() } : { path, kind, nodeId: node.id, reach, ...this.drawnFrom() });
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
    const raw = this.options.maskedBox(mask.id, layers, this.doc);
    const box = { x: Math.floor(raw.x), y: Math.floor(raw.y), width: Math.ceil(raw.x + raw.width) - Math.floor(raw.x), height: Math.ceil(raw.y + raw.height) - Math.floor(raw.y) };
    if (box.width <= 0 || box.height <= 0) return '';
    const path = `assets/layer-${mask.id.replace(/[^A-Za-z0-9_-]/g, '-')}${this.suffix}.png`;
    this.assets.set(path, { path, kind: 'MASKED', nodeId: mask.id, layers, box, ...this.drawnFrom() });
    const inside = layers.flatMap((id) => [id, ...getDescendantIds(this.doc, id)]).map((id) => this.doc.nodes[id]);
    if (inside.some((node) => isLayer(node) && reactionsOf(this.doc, node).length > 0)) this.note(NOTES.interactions, mask);
    const names = layers.map((id) => altText(this.doc.nodes[id] as LayerNode)).filter(Boolean);
    const cls = this.sheet.classFor([['position', 'absolute'], ['left', px(box.x)], ['top', px(box.y)], ['width', px(box.width)], ['height', px(box.height)], ['max-width', 'none']], 'picture');
    return `<img class="${cls}" src="${path}" alt="${escapeHtml(names.join(', '))}" loading="lazy" decoding="async">`;
  }

  // ---------------------------------------------------------------- links

  private pageLink(frameId: NodeId): string | null {
    const page = this.pageOf.get(frameId);
    if (!page) return null;
    const collection = templateOf(this.settings, page);
    if (collection) {
      // The page of the item it is written for; from elsewhere, of the first.
      const item = this.item?.collection === collection ? this.item.item : collection.items[0];
      return item ? itemFile(this.settings, page, item) : null;
    }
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
    if (!page || !isLayer(node)) return null;
    const file = page === this.page ? '' : this.pageLink(node.id);
    return file === null ? null : `${file}#${this.anchor(id)}`;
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
    let closes = false;
    const states = this.statesOf(node);
    for (const reaction of reactionsOf(this.doc, node)) {
      if (states.used.has(reaction)) continue;
      if (reaction.trigger.type !== 'ON_CLICK' && reaction.trigger.type !== 'ON_PRESS') {
        if (reaction.actions.length > 0) this.note(NOTES.interactions, node);
        continue;
      }
      for (const action of reaction.actions) {
        let link: string | null = null;
        const frame = action.destinationId ? this.design.nodes[action.destinationId] : undefined;
        if (action.type === 'NAVIGATE' && action.destinationId) {
          const href = this.pageLink(action.destinationId);
          if (href === null) this.note(this.pageOf.has(action.destinationId) ? NOTES.empty : NOTES.lost, node);
          else link = `href="${href}"`;
        } else if (action.type === 'SCROLL_TO' && action.destinationId) {
          const href = this.layerLink(action.destinationId);
          if (href === null) this.note(NOTES.lost, node);
          else link = `href="${href}"`;
        } else if (action.type === 'OPEN_LINK') {
          const target = action.expression.trim();
          if (/^(https?:\/\/|mailto:|tel:)\S+$/i.test(target)) link = `href="${escapeHtml(target)}"${action.newTab === false ? '' : externalAttributes(target)}`;
        } else if ((action.type === 'OPEN_OVERLAY' || action.type === 'SWAP_OVERLAY') && isFrame(frame)) {
          if (frame.id === this.overlay) continue;
          // With no overlay open there is nothing to swap but the page.
          const href = action.type === 'SWAP_OVERLAY' && this.overlay === null ? this.pageLink(frame.id) : null;
          if (href !== null) link = `href="${href}"`;
          else {
            this.needsScript = true;
            if (!this.overlays.has(frame.id)) this.overlays.set(frame.id, action.transition);
            const at = frame.overlayPosition === 'MANUAL' ? ` data-at="${num(action.overlayOffset?.x ?? 0)},${num(action.overlayOffset?.y ?? 0)}"` : '';
            const id = this.overlayId(frame.id);
            link = `href="#${id}" role="button" aria-haspopup="dialog" data-${action.type === 'SWAP_OVERLAY' && this.overlay !== null ? 'swap' : 'open'}="${id}"${at}`;
          }
        } else if (action.type === 'CLOSE_OVERLAY' || (action.type === 'BACK' && this.overlay !== null)) {
          if (this.overlay !== null) closes = true;
        } else if (action.type === 'BACK') {
          this.needsScript = true;
          link = `href="${sitePageFile(this.settings, this.settings.pages[0] as SitePage)}" data-back`;
        } else this.note(NOTES.interactions, node);
        found ??= link;
      }
    }
    if (closes && !found) return 'href="#" role="button" data-close';
    return closes && found && !/ data-/.test(found) ? `${found} data-close` : found;
  }

  private overlayId(id: NodeId): string {
    return `overlay-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`;
  }

  // ---------------------------------------------------------------- hovered and pressed

  /** The variants an instance changes to while it is hovered and pressed, and the interactions that say so. */
  private statesOf(node: LayerNode): { hover: State | null; press: State | null; used: Set<Reaction> } {
    const used = new Set<Reaction>();
    const none = { hover: null, press: null, used };
    if (!isInstance(node) || node.componentId === null) return none;
    const own = node.componentId;
    const set = setOf(this.design, own);
    if (!set) return none;
    const change = (reactions: readonly Reaction[], type: Reaction['trigger']['type']): { reaction: Reaction; state: State } | null => {
      for (const reaction of reactions) {
        const action = reaction.trigger.type === type && reaction.actions.length === 1 ? reaction.actions[0] : undefined;
        if (action?.type !== 'CHANGE_TO' || !action.destinationId || action.destinationId === own || setOf(this.design, action.destinationId)?.id !== set.id) continue;
        return { reaction, state: { variant: action.destinationId, transition: action.transition } };
      }
      return null;
    };
    const ofVariant = (id: NodeId): readonly Reaction[] => {
      const variant = this.design.nodes[id];
      return isLayer(variant) ? variant.reactions : [];
    };
    let hover = change(reactionsOf(this.design, node), 'MOUSE_ENTER');
    if (!hover) {
      // "Mouse enter" to a variant that "mouse leave" brings back from is the same as hovering.
      const enter = change(reactionsOf(this.design, node), 'MOUSE_ENTER_ONCE');
      const back = enter && ofVariant(enter.state.variant).some((reaction) => reaction.trigger.type === 'MOUSE_LEAVE' && reaction.actions.some((action) => action.type === 'CHANGE_TO' && action.destinationId === own));
      if (back) hover = enter;
    }
    const press = change(reactionsOf(this.design, node), 'ON_PRESS') ?? (hover && change(ofVariant(hover.state.variant), 'ON_PRESS'));
    for (const found of [hover, press]) if (found) used.add(found.reaction);
    return { hover: hover?.state ?? null, press: press?.state ?? null, used };
  }

  /** Writes something of the design as it is with a change made to it. */
  private inDocument<T>(doc: Document, suffix: string, write: () => T): T {
    const before = { doc: this.doc, suffix: this.suffix };
    this.doc = doc;
    this.suffix += suffix;
    try {
      return write();
    } finally {
      this.doc = before.doc;
      this.suffix = before.suffix;
    }
  }

  /**
   * An instance that looks different while it is hovered or pressed. When
   * its variants are built alike, each element gets the other variant's
   * declarations while it lasts, which CSS can also animate; otherwise the
   * variants are written one over the other and faded between.
   */
  private withStates(node: LayerNode, parent: Parent, index: number, z: number, linked: boolean): string[] | null {
    const { hover, press } = this.statesOf(node);
    if (!hover && !press) return null;
    this.inStates.add(node.id);
    const outer = this.given;
    try {
      const shown = (state: State | null): Document | null => {
        if (!state) return null;
        const next = restoreLayout(this.doc, swapInstances(this.doc, [node.id], state.variant), this.options.measurer);
        return isLayer(next.nodes[node.id]) ? next : null;
      };
      const states = [
        { state: hover, doc: shown(hover), name: 'hover' as const },
        { state: press, doc: shown(press), name: 'press' as const },
      ].flatMap(({ state, doc, name }) => (state && doc ? [{ state, doc, name }] : []));
      if (states.length === 0) return null;
      // A click comes while it is hovered, so what the hovered variant does on a click counts too.
      const link = this.linkOf(node) ?? (hover && this.quietly(() => this.linkOf({ ...node, reactions: [], componentId: hover.variant } as LayerNode))) ?? this.itemHref(node);
      this.given = { layer: node.id, link, bare: false };
      const rest = this.layer(node, parent, index, z, linked);

      const before = { sheet: this.sheet.state(), moved: new Map(this.moved), assets: new Map(this.assets), notes: new Map([...this.notes].map(([message, layers]) => [message, new Set(layers)] as const)), fonts: new Map(this.fonts) };
      const written = states.map(({ doc, name }) => this.inDocument(doc, `-${name}`, () => this.layer(doc.nodes[node.id] as LayerNode, parent, index, z, linked)));
      const same = this.sameBuild(rest, states.map(({ state, name }, at) => ({ state, name, html: written[at] as string[] })), before.sheet);
      if (same) return same;
      // Take back what was written to compare.
      this.sheet.restore(before.sheet);
      this.moved.clear();
      for (const [key, value] of before.moved) this.moved.set(key, value);
      for (const [now, was] of [[this.assets, before.assets], [this.notes, before.notes], [this.fonts, before.fonts]] as [Map<string, unknown>, Map<string, unknown>][]) {
        now.clear();
        for (const [key, value] of was) now.set(key, value);
      }

      const { place, pinned } = this.placed(node, parent, index, z);
      const fills = (axis: 'x' | 'y'): boolean => {
        if (parent.kind === 'GROUP') return axis === 'x' ? parent.growsX : parent.growsY;
        if (parent.kind === 'FREE') return ['STRETCH', 'SCALE'].includes(axis === 'x' ? node.constraints.horizontal : node.constraints.vertical);
        return (axis === 'x' ? node.layoutSizingHorizontal : node.layoutSizingVertical) === 'FILL' || stretchedAcross(this.doc, node) === (axis === 'x' ? 'horizontal' : 'vertical');
      };
      const within = (rests: boolean): Parent => ({ kind: 'STATE', fillX: fills('x'), fillY: fills('y'), rest: rests });
      if (link && linked) this.note(NOTES.nested, node);
      const href = linked ? null : link;
      const timing = transitionCss((hover ?? (press as State)).transition);
      const cls = this.sheet.classFor([...place, ['display', 'block'], ...(timing ? ([['--state', `${timing.time} ${timing.curve} ${timing.delay}`]] as Declarations) : [])], node.name);
      this.given = { layer: node.id, link: null, bare: true };
      const look = (doc: Document, name: 'rest' | 'hover' | 'press'): string[] => {
        const lines = this.inDocument(doc, name === 'rest' ? '' : `-${name}`, () => this.layer(doc.nodes[node.id] as LayerNode, within(name === 'rest'), 0, 0, linked || href !== null));
        return withClass(lines, `state-${name}`);
      };
      const tag = href ? 'a' : 'div';
      const has = states.map(({ name }) => ` has-${name}`).join('');
      const open = `<${tag} class="${cls} states${has}"${this.targets.has(node.id) ? ` id="${this.anchor(node.id)}"` : ''}${href ? ` ${href}` : ''}>`;
      const lines = [open, ...[...look(this.doc, 'rest'), ...states.flatMap(({ doc, name }) => look(doc, name))].map((line) => `  ${line}`), `</${tag}>`];
      return pinned ? [`<div${this.cls(node, pinned)}>`, ...lines, '</div>'] : lines;
    } finally {
      this.inStates.delete(node.id);
      this.given = outer;
    }
  }

  /** Does something without its notes. */
  private quietly<T>(run: () => T): T {
    const notes = new Map([...this.notes].map(([message, layers]) => [message, new Set(layers)]));
    const out = run();
    this.notes.clear();
    for (const [message, layers] of notes) this.notes.set(message, layers);
    return out;
  }

  private itemHref(node: LayerNode): string | null {
    return this.itemLink?.layer === node.id ? `href="${this.itemLink.href}"` : null;
  }

  /** The element of an instance with the rules for its other variants, when their HTML is the same but for the classes. */
  private sameBuild(rest: string[], states: { state: State; name: 'hover' | 'press'; html: string[] }[], before: SheetState): string[] | null {
    const CLASS = /(<[a-z][a-z0-9]*)((?: class="[^"]*")?)/g;
    const bare = (html: string): string => html.replace(CLASS, '$1');
    const base = rest.join('\n');
    if (states.some(({ html }) => bare(html.join('\n')) !== bare(base))) return null;
    const classes = (html: string): string[][] => [...html.matchAll(CLASS)].map((match) => (match[2] ? match[2].slice(8, -1).split(' ').filter(Boolean) : []));
    const first = classes(base);
    const others = states.map(({ html }) => classes(html.join('\n')));
    const changed = first.map((own, at) => others.some((list) => (list[at] as string[]).join(' ') !== own.join(' ')));
    // The element itself is what is hovered.
    changed[0] = true;
    const look = (names: readonly string[], part: 'body' | 'after'): Declarations => names.flatMap((name) => this.sheet.declarationsOf(name)?.[part] ?? []);
    const parts = first.flatMap((own, at) => (changed[at] ? [{ at, own, others: others.map((list) => list[at] as string[]) }] : []));
    const rules: { at: number; name: 'hover' | 'press'; part: 'body' | 'after'; text: string }[] = [];
    for (const { at, own, others: ones } of parts) {
      for (const part of ['body', 'after'] as const) {
        const was = new Map(look(own, part));
        // What it has by the rules so far: a press also comes while it is hovered.
        const known = new Map(was);
        states.forEach(({ name }, index) => {
          const wanted = new Map(look(ones[index] as string[], part));
          const gone = [...known].filter(([property, value]) => !wanted.has(property) && (was.has(property) || value !== unset(property))).map(([property]): [string, string] => [property, unset(property)]);
          const set = [...wanted].filter(([property, value]) => was.get(property) !== value || known.get(property) !== value);
          for (const [property, value] of [...gone, ...set]) known.set(property, value);
          const list = part === 'after' && wanted.size === 0 && gone.length > 0 ? ([['content', 'none']] as Declarations) : [...gone, ...set];
          if (list.length > 0) rules.push({ at, name, part, text: list.map(([property, value]) => `  ${property}: ${value};\n`).join('') });
        });
      }
    }
    this.sheet.restore(before);
    const timings = states.map(({ state }) => transitionCss(state.transition));
    const key = JSON.stringify([rules, timings, parts.map(({ at }) => at)]);
    let group = this.groups.get(key);
    const fresh = group === undefined;
    if (group === undefined) this.groups.set(key, (group = this.sheet.name('state')));
    const partClass = (at: number): string => (at === 0 ? (group as string) : `${group as string}-part-${at}`);
    if (fresh) {
      const g = group;
      const when = { hover: ['hover', 'focus-visible'], press: ['active'] };
      const selector = (at: number, name: 'hover' | 'press' | null, part: 'body' | 'after'): string =>
        (name === null ? [''] : when[name].map((one) => `:${one}`)).map((state) => `.${g}${state}${at === 0 ? '' : ` .${partClass(at)}`}${part === 'after' ? '::after' : ''}`).join(', ');
      for (const name of ['hover', 'press'] as const) for (const rule of rules) if (rule.name === name) this.sheet.add(`${selector(rule.at, name, rule.part)} {\n${rule.text}}`);
      states.forEach(({ name }, index) => {
        const timing = timings[index];
        if (!timing && index === 0) return;
        const targets = parts.flatMap(({ at }) => (['body', 'after'] as const).filter((part) => rules.some((rule) => rule.at === at && rule.part === part)).map((part) => selector(at, index === 0 ? null : name, part)));
        if (targets.length > 0) this.sheet.add(`@media (prefers-reduced-motion: no-preference) {\n  ${targets.join(',\n  ')} {\n    transition: ${timing ? `all ${timing.time} ${timing.curve} ${timing.delay}` : 'none'};\n  }\n}`);
      });
    }
    const names = new Map(parts.map(({ at }) => [at, partClass(at)]));
    let at = -1;
    return base
      .replace(CLASS, (whole, tag: string, list: string) => {
        at++;
        const extra = names.get(at);
        if (!extra) return whole;
        return list ? `${tag}${list.slice(0, -1)} ${extra}"` : `${tag} class="${extra}"`;
      })
      .split('\n');
  }

  // ---------------------------------------------------------------- animations

  /** The filters a layer has besides the blur that is animated on it. */
  private filterBeside(node: LayerNode, drawing: Drawing, tracks: readonly MotionTrack[]): string | undefined {
    if (drawing === 'PNG' || !tracks.some((track) => track.property === 'blur')) return undefined;
    const blur = evenBlurOf(node);
    return this.effects({ ...node, effects: node.effects.filter((effect) => effect !== blur) } as LayerNode, drawing, false).find(([property]) => property === 'filter')?.[1];
  }

  /** The classes that animate the parts of a text one after another; null for a text that has no such animation. */
  private partsOf(node: Extract<LayerNode, { type: 'TEXT' }>): TextSplitHtml | null {
    const moving = this.moving.get(node.id);
    const found = moving ? splitOf(moving.motion, node) : null;
    if (!moving || !found) return null;
    const { motion } = moving;
    const { split, tracks } = found;
    const { measurer } = this.options;
    const step = splitDelay(motion, split, tracks, lastRank(layoutText(node, measurer), split, measurer, node.language));
    const start = motion.trigger === 'AFTER_DELAY' ? Math.max(0, motion.delay) : 0;
    const write = (own: readonly MotionTrack[]) => motionKeyframes({ node, fill: null, corners: false, turn: (x, y) => localOffset(node, x, y) }, motion, own).animations;
    /** The keyframes of a part and the rule that plays them. */
    const rule = (name: string, animations: ReturnType<typeof write>): string => {
      const list = (time: string, end: string): string => animations.map(({ property }) => `${name}-${property} ${time} ${end}`).join(', ');
      const frames = animations.map(({ property, body }) => `@keyframes ${name}-${property} {\n${body}\n}`).join('\n');
      const still = motion.loop ? '' : `\n\n@media (prefers-reduced-motion: reduce) {\n  .${name} {\n    animation: ${list('1ms linear', 'both')};\n  }\n}`;
      return `${frames}\n\n@media (prefers-reduced-motion: no-preference) {\n  .${name} {\n    animation: ${list(`${num(motion.duration)}ms linear ${num(start)}ms`, motion.loop ? 'infinite both' : 'both')};\n  }\n}${still}`;
    };
    const key = `${node.id}|${JSON.stringify([split, tracks, step, start, motion.loop, motion.duration, node.rotation, node.flipX, node.flipY])}`;
    const named = (more: string, hint: string, make: (name: string) => string): string => {
      let name = this.moved.get(`${key}|${more}`);
      if (name === undefined) {
        name = this.sheet.name(hint);
        this.moved.set(`${key}|${more}`, name);
        this.sheet.add(make(name));
      }
      return name;
    };
    return {
      split,
      classOf: (rank) => {
        // One that goes round starts again with the timeline, not when its own delay is over, so each part has keyframes of its own.
        if (motion.loop) return `${named(`at ${rank}`, `move-${node.name}-${rank + 1}`, (name) => rule(name, write(tracks.map((track) => delayedTrack(track, rank * step, motion.duration)))))} moves`;
        const all = named('all', `move-${node.name}`, (name) => rule(name, write(tracks)));
        if (rank === 0 || step === 0) return `${all} moves`;
        const wait = named(`wait ${rank}`, `wait-${node.name}-${rank + 1}`, (name) => `@media (prefers-reduced-motion: no-preference) {\n  .${name} {\n    animation-delay: ${num(start + rank * step)}ms;\n  }\n}`);
        return `${all} moves ${wait}`;
      },
    };
  }

  /** An element with the animation its layer has on a timeline. */
  private animated(node: LayerNode, lines: string[], drawing: Drawing): string[] {
    let out = lines;
    const moving = this.moving.get(node.id);
    if (moving) {
      const { motion } = moving;
      // What the parts of a text do is on the parts.
      const byPart = this.byPart.has(node.id);
      const tracks = byPart ? moving.tracks.filter((track) => !isSplitProperty(track.property)) : moving.tracks;
      if (!byPart && splitOf(motion, node)) this.note(NOTES.split, node);
      this.movedLayers.add(node.id);
      const solid = node.fills.filter(shows);
      const { animations, missing } = motionKeyframes({ node, fill: drawing === 'TEXT' ? 'color' : drawing === 'BOX' && solid.length === 1 && solid[0]?.type === 'SOLID' ? 'background-color' : null, corners: drawing === 'BOX' && node.type !== 'ELLIPSE', filter: this.filterBeside(node, drawing, tracks) }, motion, tracks);
      if (missing.length > 0) this.note(NOTES.moving, node);
      if (animations.length > 0) {
        const key = `${node.id}|${JSON.stringify(animations)}`;
        let name = this.moved.get(key);
        if (name === undefined) {
          name = this.sheet.name(`move-${node.name}`);
          this.moved.set(key, name);
          const delay = motion.trigger === 'AFTER_DELAY' ? Math.max(0, motion.delay) : 0;
          const frames = animations.map(({ property, body }) => `  @keyframes ${name as string}-${property} {\n${body}\n  }`);
          const list = (time: string, end: string): string => animations.map(({ property }) => `${name as string}-${property} ${time} ${end}`).join(', ');
          this.sheet.add(`${frames.join('\n').replace(/^ {2}/gm, '')}\n\n@media (prefers-reduced-motion: no-preference) {\n  .${name} {\n    animation: ${list(`${num(motion.duration)}ms linear ${num(delay)}ms`, motion.loop ? 'infinite both' : 'both')};\n  }\n}`);
          // Those who asked for less motion see where it ends.
          if (!motion.loop) this.sheet.add(`@media (prefers-reduced-motion: reduce) {\n  .${name} {\n    animation: ${list('1ms linear', 'both')};\n  }\n}`);
        }
        out = withClass(out, `${name} moves`);
      }
    }
    // A frame on a page waits with its animation until it is seen.
    if (isFrame(node) && this.overlay === null && !this.pageOf.has(node.id) && node.motion && [...this.moving.values()].some((entry) => entry.frame === node.id)) {
      this.needsScript = true;
      out = [(out[0] as string).replace(/^<([a-z]+)/, '<$1 data-appear'), ...out.slice(1)];
    }
    return out;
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

  /** Whether a layer that is clear by design is made to show by an animation. */
  private appears(id: NodeId): boolean {
    return this.moving.get(id)?.tracks.some((track) => track.property === 'opacity') ?? false;
  }

  /** A layer once for each item of the collection it lists. */
  private list(node: LayerNode, collection: SiteCollection, write: (node: LayerNode, linked: boolean) => string[], linked: boolean): string[] {
    const outer = this.item;
    const template = this.settings.pages.find((page) => templateOf(this.settings, page) === collection);
    const links = [node.id, ...getDescendantIds(this.doc, node.id)].some((id) => reactionsOf(this.doc, this.doc.nodes[id] as LayerNode).length > 0);
    const html = collection.items.flatMap((item) => {
      this.item = { collection, item };
      const doc = documentFor(this.doc, node.id, this.settings.bindings ?? [], item, this.settings.language, this.options.measurer);
      // An item with nothing in it to click opens its page.
      this.itemLink = !linked && !links && template ? { layer: node.id, href: itemFile(this.settings, template, item) } : null;
      return this.inDocument(doc, `-${item.slug}`, () => write(doc.nodes[node.id] as LayerNode, linked));
    });
    this.item = outer;
    this.itemLink = null;
    return html;
  }

  private itemLink: { layer: NodeId; href: string } | null = null;

  /** The layers in a frame or group: in the order they are read in, with where each is painted when that is another. */
  private children(node: LayerNode, parent: Parent, inLink: boolean): { html: string[]; painted: number } {
    const shown = (id: NodeId): LayerNode | null => {
      const child = this.doc.nodes[id];
      return isLayer(child) && child.visible && (child.opacity > 0 || this.appears(id)) && child.type !== 'SLICE' ? child : null;
    };
    // A layer that is there but clear still takes its place in a layout.
    const holds = (id: NodeId): boolean => {
      const child = this.doc.nodes[id];
      return isLayer(child) && child.visible && child.type !== 'SLICE' && (child.opacity > 0 || this.appears(id) || (parent.kind === 'FLOW' && child.layoutPositioning === 'AUTO'));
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
      const z = restacked ? painted.indexOf(id) + 1 : 0;
      const listed = this.item === null || this.overlay !== null ? this.settings.lists?.find((list) => list.layer === id) : undefined;
      const collection = listed && this.settings.collections?.find((entry) => entry.id === listed.collection);
      if (collection && !canRepeat(this.doc, id)) this.note(NOTES.list, child);
      else if (collection) {
        html.push(...this.list(child, collection, (node, linked) => this.layer(node, place, flowIndex++, z, linked, false), inLink));
        continue;
      }
      html.push(...this.layer(child, place, flows ? flowIndex : 0, z, inLink, shown(id) === null));
      if (flows) flowIndex++;
    }
    return { html, painted: restacked ? painted.length : 0 };
  }

  /** The classes of an element; `after` is drawn over it. */
  private cls(node: LayerNode, declarations: Declarations, after: Declarations = []): string {
    return ` class="${this.sheet.classFor(declarations, node.name || TYPE_LABELS[node.type], after)}"`;
  }

  /** Where an element goes, and the clear strip round it when it sticks. */
  private placed(node: LayerNode, parent: Parent, index: number, z: number): { place: Declarations; pinned: Declarations | null } {
    const place: Declarations = [];
    let pinned: Declarations | null = null;
    if (parent.kind === 'ROOT') return { place, pinned };
    if (parent.kind === 'STATE') {
      place.push(...((parent.rest ? [['position', 'relative']] : [['position', 'absolute'], ['left', '0'], ['top', '0']]) as Declarations));
      place.push(...(parent.fillX ? ([['width', '100%']] as Declarations) : this.ownSize(node, 'x')), ...(parent.fillY ? ([['height', '100%']] as Declarations) : this.ownSize(node, 'y')), ...this.limits(node, true));
      return { place, pinned };
    }
    if (parent.kind === 'OVERLAY') return { place: [['position', 'relative'], ...this.ownSize(node, 'x'), ...this.ownSize(node, 'y'), ...this.limits(node, false)], pinned };
    const scrolling = parent.kind === 'FLOW' || parent.kind === 'FREE' ? node.scrollBehavior : 'SCROLLS';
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
    if (z > 0) (pinned ?? place).push(['z-index', String(z)]);
    return { place, pinned };
  }

  layer(node: LayerNode, parent: Parent, index: number, z: number, linked: boolean, clear = false): string[] {
    const root = parent.kind === 'ROOT';
    // The frame a page is made from is always its box, whatever is in it.
    const drawing = root || parent.kind === 'OVERLAY' ? 'BOX' : drawingOf(this.doc, node);
    if (!clear && !root && !this.inStates.has(node.id)) {
      const lines = this.withStates(node, parent, index, z, linked);
      if (lines) return this.animated(node, lines, 'SVG');
    }
    return this.plain(node, parent, index, z, linked, clear, root, drawing);
  }

  private plain(node: LayerNode, parent: Parent, index: number, z: number, linked: boolean, clear: boolean, root: boolean, drawing: Drawing): string[] {
    const { place, pinned } = this.placed(node, parent, index, z);
    if (clear) return [`<div${this.cls(node, place)}></div>`];

    // Links: one inside another cannot be.
    // In the element of a layer with several looks, that element has its link.
    const given = this.given?.layer === node.id ? this.given : null;
    const bare = given?.bare ?? false;
    const link = given ? given.link : (this.linkOf(node) ?? this.itemHref(node));
    const href = link && !linked ? link : null;
    if (link && linked) this.note(NOTES.nested, node);
    const inLink = linked || href !== null;
    if (isFrame(node) && node.motion && node.motion.trigger === 'NONE' && node.motion.tracks.length > 0) this.note(NOTES.motion, node);
    const attributes = `${this.targets.has(node.id) && !bare ? ` id="${this.anchor(node.id)}"` : ''}${href ? ` ${href}` : ''}`;
    const wrap = (lines: string[]): string[] => (pinned ? [`<div${this.cls(node, pinned)}>`, ...lines, '</div>'] : lines);
    const element = (declarations: Declarations, inner: string[], after: Declarations = [], extra = '', tag = 'div'): string[] => {
      const name = href ? 'a' : tag;
      if (name === 'a' && !declarations.some(([property]) => property === 'display')) declarations.push(['display', 'block']);
      // A link that is only a drawing is called what its layer is called.
      const silent = href !== null && !inner.some((line) => / alt="[^"]/.test(line) || / aria-label="/.test(line) || line.replace(/<[^>]*>/g, '').trim() !== '');
      const open = `<${name}${this.cls(node, declarations, after)}${attributes}${silent ? ` aria-label="${escapeHtml(altText(node) || node.name)}"` : ''}${extra}>`;
      const lines = inner.length <= 1 ? [`${open}${inner[0] ?? ''}</${name}>`] : [open, ...inner.map((line) => `  ${line}`), `</${name}>`];
      return wrap(bare ? lines : this.animated(node, lines, drawing));
    };

    if (drawing === 'TEXT' && node.type === 'TEXT') return this.text(node, place, inLink, element);
    if (drawing === 'PNG' || drawing === 'SVG') {
      if (node.type === 'TEXT') this.note(NOTES.text, node);
      if ([node.id, ...getDescendantIds(this.doc, node.id)].some((id) => codeOf(this.doc.nodes[id]))) this.note(NOTES.code, node);
      const under = getDescendantIds(this.doc, node.id);
      if (isFrame(node) && under.some((id) => reactionsOf(this.doc, this.doc.nodes[id] as LayerNode).length > 0)) this.note(NOTES.interactions, node);
      if (under.some((id) => this.moving.has(id))) this.note(NOTES.motion, node);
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
    const moves = this.partsOf(node);
    const text = textHtml(node, this.sheet, this.options.measurer, inLink ? null : (link) => this.textLink(node, link), node.name, moves);
    if (moves && text.split) {
      this.byPart.add(node.id);
      if (moves.split.by === 'LINE') this.note(NOTES.lines, node);
      // The opacity and blur its parts have are not the layer's too.
      const has = (property: string): boolean => (this.moving.get(node.id)?.tracks ?? []).some((track) => track.property === property);
      const blur = has('blur') ? evenBlurOf(node) : undefined;
      node = { ...node, ...(has('opacity') ? { opacity: 1 } : {}), effects: node.effects.filter((effect) => effect !== blur) };
    }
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
    const heading = inLink ? undefined : this.headings.get(node.id);
    return element([...place, ...text.declarations, ...limits, ...this.common(node, false, 'TEXT'), ...effects], [html], [], `${node.language ? ` lang="${escapeHtml(node.language)}"` : ''}${heading && blocks ? ` role="heading" aria-level="${heading}"` : ''}`, blocks ? 'div' : heading ? `h${heading}` : 'p');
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
    return `<iframe class="${cls}" title="${escapeHtml(altText(node) || node.name || 'Code')}" sandbox="${CODE_SANDBOX}" loading="lazy" srcdoc="${escapeHtml(codeDocument(code, '', code.react ? { script: this.options.reactScript ?? '', props: codePropsOf(node, code) } : undefined))}"></iframe>`;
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
  private titleOf(page: SitePage, item?: SiteItem): string {
    const site = this.settings.title.trim();
    const own = (item?.title ?? page.title).trim();
    if (page === this.settings.pages[0]) return site || own || 'Home';
    if (!own) return site || page.path;
    return site ? `${own} – ${site}` : own;
  }

  /** The files of a page: one, or for the template of a collection one for each item. */
  pages(page: SitePage): SiteSource['pages'] {
    const collection = templateOf(this.settings, page);
    if (!collection) return [{ path: sitePageFile(this.settings, page), title: page.title || page.path, page, html: this.write(page) }];
    return collection.items.map((item) => {
      this.item = { collection, item };
      let doc = this.design;
      for (const frame of framesOfSitePage(this.design, this.pageId, page)) doc = documentFor(doc, frame.id, this.settings.bindings ?? [], item, this.settings.language, this.options.measurer);
      const html = this.inDocument(doc, `-${item.slug}`, () => this.write(page, item));
      this.item = null;
      return { path: itemFile(this.settings, page, item), title: item.title || item.slug, page, html };
    });
  }

  /** An overlay the page opens: a dialog, over everything else and out of reach until then. */
  private dialog(id: NodeId, transition: Transition): string[] {
    const frame = this.doc.nodes[id];
    if (!isFrame(frame)) return [];
    this.overlay = id;
    this.headings = headingLevels(this.doc, id);
    const inner = this.layer(frame, { kind: 'OVERLAY' }, 0, 0, false);
    this.overlay = null;
    const position = frame.overlayPosition;
    const [top, bottom] = [position.startsWith('TOP') ? '0' : 'auto', position.startsWith('BOTTOM') ? '0' : 'auto'];
    const [left, right] = [position.endsWith('LEFT') ? '0' : 'auto', position.endsWith('RIGHT') ? '0' : 'auto'];
    const place: Declarations = position === 'MANUAL' ? [['inset', '0 auto auto 0'], ['margin', '0']] : [['inset', '0'], ['margin', `${top} ${right} ${bottom} ${left}`]];
    const cls = this.sheet.classFor([...place, ['width', this.hugs(frame, 'x') ? 'max-content' : px(frame.width)], ['height', 'max-content']], `${frame.name} overlay`);
    const names = ['overlay', cls];
    // One larger than the window scrolls; otherwise nothing cuts off its shadow.
    const fits = this.sheet.name(`fits-${Math.ceil(frame.width)}-${Math.ceil(frame.height)}`);
    this.sheet.add(`@media (max-width: ${Math.ceil(frame.width) + 1}px), (max-height: ${Math.ceil(frame.height) + 1}px) {\n  .${fits} {\n    overflow: auto;\n  }\n}`);
    names.push(fits);
    const ground = frame.overlayBackground;
    if (ground) {
      const dim = this.sheet.name('dims');
      const blur = (ground.blur ?? 0) > 0 ? `  -webkit-backdrop-filter: blur(${px(ground.blur ?? 0)});\n  backdrop-filter: blur(${px(ground.blur ?? 0)});\n` : '';
      this.sheet.add(`.${dim}::backdrop {\n  background: ${color(ground.color, ground.opacity)};\n${blur}}`);
      names.push(dim);
    }
    const timing = transitionCss(transition);
    if (timing && transition.type !== 'MOVE_OUT' && transition.type !== 'SLIDE_OUT') {
      const opens = this.sheet.name('opens');
      const way = directionVector(transition.direction);
      const from = transition.type === 'DISSOLVE' || transition.type === 'SMART_ANIMATE' ? 'opacity: 0' : `translate: ${num(-way.x * 100)}vw ${num(-way.y * 100)}vh`;
      this.sheet.add(`@keyframes ${opens} {\n  from {\n    ${from};\n  }\n}\n\n@keyframes ${opens}-ground {\n  from {\n    opacity: 0;\n  }\n}\n\n@media (prefers-reduced-motion: no-preference) {\n  .${opens}[open] {\n    animation: ${opens} ${timing.time} ${timing.curve} ${timing.delay} backwards;\n  }\n\n  .${opens}[open]::backdrop {\n    animation: ${opens}-ground ${timing.time} ease-out ${timing.delay} backwards;\n  }\n}`);
      names.push(opens);
    }
    // One with nothing behind it that stays until it is closed leaves the page in use.
    const flags = `${ground || frame.overlayCloseOutside ? ' data-modal' : ''}${frame.overlayCloseOutside ? ' data-outside' : ''}`;
    return [`<dialog class="${names.join(' ')}" id="${this.overlayId(id)}" aria-label="${escapeHtml(frame.name)}"${flags}>`, ...inner.map((line) => `  ${line}`), '</dialog>'];
  }

  private write(page: SitePage, item?: SiteItem): string {
    this.page = page;
    this.needsScript = false;
    this.overlays = new Map();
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
      this.headings = headingLevels(this.doc, frame.id);
      body.push(`<main class="${classes.join(' ')}">`, ...this.layer(frame, { kind: 'ROOT' }, 0, 0, false).map((line) => `  ${line}`), '</main>');
    });
    // An overlay can open others, which are then written too.
    for (const [id, transition] of this.overlays) body.push(...this.dialog(id, transition));
    const smallest = frames[0];
    // A page only designed wide and for one width is shown whole on a phone, as desktop pages are.
    const viewport = smallest && !isFluid(this.doc, smallest) && smallest.width > 600 ? `width=${Math.round(smallest.width)}` : 'width=device-width, initial-scale=1';
    const title = escapeHtml(this.titleOf(page, item));
    const description = escapeHtml(((item && item.text.trim().slice(0, 200)) || page.description?.trim() || this.settings.description.trim()).replace(/\s+/g, ' '));
    const head = [
      '<meta charset="utf-8">',
      `<meta name="viewport" content="${viewport}">`,
      // The page of a code layer is held to its own policy, and would be to this one too.
      ...(body.some((line) => line.includes('<iframe ')) ? [] : [`<meta http-equiv="Content-Security-Policy" content="${scriptPolicy(this.needsScript)}">`]),
      `<title>${title}</title>`,
      ...(description ? [`<meta name="description" content="${description}">`] : []),
      `<meta property="og:title" content="${title}">`,
      ...(description ? [`<meta property="og:description" content="${description}">`] : []),
      '<meta property="og:type" content="website">',
      '<meta name="generator" content="Evora">',
      '<link rel="icon" href="data:,">',
      '<link rel="stylesheet" href="style.css">',
    ];
    const script = this.needsScript ? [`<script>${SITE_SCRIPT}</script>`] : [];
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

interface State {
  variant: NodeId;
  transition: Transition;
}

/** Lines of HTML with another class on their first element. */
function withClass(lines: string[], name: string): string[] {
  const [first = '', ...rest] = lines;
  const tag = /^\s*<[^>]*>/.exec(first)?.[0] ?? '';
  const changed = / class="/.test(tag) ? tag.replace(/ class="([^"]*)"/, ` class="$1 ${name}"`) : tag.replace(/^(\s*<[a-z][a-z0-9]*)/, `$1 class="${name}"`);
  return [changed + first.slice(tag.length), ...rest];
}

/** What takes a declaration back to what the page has without it. */
function unset(property: string): string {
  if (property === 'margin') return '0';
  if (property === 'color') return 'inherit';
  return property === 'text-decoration' ? 'none' : 'revert';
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

body, p, h1, h2, h3 {
  margin: 0;
}

h1, h2, h3 {
  font-size: inherit;
  font-weight: inherit;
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

/** The looks of a layer one over the other, of which one shows. */
const STATES_CSS = `.states > .state-hover, .states > .state-press,
.has-hover:hover > .state-rest, .has-hover:focus-visible > .state-rest, .has-press:active > .state-rest,
.has-press.has-hover:active > .state-hover {
  opacity: 0;
  visibility: hidden;
}

.has-hover:hover > .state-hover, .has-hover:focus-visible > .state-hover,
.states.has-press:active > .state-press {
  opacity: 1;
  visibility: visible;
}

@media (prefers-reduced-motion: no-preference) {
  .states > .state-rest, .states > .state-hover, .states > .state-press {
    transition: opacity var(--state, 0s), visibility var(--state, 0s);
  }
}`;

const OVERLAY_CSS = `.overlay {
  position: fixed;
  z-index: 2147483000;
  max-width: 100vw;
  max-height: 100dvh;
  padding: 0;
  border: 0;
  overflow: visible;
  background: none;
  color: inherit;
  outline: none;
}

.overlay::backdrop {
  background: none;
}`;

/** An animation of a frame further down waits until it is seen; without the script it runs at once. */
const APPEAR_CSS = `.js [data-appear]:not(.seen).moves, .js [data-appear]:not(.seen) .moves {
  animation-play-state: paused;
}`;

/** Writes the website of a page of the design. */
export function buildSite(doc: Document, pageId: NodeId, settings: SiteSettings, options: SiteOptions): SiteSource {
  const writer = new SiteWriter(doc, pageId, settings, options);
  writer.sheet.add(BASE_CSS);
  const pages = settings.pages.flatMap((page) => writer.pages(page));
  const uses = (part: string): boolean => pages.some((page) => page.html.includes(part));
  // Last, so that they win over what a layer has.
  if (uses(' states has-')) writer.sheet.add(STATES_CSS);
  if (uses('<dialog ')) writer.sheet.add(OVERLAY_CSS);
  if (uses(' data-appear')) writer.sheet.add(APPEAR_CSS);
  return { pages, css: writer.sheet.toString(), assets: [...writer.assets.values()], fonts: [...writer.fonts.values()], notes: writer.allNotes() };
}
