import { createLayer, solidPaint } from '../document/factory';
import { createId } from '../ids';
import { patchNodes, setNodes } from '../document/mutate';
import { isPage, type Document, type FrameNode, type LayerNode, type NodeId, type PageNode, type SlideField, type TextNode } from '../document/schema';
import { nodesThat } from '../scene/facts';
import { insertionKeys, topIndex } from '../ops/ordering';
import { getChildIds, getDescendantIds, getPages } from '../scene/tree';
import { setTextCharacters } from '../text/ranges';
import { themedField } from './themes';
import { isSlidesPage, slideInk, slideNumber, slideOf, slidesOf, SLIDE_HEIGHT, SLIDE_WIDTH } from './slides';

/**
 * Slide numbers and footers. Both are ordinary text layers marked with
 * `slideField`, so they show, export and are styled like any other. The page
 * says whether the deck has them (`slideNumbers`, `slideFooter`); a slide has
 * its own as long as the layer is on it, so deleting the layer is one way of
 * switching it off there. What a number says is put right by
 * `settleSlideNumbers`, which the store runs after every edit, and which the
 * slide show and the export run again: changes of two people at the same
 * moment may leave a number behind until then.
 */

/** Where a new number and footer lie on a slide of 1920 × 1080, below everything the layouts make. */
const PLACES: Record<SlideField, { name: string; x: number; width: number; align: 'LEFT' | 'RIGHT' }> = {
  NUMBER: { name: 'Slide number', x: 1600, width: 180, align: 'RIGHT' },
  FOOTER: { name: 'Footer', x: 140, width: 1300, align: 'LEFT' },
};
const TOP = 990;
const HEIGHT = 44;
const SIZE = 28;

const deckOf = (doc: Document, pageId: NodeId): PageNode | null => {
  const page = doc.nodes[pageId];
  return isSlidesPage(doc, pageId) && isPage(page) ? page : null;
};

/** Every number and footer of the document. */
const fieldIds = (doc: Document): ReadonlySet<NodeId> => nodesThat(doc.nodes, 'slideFields', (node) => node.type === 'TEXT' && node.slideField !== undefined);

/** The layer that is a slide's number or footer; null when it has none. */
export function slideFieldOf(doc: Document, slideId: NodeId, field: SlideField): TextNode | null {
  for (const id of getDescendantIds(doc, slideId)) {
    const node = doc.nodes[id];
    if (node?.type === 'TEXT' && node.slideField === field) return node;
  }
  return null;
}

/** Makes every slide number say the number its slide has in the slide show. The same document when all do. */
export function settleSlideNumbers(doc: Document): Document {
  let next = doc;
  for (const id of [...fieldIds(doc)]) {
    const node = doc.nodes[id];
    if (node?.type !== 'TEXT' || node.slideField !== 'NUMBER') continue;
    const slide = slideOf(doc, id);
    if (slide) next = setTextCharacters(next, id, String(slideNumber(doc, slide.parentId, slide.id)));
  }
  return next;
}

/** A number or footer for a slide: like that of another slide when there is one, or else in the colours of this one. */
function makeField(doc: Document, slide: FrameNode, order: string, field: SlideField, characters: string, model: TextNode | null, modelSlide: FrameNode | null): TextNode {
  if (model && modelSlide && modelSlide.width > 0 && modelSlide.height > 0) {
    const sx = slide.width / modelSlide.width;
    const sy = slide.height / modelSlide.height;
    const copy: TextNode = { ...structuredClone(model), id: createId(), parentId: slide.id, order, x: model.x * sx, y: model.y * sy, width: model.width * sx, height: model.height * sy, characters, styleRanges: [], visible: true };
    return themedField(doc, slide, copy, modelSlide);
  }
  const place = PLACES[field];
  const sx = slide.width / SLIDE_WIDTH;
  const sy = slide.height / SLIDE_HEIGHT;
  const made = createLayer('TEXT', slide.id, order, {
    name: place.name,
    x: place.x * sx,
    y: TOP * sy,
    width: place.width * sx,
    height: HEIGHT * sy,
    characters,
    fontSize: Math.max(1, Math.round(SIZE * Math.min(sx, sy))),
    textAlign: place.align,
    verticalAlign: 'MIDDLE',
    textAutoResize: 'NONE',
    constraints: { horizontal: 'SCALE', vertical: 'SCALE' },
    fills: [solidPaint(slideInk(slide.fills), 0.65)],
    slideField: field,
  }) as TextNode;
  return themedField(doc, slide, made);
}

/** Puts a number or footer on those of these slides of one page that have none. */
function addField(doc: Document, pageId: NodeId, slideIds: readonly NodeId[], field: SlideField): Document {
  const page = deckOf(doc, pageId);
  if (!page) return doc;
  const slides = slidesOf(doc, pageId);
  // Only one lying directly on its slide says where such a layer goes.
  let model: TextNode | null = null;
  let modelSlide: FrameNode | null = null;
  const existing = new Map(slides.map((slide) => [slide.id, slideFieldOf(doc, slide.id, field)]));
  let next = doc;
  slides.forEach((slide, index) => {
    const held = existing.get(slide.id);
    if (held) {
      if (held.parentId === slide.id) [model, modelSlide] = [held, slide];
      return;
    }
    if (!slideIds.includes(slide.id)) return;
    if (!model) {
      // None before it: the first one after it.
      const later = slides.slice(index + 1).find((other) => existing.get(other.id)?.parentId === other.id);
      if (later) [model, modelSlide] = [existing.get(later.id) as TextNode, later];
    }
    const { keys, rekeyed } = insertionKeys(next, slide.id, topIndex(next, slide.id), 1);
    const text = field === 'NUMBER' ? String(slideNumber(doc, pageId, slide.id)) : (page.slideFooter ?? '');
    const layer = makeField(next, slide, keys[0] as string, field, text, model, modelSlide);
    next = setNodes(patchNodes(next, rekeyed), { [layer.id]: layer });
  });
  return next;
}

function removeField(doc: Document, slideIds: readonly NodeId[], field: SlideField): Document {
  const gone: Record<NodeId, null> = {};
  for (const slideId of slideIds) {
    for (const id of getDescendantIds(doc, slideId)) {
      const node = doc.nodes[id];
      if (node?.type === 'TEXT' && node.slideField === field) gone[id] = null;
    }
  }
  return setNodes(doc, gone);
}

/** Switches slide numbers on or off for the whole deck: every slide gets or loses its own, and new slides follow. */
export function setSlideNumbers(doc: Document, pageId: NodeId, on: boolean): Document {
  if (!deckOf(doc, pageId)) return doc;
  const all = slidesOf(doc, pageId).map((slide) => slide.id);
  const next = patchNodes(doc, { [pageId]: { slideNumbers: on || undefined } });
  return on ? addField(next, pageId, all, 'NUMBER') : removeField(next, all, 'NUMBER');
}

/**
 * Sets the footer of the deck; empty text takes it away. A slide without the
 * footer stays without it when only the text changes, and a footer somebody
 * wrote something else into keeps that.
 */
export function setSlideFooter(doc: Document, pageId: NodeId, text: string): Document {
  const page = deckOf(doc, pageId);
  const before = page?.slideFooter ?? '';
  if (!page || before === text) return doc;
  const all = slidesOf(doc, pageId).map((slide) => slide.id);
  let next = patchNodes(doc, { [pageId]: { slideFooter: text || undefined } });
  if (text === '') return removeField(next, all, 'FOOTER');
  if (before === '') return addField(next, pageId, all, 'FOOTER');
  for (const slideId of all) {
    const held = slideFieldOf(next, slideId, 'FOOTER');
    if (held?.characters === before) next = setTextCharacters(next, held.id, text);
  }
  return next;
}

/** Puts the number or footer on some slides, or takes it off them. */
export function setSlideField(doc: Document, slideIds: readonly NodeId[], field: SlideField, on: boolean): Document {
  const slides = slideIds.filter((id) => slideOf(doc, id)?.id === id);
  if (!on) return removeField(doc, slides, field);
  const pageId = slideOf(doc, slides[0])?.parentId;
  return pageId === undefined ? doc : addField(doc, pageId, slides, field);
}

/** Makes the numbers and footers of every other slide look, and lie, as those of one slide do. */
export function matchSlideFields(doc: Document, slideId: NodeId): Document {
  const from = slideOf(doc, slideId);
  if (from?.id !== slideId) return doc;
  let next = doc;
  for (const field of ['NUMBER', 'FOOTER'] as const) {
    const model = slideFieldOf(doc, slideId, field);
    if (!model || model.parentId !== slideId) continue;
    const changed: Record<NodeId, LayerNode> = {};
    for (const slide of slidesOf(doc, from.parentId)) {
      const held = slide.id === slideId ? null : slideFieldOf(doc, slide.id, field);
      if (held?.parentId === slide.id) changed[held.id] = { ...makeField(next, slide, held.order, field, held.characters, model, from), id: held.id };
    }
    next = setNodes(next, changed);
  }
  return next;
}

/** Gives a slide what the deck puts on every slide. */
export function addDeckFields(doc: Document, slideId: NodeId): Document {
  const slide = slideOf(doc, slideId);
  const page = slide && deckOf(doc, slide.parentId);
  if (!slide || !page) return doc;
  let next = doc;
  if (page.slideFooter) next = addField(next, page.id, [slideId], 'FOOTER');
  if (page.slideNumbers) next = addField(next, page.id, [slideId], 'NUMBER');
  return next;
}

/** After an edit: a slide that was drawn as an empty frame gets the number and footer of the deck, and every number is put right. */
export function settleSlideFields(before: Document, doc: Document): Document {
  let next = doc;
  for (const page of getPages(doc)) {
    if (!page.slideNumbers && !page.slideFooter) continue;
    for (const slide of slidesOf(doc, page.id)) if (!before.nodes[slide.id] && getChildIds(doc, slide.id).length === 0) next = addDeckFields(next, slide.id);
  }
  return settleSlideNumbers(next);
}

/** What a page's copy keeps of the deck's settings. */
export function deckSettings(page: PageNode): Partial<PageNode> {
  return { ...(page.slideNumbers ? { slideNumbers: true } : {}), ...(page.slideFooter ? { slideFooter: page.slideFooter } : {}) };
}
