import { describe, expect, it } from 'vitest';
import {
  addSlide,
  createDocument,
  createLayer,
  deckForExport,
  deleteNodes,
  duplicatePage,
  getPages,
  matchSlideFields,
  moveSlides,
  patchNodes,
  repairDocument,
  setSlideField,
  setSlideFooter,
  setSlideNumbers,
  setSlideSkipped,
  slideFieldOf,
  slidesOf,
  type Document,
  type NodeId,
  type SlideField,
} from './core';
import { createEditorStore } from './state/editorStore';
import { duplicateSelection } from './state/commands';

function deck(count: number): { doc: Document; pageId: NodeId; ids: NodeId[] } {
  let doc = createDocument('Deck', 'SLIDES');
  const pageId = getPages(doc)[0]?.id as NodeId;
  while (slidesOf(doc, pageId).length < count) doc = addSlide(doc, pageId)?.doc as Document;
  return { doc, pageId, ids: slidesOf(doc, pageId).map((slide) => slide.id) };
}

const texts = (doc: Document, pageId: NodeId, field: SlideField): (string | null)[] => slidesOf(doc, pageId).map((slide) => slideFieldOf(doc, slide.id, field)?.characters ?? null);

describe('slide numbers', () => {
  it('are switched on for the deck, off for a slide, and new slides follow', () => {
    const { doc, pageId, ids } = deck(3);
    let next = setSlideNumbers(doc, pageId, true);
    expect(texts(next, pageId, 'NUMBER')).toEqual(['1', '2', '3']);
    next = setSlideField(next, [ids[0] as NodeId], 'NUMBER', false);
    next = addSlide(next, pageId, { layout: 'BLANK' })?.doc as Document;
    expect(texts(next, pageId, 'NUMBER')).toEqual([null, '2', '3', '4']);
    expect(texts(setSlideField(next, [ids[0] as NodeId], 'NUMBER', true), pageId, 'NUMBER')).toEqual(['1', '2', '3', '4']);
    expect(texts(setSlideNumbers(next, pageId, false), pageId, 'NUMBER')).toEqual([null, null, null, null]);
  });

  it('are right after reordering, skipping, duplicating, deleting and undoing', () => {
    const { doc, pageId, ids } = deck(4);
    const store = createEditorStore(doc);
    const { apply } = store.getState();
    const numbers = (): (string | null)[] => texts(store.getState().doc, pageId, 'NUMBER');
    const of = (id: NodeId): string | undefined => slideFieldOf(store.getState().doc, id, 'NUMBER')?.characters;
    apply('on', (d) => setSlideNumbers(d, pageId, true));
    apply('move', (d) => moveSlides(d, [ids[3] as NodeId], 0));
    expect(numbers()).toEqual(['1', '2', '3', '4']);
    expect(of(ids[3] as NodeId)).toBe('1');
    apply('skip', (d) => setSlideSkipped(d, [ids[0] as NodeId], true));
    expect(of(ids[1] as NodeId)).toBe('2');
    store.getState().setSelection([ids[3] as NodeId]);
    duplicateSelection(store);
    expect(of(ids[1] as NodeId)).toBe('3');
    apply('delete', (d) => deleteNodes(d, [ids[3] as NodeId]));
    expect(of(ids[1] as NodeId)).toBe('2');
    store.getState().undo();
    expect(of(ids[1] as NodeId)).toBe('3');
  });

  it('are given to a slide drawn as an empty frame, and follow a drag on the canvas', () => {
    const { doc, pageId, ids } = deck(2);
    const store = createEditorStore(setSlideNumbers(doc, pageId, true));
    const frame = createLayer('FRAME', pageId, 'zz', { width: 1920, height: 1080, x: 5000, y: 0 });
    store.getState().beginGesture();
    store.getState().updateGesture((d) => ({ ...d, nodes: { ...d.nodes, [frame.id]: frame } }));
    store.getState().commitGesture('Draw');
    expect(texts(store.getState().doc, pageId, 'NUMBER')).toEqual(['1', '2', '3']);
    store.getState().beginGesture();
    store.getState().updateGesture((d) => patchNodes(d, { [ids[0] as NodeId]: { x: 2 * 2160 } }));
    store.getState().commitGesture('Drag');
    expect(slidesOf(store.getState().doc, pageId)[2]?.id).toBe(ids[0]);
    expect(texts(store.getState().doc, pageId, 'NUMBER')).toEqual(['1', '2', '3']);
  });

  it('are put right for the export even when a change of someone else left them behind', () => {
    const { doc, pageId, ids } = deck(3);
    const stale = setSlideSkipped(setSlideNumbers(doc, pageId, true), [ids[0] as NodeId], true);
    expect(texts(stale, pageId, 'NUMBER')).toEqual(['1', '2', '3']);
    expect(texts(deckForExport(stale, pageId), pageId, 'NUMBER').slice(1)).toEqual(['1', '2']);
  });
});

describe('the footer', () => {
  it('goes on every slide, and a slide that says something else keeps it', () => {
    const { doc, pageId, ids } = deck(3);
    let next = setSlideFooter(doc, pageId, 'Autumn');
    expect(texts(next, pageId, 'FOOTER')).toEqual(['Autumn', 'Autumn', 'Autumn']);
    next = setSlideField(next, [ids[1] as NodeId], 'FOOTER', false);
    next = patchNodes(next, { [slideFieldOf(next, ids[2] as NodeId, 'FOOTER')?.id as NodeId]: { characters: 'Mine' } });
    next = setSlideFooter(next, pageId, 'Winter');
    expect(texts(next, pageId, 'FOOTER')).toEqual(['Winter', null, 'Mine']);
    expect(texts(setSlideFooter(next, pageId, ''), pageId, 'FOOTER')).toEqual([null, null, null]);
  });

  it('and number can take the look of one slide everywhere', () => {
    const { doc, pageId, ids } = deck(2);
    let next = setSlideNumbers(doc, pageId, true);
    const first = slideFieldOf(next, ids[0] as NodeId, 'NUMBER')?.id as NodeId;
    next = matchSlideFields(patchNodes(next, { [first]: { x: 10, y: 20, fontSize: 60 } }), ids[0] as NodeId);
    expect(slideFieldOf(next, ids[1] as NodeId, 'NUMBER')).toMatchObject({ x: 10, y: 20, fontSize: 60, characters: '2' });
  });
});

it('the settings are read from a file, checked, and copied with the page', () => {
  const { doc, pageId } = deck(1);
  const on = setSlideFooter(setSlideNumbers(doc, pageId, true), pageId, 'Foot');
  const read = repairDocument(JSON.parse(JSON.stringify(on))).doc;
  expect(read.nodes[pageId]).toMatchObject({ slideNumbers: true, slideFooter: 'Foot' });
  expect(texts(read, pageId, 'NUMBER')).toEqual(['1']);
  const copy = duplicatePage(on, pageId);
  expect(copy?.doc.nodes[copy.id]).toMatchObject({ slideNumbers: true, slideFooter: 'Foot' });
  const bad = JSON.parse(JSON.stringify(on)) as { nodes: Record<string, Record<string, unknown>> };
  Object.assign(bad.nodes[pageId] as object, { slideNumbers: 'yes', slideFooter: 'x'.repeat(9000) });
  for (const node of Object.values(bad.nodes)) if (node.slideField) node.slideField = 'EVIL';
  const repaired = repairDocument(bad).doc;
  expect(repaired.nodes[pageId]).not.toHaveProperty('slideNumbers');
  expect((repaired.nodes[pageId] as { slideFooter?: string }).slideFooter).toHaveLength(500);
  expect(texts(repaired, pageId, 'NUMBER')).toEqual([null]);
});
