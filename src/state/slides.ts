import { addPoll, addSlide, getWorldBounds, isSkipped, isSlidesPage, moveSlides, setSlideSkipped, slideOf, slidesOf, type NodeId, type SlideLayout } from '../core';
import { fitRect, visibleRect } from '../engine/viewport';
import type { EditorState, EditorStore } from './editorStore';

/** Working on a deck (core/slides/slides.ts) in the editor: which slide is the current one, and the slide commands. */

type View = Pick<EditorState, 'doc' | 'pageId' | 'selection' | 'viewport' | 'canvasSize'>;

export const onSlidesPage = (state: Pick<EditorState, 'doc' | 'pageId'>): boolean => isSlidesPage(state.doc, state.pageId);

/**
 * The slide being worked on: the one the selection is in, or else the one
 * nearest the middle of the canvas. Null on a page without slides.
 */
export function currentSlideId(state: View): NodeId | null {
  if (!onSlidesPage(state)) return null;
  const selected = slideOf(state.doc, state.selection[0]);
  if (selected) return selected.id;
  const view = visibleRect(state.viewport, state.canvasSize);
  const x = view.x + view.width / 2;
  const y = view.y + view.height / 2;
  let nearest: NodeId | null = null;
  let least = Infinity;
  for (const slide of slidesOf(state.doc, state.pageId)) {
    const distance = Math.hypot(slide.x + slide.width / 2 - x, slide.y + slide.height / 2 - y);
    if (distance < least) {
      least = distance;
      nearest = slide.id;
    }
  }
  return nearest;
}

/** The slides a slide command acts on: the selected ones, or the current one. */
export function targetSlides(state: View): NodeId[] {
  const selected = state.selection.filter((id) => slideOf(state.doc, id)?.id === id);
  if (selected.length > 0) return selected;
  const current = currentSlideId(state);
  return current === null ? [] : [current];
}

/** Shows a slide as big as the canvas allows. */
export function zoomToSlide(store: EditorStore, id: NodeId): void {
  const { doc, canvasSize, setViewport } = store.getState();
  if (!doc.nodes[id] || canvasSize.width === 0) return;
  setViewport(fitRect(getWorldBounds(doc, id), canvasSize, 72, 4));
}

/** Goes to a slide: selects and shows it. */
export function goToSlide(store: EditorStore, id: NodeId): void {
  store.getState().setSelection([id]);
  zoomToSlide(store, id);
}

/** Adds a slide after the current one and goes to it. */
export function newSlide(store: EditorStore, layout?: SlideLayout): void {
  const state = store.getState();
  if (state.readOnly) return;
  const afterId = currentSlideId(state) ?? undefined;
  let created: NodeId | null = null;
  state.apply('New slide', (doc) => {
    const out = addSlide(doc, state.pageId, { afterId, layout });
    created = out?.id ?? null;
    return out?.doc ?? doc;
  });
  if (created !== null) goToSlide(store, created);
}

/** Adds a poll to the current slide when it is empty, or on a slide of its own after it, and selects it. */
export function newPoll(store: EditorStore): void {
  const state = store.getState();
  if (state.readOnly) return;
  let created: NodeId | null = null;
  state.apply('Add a poll', (doc) => {
    const out = addPoll(doc, state.pageId, currentSlideId(state));
    created = out?.id ?? null;
    return out?.doc ?? doc;
  });
  const slide = created === null ? null : slideOf(store.getState().doc, created);
  if (created === null || !slide) return;
  store.getState().setSelection([created]);
  zoomToSlide(store, slide.id);
}

/** Skips the selected slides (or the current one) in the slide show, or shows them again when all are skipped. */
export function toggleSkipSlides(store: EditorStore, ids = targetSlides(store.getState())): void {
  const { doc, apply } = store.getState();
  const skip = !ids.every((id) => slideOf(doc, id)?.slideSkipped === true);
  apply(skip ? 'Skip slide' : 'Show slide', (d) => setSlideSkipped(d, ids, skip));
}

/** Moves slides one place towards the start (-1) or the end (1) of the deck. */
export function shiftSlides(store: EditorStore, ids: readonly NodeId[], step: 1 | -1): void {
  const { doc, pageId, apply } = store.getState();
  const first = slidesOf(doc, pageId).findIndex((slide) => ids.includes(slide.id));
  if (first < 0) return;
  apply(step === 1 ? 'Move slide down' : 'Move slide up', (d) => moveSlides(d, ids, Math.max(0, first + step)));
}

/** The first slide the slide show would show. */
export function firstShownSlide(state: Pick<EditorState, 'doc' | 'pageId'>): NodeId | null {
  return slidesOf(state.doc, state.pageId).find((slide) => !isSkipped(slide))?.id ?? null;
}
