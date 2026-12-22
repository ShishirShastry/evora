import { describe, expect, it } from 'vitest';
import {
  addPage,
  addSlide,
  adjacentSlide,
  approximateMeasurer,
  createDocument,
  createLayer,
  DEFAULT_TRANSITION,
  deckForExport,
  deckToPresent,
  exportTargetsOf,
  getChildIds,
  getPages,
  setNodes,
  isLayer,
  moveSlides,
  repairDocument,
  Player,
  setSlideNotes,
  setSlideSkipped,
  setSlideTransition,
  SLIDE_GAP,
  SLIDE_HEIGHT,
  SLIDE_LAYOUTS,
  SLIDE_WIDTH,
  slideNumber,
  slideOf,
  slidesNotWritten,
  slidesOf,
  type Document,
  type FrameNode,
  type LayerNode,
  type NodeId,
  type PageNode,
} from './core';
import { duplicateSelection } from './state/commands';
import { createEditorStore } from './state/editorStore';
import { currentSlideId, firstShownSlide, goToSlide, newSlide, shiftSlides, toggleSkipSlides } from './state/slides';
import { createShowKeys, presenterAddress, presenterSession } from './ui/slides/showControl';
import { formatElapsed } from './ui/slides/PresenterView';
import { presentFrom } from './ui/prototype/links';

/** A deck of `count` slides named A, B, C and so on. */
function deck(count: number): { doc: Document; pageId: NodeId; ids: NodeId[] } {
  let doc = createDocument('Deck', 'SLIDES');
  const pageId = getPages(doc)[0]?.id as NodeId;
  while (slidesOf(doc, pageId).length < count) doc = addSlide(doc, pageId)?.doc as Document;
  const nodes = { ...doc.nodes };
  slidesOf(doc, pageId).forEach((slide, i) => {
    nodes[slide.id] = { ...slide, name: String.fromCharCode(65 + i) };
  });
  doc = { ...doc, nodes };
  return { doc, pageId, ids: slidesOf(doc, pageId).map((slide) => slide.id) };
}

const withLayer = (doc: Document, layer: LayerNode): Document => setNodes(doc, { [layer.id]: layer });
const names = (doc: Document, pageId: NodeId): string => slidesOf(doc, pageId).map((slide) => slide.name).join('');
const slide = (doc: Document, id: NodeId): FrameNode => slideOf(doc, id) as FrameNode;

describe('a deck', () => {
  it('starts with a title slide', () => {
    const { doc, pageId, ids } = deck(1);
    expect(slide(doc, ids[0] as NodeId)).toMatchObject({ width: SLIDE_WIDTH, height: SLIDE_HEIGHT, x: 0, y: 0 });
    expect(getChildIds(doc, ids[0] as NodeId).map((id) => doc.nodes[id]?.name)).toEqual(['Title', 'Subtitle']);
    expect(slidesOf(doc, pageId)).toHaveLength(1);
  });

  it('has no slides on a page of another kind', () => {
    const doc = createDocument('Design');
    expect(addSlide(doc, getPages(doc)[0]?.id as NodeId)).toBeNull();
  });

  it('adds each layout after the given slide, in the colours and size of that slide', () => {
    const { doc, pageId, ids } = deck(2);
    const dark = { ...doc, nodes: { ...doc.nodes, [ids[0] as NodeId]: { ...slide(doc, ids[0] as NodeId), width: 960, height: 540, fills: [{ ...(slide(doc, ids[0] as NodeId).fills[0] as object), color: { r: 0, g: 0, b: 0 } }] } } } as Document;
    for (const { id: layout, parts } of SLIDE_LAYOUTS) {
      const out = addSlide(dark, pageId, { afterId: ids[0], layout }) as { doc: Document; id: NodeId };
      expect(slidesOf(out.doc, pageId).map((each) => each.id)).toEqual([ids[0], out.id, ids[1]]);
      expect(slide(out.doc, out.id)).toMatchObject({ width: 960, height: 540 });
      const layers = getChildIds(out.doc, out.id).map((id) => out.doc.nodes[id]);
      expect(layers).toHaveLength(parts.length);
      for (const layer of layers) if (isLayer(layer) && layer.type === 'TEXT') expect(layer.fills[0], layout).toMatchObject({ color: { r: 1, g: 1, b: 1 } });
    }
  });

  it('lies in rows of five, in the order of the deck', () => {
    const { doc, ids } = deck(7);
    expect(ids.map((id) => [slide(doc, id).x / (SLIDE_WIDTH + SLIDE_GAP), slide(doc, id).y / (SLIDE_HEIGHT + SLIDE_GAP)])).toEqual([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [0, 1], [1, 1]]);
  });

  it('moves slides together, keeping their order', () => {
    const { doc, pageId, ids } = deck(5);
    expect(names(moveSlides(doc, [ids[0] as NodeId, ids[2] as NodeId], 3), pageId)).toBe('BDEAC');
    expect(names(moveSlides(doc, [ids[4] as NodeId], 0), pageId)).toBe('EABCD');
    expect(moveSlides(doc, [ids[1] as NodeId], 1)).toBe(doc);
  });

  it('keeps notes, transitions and skips in the file, and drops what is not valid', () => {
    const { doc, ids } = deck(1);
    const id = ids[0] as NodeId;
    let next = setSlideNotes(doc, id, 'Breathe.');
    next = setSlideTransition(next, [id], { ...DEFAULT_TRANSITION, type: 'DISSOLVE', duration: 400 });
    next = setSlideSkipped(next, [id], true);
    const read = repairDocument(JSON.parse(JSON.stringify(next))).doc;
    expect(slide(read, id)).toMatchObject({ slideNotes: 'Breathe.', slideSkipped: true, slideTransition: { type: 'DISSOLVE', duration: 400 } });
    expect(slidesOf(read, slide(read, id).parentId)).toHaveLength(1);
    // Set back, nothing of them is left.
    const bare = setSlideSkipped(setSlideTransition(setSlideNotes(read, id, ''), [id], { ...DEFAULT_TRANSITION, type: 'INSTANT' }), [id], false);
    for (const key of ['slideNotes', 'slideTransition', 'slideSkipped'] as const) expect(slide(bare, id)[key], key).toBeUndefined();
  });

  it('exports the slides shown, and nothing else on the page', () => {
    const { doc, pageId, ids } = deck(3);
    const loose = withLayer(doc, createLayer('RECTANGLE', pageId, 'z', { name: 'Loose' }));
    const out = deckForExport(setSlideSkipped(loose, [ids[1] as NodeId], true), pageId);
    expect(getChildIds(out, pageId).filter((id) => (out.nodes[id] as FrameNode).visible)).toEqual([ids[0], ids[2]]);
    expect(exportTargetsOf(out, [pageId])).toEqual([]);
  });
});

describe('the editor on a deck', () => {
  const editor = (count: number) => {
    const { doc, pageId, ids } = deck(count);
    const store = createEditorStore(doc);
    store.setState({ canvasSize: { width: 1000, height: 700 } });
    return { store, pageId, ids };
  };

  it('adds a slide after the current one, goes to it, and undoes it in one step', () => {
    const { store, pageId, ids } = editor(3);
    goToSlide(store, ids[0] as NodeId);
    newSlide(store);
    const state = store.getState();
    expect(slidesOf(state.doc, pageId)).toHaveLength(4);
    expect(slidesOf(state.doc, pageId)[1]?.id).toBe(state.selection[0]);
    expect(currentSlideId(state)).toBe(state.selection[0]);
    state.undo();
    expect(names(store.getState().doc, pageId)).toBe('ABC');
  });

  it('puts a slide dragged on the canvas at the place it was dropped at', () => {
    const { store, pageId, ids } = editor(4);
    const state = store.getState();
    state.beginGesture();
    state.updateGesture((doc) => ({ ...doc, nodes: { ...doc.nodes, [ids[0] as NodeId]: { ...slide(doc, ids[0] as NodeId), x: 2 * (SLIDE_WIDTH + SLIDE_GAP) + 100, y: 60 } } }));
    store.getState().commitGesture('Move');
    expect(names(store.getState().doc, pageId)).toBe('BCAD');
    expect(slide(store.getState().doc, ids[0] as NodeId)).toMatchObject({ x: 2 * (SLIDE_WIDTH + SLIDE_GAP), y: 0 });
    store.getState().undo();
    expect(names(store.getState().doc, pageId)).toBe('ABCD');
  });

  it('duplicates a slide right after itself, with its notes', () => {
    const { store, pageId, ids } = editor(3);
    store.getState().apply('Notes', (doc) => setSlideNotes(doc, ids[0] as NodeId, 'Hello'));
    goToSlide(store, ids[0] as NodeId);
    duplicateSelection(store);
    const { doc, selection } = store.getState();
    expect(slidesOf(doc, pageId).map((each) => each.id)).toEqual([ids[0], selection[0], ids[1], ids[2]]);
    expect(slide(doc, selection[0] as NodeId)).toMatchObject({ x: SLIDE_WIDTH + SLIDE_GAP, y: 0, slideNotes: 'Hello' });
  });

  it('says what a .fig or Sketch file leaves out', () => {
    const { doc, ids } = deck(1);
    expect(slidesNotWritten(doc)).toEqual([]);
    expect(slidesNotWritten(setSlideNotes(doc, ids[0] as NodeId, 'Hello'))).toHaveLength(1);
  });

  it('reorders by steps and skips', () => {
    const { store, pageId, ids } = editor(3);
    shiftSlides(store, [ids[0] as NodeId], 1);
    expect(names(store.getState().doc, pageId)).toBe('BAC');
    shiftSlides(store, [ids[0] as NodeId], -1);
    shiftSlides(store, [ids[0] as NodeId], -1);
    expect(names(store.getState().doc, pageId)).toBe('ABC');
    toggleSkipSlides(store, [ids[0] as NodeId]);
    expect(firstShownSlide(store.getState())).toBe(ids[1]);
    store.getState().setSelection([]);
    expect(presentFrom(store.getState())).toBe(ids[1]);
    toggleSkipSlides(store, [ids[0] as NodeId]);
    expect(firstShownSlide(store.getState())).toBe(ids[0]);
  });
});

describe('the slide show', () => {
  it('passes over skipped slides and does not count them', () => {
    const { doc, pageId, ids } = deck(4);
    const [a, b, c, d] = ids as [NodeId, NodeId, NodeId, NodeId];
    const next = setSlideSkipped(doc, [b, d], true);
    expect(adjacentSlide(next, pageId, a, 1)?.id).toBe(c);
    expect(adjacentSlide(next, pageId, c, 1)).toBeNull();
    expect(adjacentSlide(next, pageId, c, -1)?.id).toBe(a);
    // From a skipped slide, presented on purpose.
    expect(adjacentSlide(next, pageId, b, 1)?.id).toBe(c);
    expect(slideNumber(next, pageId, c)).toBe(2);
  });

  it('is for slides pages; a prototype stays a prototype', () => {
    const { doc, pageId, ids } = deck(1);
    expect(deckToPresent(doc)).toBe(pageId);
    // A second page, of the ordinary kind.
    const added = addPage(doc);
    const page = added.id;
    const both = { ...added.doc, nodes: { ...added.doc.nodes, [page]: { ...added.doc.nodes[page], pageKind: undefined } as PageNode } };
    const frame = createLayer('FRAME', page, 'a0', { name: 'Screen' });
    const mixed = withLayer(both, frame);
    expect(deckToPresent(mixed, frame.id)).toBeNull();
    expect(deckToPresent(mixed, ids[0])).toBe(pageId);
    expect(deckToPresent(createDocument('Design'))).toBeNull();
  });

  it('goes to a slide with the transition it is given', () => {
    const { doc, ids } = deck(2);
    const player = new Player({ doc, startId: ids[0] as NodeId, measurer: approximateMeasurer, viewport: null });
    player.advance(0);
    expect(player.goTo(ids[1] as NodeId, { ...DEFAULT_TRANSITION, type: 'DISSOLVE', duration: 300 })).toBe(true);
    player.advance(100);
    expect(player.busy).toBe(true);
    player.advance(500);
    expect(player.busy).toBe(false);
    expect(player.screenId).toBe(ids[1]);
  });

  it('reads its keys, with a number and Enter for a slide', () => {
    let now = 0;
    const read = createShowKeys(() => now);
    expect(read({ key: 'ArrowRight' })).toEqual({ do: 'next' });
    expect(read({ key: 'PageUp' })).toEqual({ do: 'previous' });
    expect(read({ key: 'B' })).toEqual({ do: 'blank' });
    expect(read({ key: 'f', ctrlKey: true })).toBeNull();
    expect(read({ key: '1' })).toBeNull();
    expect(read({ key: '2' })).toBeNull();
    expect(read({ key: 'Enter' })).toEqual({ do: 'number', number: 12 });
    read({ key: '4' });
    now = 10_000;
    expect(read({ key: 'Enter' })).toEqual({ do: 'next' });
  });

  it('gives the presenter view an address of its own', () => {
    const address = presenterAddress('https://evora.test/app#/doc/abc/present/s1?hide-ui=1', 'xyz_1');
    expect(address).toBe('https://evora.test/app#/doc/abc/present/s1?presenter=xyz_1');
    expect(presenterSession(new URL(address).hash)).toBe('xyz_1');
    expect(presenterSession('#/doc/abc/present/s1')).toBeNull();
    expect(presenterSession('#/doc/abc/present?presenter=<b>')).toBeNull();
  });

  it('writes the time gone', () => {
    expect([formatElapsed(-5), formatElapsed(65_000), formatElapsed(3_845_000)]).toEqual(['0:00', '1:05', '1:04:05']);
  });
});
