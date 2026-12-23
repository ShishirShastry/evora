import { createLayer, solidPaint } from '../document/factory';
import { patchNodes, setNodes } from '../document/mutate';
import { pageKindOf } from '../document/pageKind';
import { isLayer, isPage, type DesignNode, type Document, type FrameNode, type LayerNode, type LayerPatch, type NodeId, type PageNode, type Paint, type RGB, type Transition } from '../document/schema';
import { addDeckFields, settleSlideNumbers } from './fields';
import { pollsOf, settlePolls } from './polls';
import { addThemedSlide } from './themes';
import type { Rect } from '../math/geometry';
import { insertionKeys } from '../ops/ordering';
import { getAncestorIds, getChildIds, getPageIdOf, getPages } from '../scene/tree';

/**
 * Slides: a page of the kind SLIDES is a deck, and every plain frame lying
 * directly on it is a slide. The order of the frames among the page's layers
 * is the order of the deck; where they lie on the canvas follows from it
 * (`arrangeSlides`), in rows of five. What a slide has besides a frame is
 * three optional fields: speaker notes, the transition to the next slide, and
 * whether the slide show skips it.
 */

export const SLIDE_WIDTH = 1920;
export const SLIDE_HEIGHT = 1080;
/** The space between slides on the canvas, with room for their names. */
export const SLIDE_GAP = 240;
export const SLIDES_PER_ROW = 5;

export function isSlidesPage(doc: Document, pageId: NodeId | null): boolean {
  const page = pageId === null ? undefined : doc.nodes[pageId];
  return isPage(page) && !page.library && pageKindOf(page) === 'SLIDES';
}

/** The slide a node is, or null: a plain frame lying directly on a slides page (not a section, a component or an instance). */
function asSlide(node: DesignNode | undefined): FrameNode | null {
  return isLayer(node) && node.type === 'FRAME' && node.kind === 'FRAME' ? node : null;
}

/** The slides of a page, first to last. None for a page of another kind. */
export function slidesOf(doc: Document, pageId: NodeId): FrameNode[] {
  if (!isSlidesPage(doc, pageId)) return [];
  return getChildIds(doc, pageId).flatMap((id) => asSlide(doc.nodes[id]) ?? []);
}

/** Whether the slide show passes over a slide: it is marked as skipped, or hidden. */
export function isSkipped(slide: FrameNode): boolean {
  return slide.slideSkipped === true || !slide.visible;
}

/** The slides a slide show has: those not skipped. */
export function shownSlides(doc: Document, pageId: NodeId): FrameNode[] {
  return slidesOf(doc, pageId).filter((slide) => !isSkipped(slide));
}

/** The slide a layer is, or is in; null when it is in none. */
export function slideOf(doc: Document, layerId: NodeId | undefined): FrameNode | null {
  if (layerId === undefined) return null;
  for (const id of [layerId, ...getAncestorIds(doc, layerId)]) {
    const node = doc.nodes[id];
    if (isLayer(node) && isPage(doc.nodes[node.parentId])) return isSlidesPage(doc, node.parentId) ? asSlide(node) : null;
  }
  return null;
}

// ------------------------------------------------------------------ places

/** The grid the slides lie in: every cell as big as the widest and the highest slide. */
function cellOf(slides: readonly FrameNode[]): { width: number; height: number } {
  return { width: Math.max(1, ...slides.map((slide) => slide.width)), height: Math.max(1, ...slides.map((slide) => slide.height)) };
}

/** Puts every slide where its place in the deck says, on every slides page. The same document when all are there already. */
export function arrangeSlides(doc: Document): Document {
  let next = doc;
  for (const page of getPages(doc)) {
    const slides = slidesOf(doc, page.id);
    if (slides.length === 0) continue;
    const cell = cellOf(slides);
    const patches: Record<NodeId, { x: number; y: number }> = {};
    slides.forEach((slide, index) => {
      const x = (index % SLIDES_PER_ROW) * (cell.width + SLIDE_GAP);
      const y = Math.floor(index / SLIDES_PER_ROW) * (cell.height + SLIDE_GAP);
      if (slide.x !== x || slide.y !== y) patches[slide.id] = { x, y };
    });
    next = patchNodes(next, patches);
  }
  return next;
}

/**
 * After a drag on the canvas: a slide that was moved, or that is new, takes
 * the place in the deck it was dropped at. Then every slide goes to its place.
 */
export function settleSlides(before: Document, doc: Document): Document {
  let next = doc;
  for (const page of getPages(doc)) {
    const slides = slidesOf(doc, page.id);
    if (slides.length === 0) continue;
    const cell = cellOf(slides);
    const moved = slides.filter((slide) => {
      const was = before.nodes[slide.id];
      return !isLayer(was) || was.x !== slide.x || was.y !== slide.y;
    });
    // All of them moved together (Select all, then a drag): the order stays.
    if (moved.length === 0 || moved.length === slides.length) continue;
    const first = moved[0] as FrameNode;
    const column = Math.floor((first.x + first.width / 2 + SLIDE_GAP / 2) / (cell.width + SLIDE_GAP));
    const row = Math.floor((first.y + first.height / 2 + SLIDE_GAP / 2) / (cell.height + SLIDE_GAP));
    const index = Math.max(0, row) * SLIDES_PER_ROW + Math.min(SLIDES_PER_ROW - 1, Math.max(0, column));
    next = moveSlides(next, moved.map((slide) => slide.id), index);
  }
  return arrangeSlides(next);
}

// ------------------------------------------------------------------- edits

/** The place among all of a page's layers of the place `index` among its slides, with the slides in `moving` left out. */
function layerIndex(doc: Document, pageId: NodeId, index: number, moving: ReadonlySet<NodeId>): number {
  const layers = getChildIds(doc, pageId).filter((id) => !moving.has(id));
  const slides = layers.filter((id) => asSlide(doc.nodes[id]));
  const at = slides[Math.max(0, index)];
  if (at !== undefined) return layers.indexOf(at);
  const last = slides[slides.length - 1];
  return last === undefined ? layers.length : layers.indexOf(last) + 1;
}

/** Moves slides of one page so that the first of them has place `index` in the deck (0 is first) once they are taken out of it. */
export function moveSlides(doc: Document, ids: readonly NodeId[], index: number): Document {
  const first = slideOf(doc, ids[0]);
  if (!first) return doc;
  const pageId = first.parentId;
  const slides = slidesOf(doc, pageId);
  const wanted = new Set(ids);
  const moving = slides.filter((slide) => wanted.has(slide.id)).map((slide) => slide.id);
  const rest = slides.filter((slide) => !wanted.has(slide.id)).map((slide) => slide.id);
  const at = Math.max(0, Math.min(index, rest.length));
  const order = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  if (order.every((id, i) => id === slides[i]?.id)) return doc;
  const excluded = new Set(moving);
  const { keys, rekeyed } = insertionKeys(doc, pageId, layerIndex(doc, pageId, at, excluded), moving.length, excluded);
  const patches: Record<NodeId, { order: string }> = { ...rekeyed };
  moving.forEach((id, i) => {
    patches[id] = { order: keys[i] as string };
  });
  return patchNodes(doc, patches);
}

/** Text of a layout's layer, or a plain box, on a slide of 1920 × 1080. */
export interface LayoutPart {
  name: string;
  box: Rect;
  text?: string;
  size?: number;
  weight?: number;
  align?: 'LEFT' | 'CENTER';
  vertical?: 'TOP' | 'MIDDLE' | 'BOTTOM';
  bulleted?: boolean;
  /** A quieter colour, for what is not the main thing. */
  quiet?: boolean;
}

export type SlideLayout = 'TITLE' | 'TITLE_BODY' | 'SECTION' | 'TWO_COLUMNS' | 'IMAGE' | 'QUOTE' | 'BIG_NUMBER' | 'BLANK';

/** The layouts a new slide can start with, in the order of the menu. They only make layers, which are then edited like any others. */
export const SLIDE_LAYOUTS: readonly { id: SlideLayout; label: string; parts: readonly LayoutPart[] }[] = [
  {
    id: 'TITLE',
    label: 'Title',
    parts: [
      { name: 'Title', text: 'Presentation title', box: { x: 140, y: 280, width: 1640, height: 320 }, size: 128, weight: 700, vertical: 'BOTTOM' },
      { name: 'Subtitle', text: 'Subtitle', box: { x: 140, y: 640, width: 1640, height: 160 }, size: 48, quiet: true },
    ],
  },
  {
    id: 'TITLE_BODY',
    label: 'Title and text',
    parts: [
      { name: 'Title', text: 'Slide title', box: { x: 140, y: 110, width: 1640, height: 130 }, size: 80, weight: 700 },
      { name: 'Body', text: 'First point\nSecond point\nThird point', box: { x: 140, y: 310, width: 1640, height: 630 }, size: 48, bulleted: true },
    ],
  },
  {
    id: 'SECTION',
    label: 'Section heading',
    parts: [{ name: 'Title', text: 'Section heading', box: { x: 140, y: 340, width: 1640, height: 400 }, size: 128, weight: 700, align: 'CENTER', vertical: 'MIDDLE' }],
  },
  {
    id: 'TWO_COLUMNS',
    label: 'Two columns',
    parts: [
      { name: 'Title', text: 'Slide title', box: { x: 140, y: 110, width: 1640, height: 130 }, size: 80, weight: 700 },
      { name: 'Left column', text: 'First column', box: { x: 140, y: 310, width: 780, height: 630 }, size: 44 },
      { name: 'Right column', text: 'Second column', box: { x: 1000, y: 310, width: 780, height: 630 }, size: 44 },
    ],
  },
  {
    id: 'IMAGE',
    label: 'Text and picture',
    parts: [
      { name: 'Title', text: 'Slide title', box: { x: 140, y: 240, width: 740, height: 260 }, size: 80, weight: 700, vertical: 'BOTTOM' },
      { name: 'Body', text: 'Text beside the picture', box: { x: 140, y: 540, width: 740, height: 400 }, size: 44, quiet: true },
      { name: 'Picture', box: { x: 960, y: 0, width: 960, height: 1080 } },
    ],
  },
  {
    id: 'QUOTE',
    label: 'Quote',
    parts: [
      { name: 'Quote', text: '“A quote worth a slide of its own.”', box: { x: 240, y: 260, width: 1440, height: 420 }, size: 88, weight: 500, vertical: 'BOTTOM' },
      { name: 'Attribution', text: 'Who said it', box: { x: 240, y: 730, width: 1440, height: 80 }, size: 40, quiet: true },
    ],
  },
  {
    id: 'BIG_NUMBER',
    label: 'Big number',
    parts: [
      { name: 'Number', text: '100', box: { x: 140, y: 260, width: 1640, height: 400 }, size: 360, weight: 700, vertical: 'BOTTOM' },
      { name: 'Caption', text: 'What the number means', box: { x: 140, y: 710, width: 1640, height: 120 }, size: 48, quiet: true },
    ],
  },
  { id: 'BLANK', label: 'Blank', parts: [] },
];

const BLACK: RGB = { r: 0.07, g: 0.07, b: 0.09 };
const WHITE: RGB = { r: 1, g: 1, b: 1 };

/** Black or white, whichever reads better on a slide's background (its top visible solid fill; white without one). */
export function slideInk(fills: readonly Paint[]): RGB {
  const top = [...fills].reverse().find((paint) => paint.visible);
  if (!top) return BLACK;
  // The middle of a gradient; pictures, patterns and shaders are taken to be dark, as white text on them mostly is.
  const colors = top.type === 'SOLID' ? [top.color] : 'stops' in top ? top.stops.map((stop) => stop.color) : [];
  if (colors.length === 0) return WHITE;
  const light = colors.reduce((sum, color) => sum + 0.299 * color.r + 0.587 * color.g + 0.114 * color.b, 0) / colors.length;
  return light > 0.55 ? BLACK : WHITE;
}

/** A new slide with the layers of a layout, sized and coloured as the slide it follows. The slide comes first. */
function makeSlide(pageId: NodeId, order: string, name: string, layoutId: SlideLayout, model?: FrameNode): LayerNode[] {
  const width = model?.width ?? SLIDE_WIDTH;
  const height = model?.height ?? SLIDE_HEIGHT;
  const fills = model ? structuredClone(model.fills) : [solidPaint(WHITE)];
  const slide = createLayer('FRAME', pageId, order, { name, width, height, fills, slideLayout: layoutId }) as FrameNode;
  const ink = slideInk(fills);
  const sx = width / SLIDE_WIDTH;
  const sy = height / SLIDE_HEIGHT;
  const parts = SLIDE_LAYOUTS.find((entry) => entry.id === layoutId)?.parts ?? [];
  const layers = parts.map((part, i) => {
    const box = { x: part.box.x * sx, y: part.box.y * sy, width: part.box.width * sx, height: part.box.height * sy };
    const common = { name: part.name, slidePart: part.name, ...box, constraints: { horizontal: 'SCALE' as const, vertical: 'SCALE' as const } };
    if (part.text === undefined) return createLayer('RECTANGLE', slide.id, `a${i}`, { ...common, fills: [solidPaint(ink, 0.12)] });
    return createLayer('TEXT', slide.id, `a${i}`, {
      ...common,
      characters: part.text,
      fontSize: Math.max(1, Math.round((part.size ?? 44) * Math.min(sx, sy))),
      fontWeight: part.weight ?? 400,
      textAlign: part.align ?? 'LEFT',
      verticalAlign: part.vertical ?? 'TOP',
      textAutoResize: 'NONE',
      listType: part.bulleted ? 'BULLETED' : 'NONE',
      fills: [solidPaint(ink, part.quiet ? 0.65 : 1)],
    });
  });
  return [slide, ...layers];
}

/** What a new slides file starts with: a title slide. */
export function starterSlides(page: PageNode): LayerNode[] {
  return makeSlide(page.id, 'a0', 'Slide 1', 'TITLE');
}

/**
 * Adds a slide after `afterId` (or at the end), with the layers of a layout.
 * It takes its size, its theme and (without one) its background from the slide before it.
 */
export function addSlide(doc: Document, pageId: NodeId, options: { afterId?: NodeId; layout?: SlideLayout } = {}): { doc: Document; id: NodeId } | null {
  if (!isSlidesPage(doc, pageId)) return null;
  const slides = slidesOf(doc, pageId);
  const found = slides.findIndex((slide) => slide.id === options.afterId);
  const index = found >= 0 ? found + 1 : slides.length;
  const taken = new Set(slides.map((slide) => slide.name));
  let number = slides.length + 1;
  while (taken.has(`Slide ${number}`)) number++;
  const { keys, rekeyed } = insertionKeys(doc, pageId, layerIndex(doc, pageId, index, new Set()), 1);
  const layout = options.layout ?? 'TITLE_BODY';
  const model = slides[index - 1] ?? slides[0];
  const room = patchNodes(doc, rekeyed);
  const theme = model?.slideTheme;
  const made = makeSlide(pageId, keys[0] as string, `Slide ${number}`, theme ? 'BLANK' : layout, model);
  const slide = made[0] as FrameNode;
  const added = theme ? addThemedSlide(room, slide, layout, theme) : setNodes(room, Object.fromEntries(made.map((layer) => [layer.id, layer])));
  return { doc: arrangeSlides(addDeckFields(added, slide.id)), id: slide.id };
}

/** Sets the speaker notes of a slide; empty text takes them away. */
export function setSlideNotes(doc: Document, id: NodeId, notes: string): Document {
  const slide = slideOf(doc, id);
  if (slide?.id !== id || (slide.slideNotes ?? '') === notes) return doc;
  return patchNodes(doc, { [id]: { slideNotes: notes === '' ? undefined : notes } });
}

/** Sets how slides give way to the next one; an instant transition is no transition, and is not kept. */
export function setSlideTransition(doc: Document, ids: readonly NodeId[], transition: Transition): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of ids) if (slideOf(doc, id)?.id === id) patches[id] = { slideTransition: transition.type === 'INSTANT' ? undefined : { ...transition, bezier: [...transition.bezier] } };
  return patchNodes(doc, patches);
}

/** Marks slides as skipped by the slide show, or not. */
export function setSlideSkipped(doc: Document, ids: readonly NodeId[], skipped: boolean): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of ids) if (slideOf(doc, id)?.id === id) patches[id] = { slideSkipped: skipped || undefined };
  return patchNodes(doc, patches);
}

/** The document as a deck is exported: only the slides shown are visible, so that a PDF of the page has one page for each of them. */
export function deckForExport(doc: Document, pageId: NodeId): Document {
  const patches: Record<NodeId, { visible: boolean }> = {};
  const shown = new Set(shownSlides(doc, pageId).map((slide) => slide.id));
  for (const id of getChildIds(doc, pageId)) if (!shown.has(id)) patches[id] = { visible: false };
  return settlePolls(settleSlideNumbers(patchNodes(doc, patches)));
}

/**
 * The deck a presentation from `startId` shows, or null when it is a
 * prototype: the page of that frame, or else the first page with something
 * to present, when it is a slides page.
 */
export function deckToPresent(doc: Document, startId?: NodeId): NodeId | null {
  const named = startId === undefined ? undefined : doc.nodes[startId];
  if (isLayer(named) && named.type === 'FRAME') {
    const pageId = getPageIdOf(doc, named.id);
    return pageId !== null && isSlidesPage(doc, pageId) ? pageId : null;
  }
  const pages = getPages(doc).filter((page) => !page.library);
  const first = pages.find((page) => page.flows.length > 0) ?? pages.find((page) => getChildIds(doc, page.id).some((id) => doc.nodes[id]?.type === 'FRAME'));
  return first && isSlidesPage(doc, first.id) ? first.id : null;
}

/** The slide the slide show goes to from a slide (which may itself be skipped): the nearest shown one after it, or before it. Null at the ends. */
export function adjacentSlide(doc: Document, pageId: NodeId, fromId: NodeId, step: 1 | -1): FrameNode | null {
  const slides = slidesOf(doc, pageId);
  const from = slides.findIndex((slide) => slide.id === fromId);
  if (from < 0) return null;
  for (let at = from + step; at >= 0 && at < slides.length; at += step) {
    const slide = slides[at] as FrameNode;
    if (!isSkipped(slide)) return slide;
  }
  return null;
}

/** A slide's number in the slide show, from 1, skipped slides not counted. A skipped slide shown anyway has that of the one before it. */
export function slideNumber(doc: Document, pageId: NodeId, slideId: NodeId): number {
  const slides = slidesOf(doc, pageId);
  const at = slides.findIndex((slide) => slide.id === slideId);
  return Math.max(1, slides.slice(0, at + 1).filter((slide) => !isSkipped(slide)).length);
}

/** What a file of another application cannot hold of the slides in a document, as a line for the list shown after saving one. */
export function slidesNotWritten(doc: Document): string[] {
  const slides = getPages(doc).flatMap((page) => slidesOf(doc, page.id));
  const out: string[] = [];
  if (slides.some((slide) => slide.slideNotes || slide.slideTransition || slide.slideSkipped)) {
    out.push('Slides: they are written as frames, without their speaker notes, their transitions and which ones the slide show skips.');
  }
  if (pollsOf(doc).length > 0) out.push('Polls: they are written as they look now, with their last results, and nobody can answer them there.');
  return out;
}
