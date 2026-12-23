import { describe, expect, it } from 'vitest';
import {
  addSlide,
  contrastRatio,
  createDocument,
  createLayer,
  getChildIds,
  getPages,
  patchNodes,
  repairDocument,
  setNodes,
  setSlideNumbers,
  setSlideTheme,
  setVariableValue,
  slideFieldOf,
  SLIDE_LAYOUTS,
  SLIDE_THEMES,
  slidesOf,
  solidPaint,
  themedText,
  type Document,
  type FrameNode,
  type LayerNode,
  type NodeId,
  type RGB,
  type TextNode,
} from './core';
import { createEditorStore, type EditorStore } from './state/editorStore';

/** A deck in the editor with a slide of every layout. */
function everyLayout(): { store: EditorStore; pageId: NodeId; ids: NodeId[] } {
  let doc = createDocument('Deck', 'SLIDES');
  const pageId = getPages(doc)[0]?.id as NodeId;
  for (const { id } of SLIDE_LAYOUTS) doc = addSlide(doc, pageId, { layout: id })?.doc as Document;
  return { store: createEditorStore(doc), pageId, ids: slidesOf(doc, pageId).map((slide) => slide.id) };
}
const part = (store: EditorStore, slideId: NodeId, name: string): LayerNode => {
  const { doc } = store.getState();
  return getChildIds(doc, slideId).map((id) => doc.nodes[id] as LayerNode).find((layer) => layer.name === name) as LayerNode;
};
const color = (layer: LayerNode): RGB => (layer.fills[0] as { color: RGB }).color;
const theme = (id: string): (typeof SLIDE_THEMES)[number] => SLIDE_THEMES.find((each) => each.id === id) as (typeof SLIDE_THEMES)[number];
/** What a slide looks like, without IDs. */
const look = (doc: Document, slideId: NodeId): unknown =>
  [doc.nodes[slideId] as LayerNode, ...getChildIds(doc, slideId).map((id) => doc.nodes[id] as LayerNode)].map((layer) => ({ ...layer, id: '', parentId: '', order: '', x: layer.type === 'FRAME' ? 0 : layer.x, y: layer.type === 'FRAME' ? 0 : layer.y, name: layer.type === 'FRAME' ? '' : layer.name }));

describe('themes', () => {
  it('are readable: text on its background, quiet text too', () => {
    for (const { id, colors } of SLIDE_THEMES) {
      expect(contrastRatio(colors.TEXT, colors.BACKGROUND), id).toBeGreaterThan(7);
      expect(contrastRatio(colors.QUIET, colors.BACKGROUND), id).toBeGreaterThan(4.5);
      expect(contrastRatio(colors.ON_ACCENT, colors.ACCENT), id).toBeGreaterThan(4.5);
    }
  });

  it('restyle every layout, and lead to the same slides whichever theme came before', () => {
    for (const { id } of SLIDE_THEMES) {
      const direct = everyLayout();
      direct.store.getState().apply('Theme', (d) => setSlideTheme(d, direct.ids, id));
      const round = everyLayout();
      for (const other of SLIDE_THEMES) round.store.getState().apply('Theme', (d) => setSlideTheme(d, round.ids, other.id));
      round.store.getState().apply('Theme', (d) => setSlideTheme(d, round.ids, id));
      direct.ids.forEach((slideId, i) => expect(look(round.store.getState().doc, round.ids[i] as NodeId), `${id} ${i}`).toEqual(look(direct.store.getState().doc, slideId)));
      // A slide added to the themed deck is as one that was themed.
      const last = direct.ids[2] as NodeId;
      let added = '';
      direct.store.getState().apply('Add', (d) => {
        const out = addSlide(d, direct.pageId, { layout: 'TITLE_BODY', afterId: last });
        added = out?.id ?? '';
        return out?.doc ?? d;
      });
      expect(look(direct.store.getState().doc, added), id).toEqual(look(direct.store.getState().doc, last));
    }
  });

  it('leave alone what somebody styled, moved or drew by hand', () => {
    const { store, ids } = everyLayout();
    const { apply } = store.getState();
    apply('Theme', (d) => setSlideTheme(d, ids, 'PAPER'));
    const slideId = ids[2] as NodeId;
    const red = { r: 1, g: 0, b: 0 };
    const title = part(store, slideId, 'Title').id;
    const body = part(store, slideId, 'Body').id;
    const drawn = createLayer('RECTANGLE', slideId, 'zz', { name: 'Mine', fills: [solidPaint(red)] });
    apply('Hand', (d) => patchNodes(setNodes(d, { [drawn.id]: drawn }), { [title]: { fills: [solidPaint(red)], fontSize: 99 }, [body]: { x: 300 } }));
    apply('Theme', (d) => setSlideTheme(d, ids, 'NIGHT'));
    const night = theme('NIGHT');
    expect(part(store, slideId, 'Title')).toMatchObject({ fontSize: 99, fontFamily: 'Space Grotesk', fontWeight: 700 });
    expect(color(part(store, slideId, 'Title'))).toEqual(red);
    expect(part(store, slideId, 'Body')).toMatchObject({ x: 300 });
    expect(color(part(store, slideId, 'Body'))).toEqual(night.colors.TEXT);
    expect(color(part(store, slideId, 'Mine'))).toEqual(red);
    expect(color(store.getState().doc.nodes[slideId] as LayerNode)).toEqual(night.colors.BACKGROUND);
    // A background somebody chose stays too.
    apply('Hand', (d) => patchNodes(d, { [slideId]: { fills: [solidPaint(red)] } }));
    apply('Theme', (d) => setSlideTheme(d, ids, 'MEADOW'));
    expect(color(store.getState().doc.nodes[slideId] as LayerNode)).toEqual(red);
  });

  it('restyle slides made before slides knew their layout, and plain texts written on them', () => {
    const { store, ids } = everyLayout();
    const { apply } = store.getState();
    const slideId = ids[2] as NodeId;
    const text = createLayer('TEXT', slideId, 'zz', { name: 'Note', characters: 'Hi' });
    apply('Old', (d) => {
      const nodes = { ...d.nodes, [text.id]: text };
      for (const id of Object.keys(nodes)) {
        const { slidePart: _part, slideLayout: _layout, ...rest } = nodes[id] as FrameNode;
        nodes[id] = rest as LayerNode;
      }
      return { ...d, nodes };
    });
    apply('Theme', (d) => setSlideTheme(d, ids, 'NIGHT'));
    expect(part(store, slideId, 'Title')).toMatchObject({ fontFamily: 'Space Grotesk', slidePart: 'Title' });
    expect(store.getState().doc.nodes[slideId]).toMatchObject({ slideLayout: 'TITLE_BODY' });
    expect(color(part(store, slideId, 'Note'))).toEqual(theme('NIGHT').colors.TEXT);
    const typed = createLayer('TEXT', slideId, 'zzz', themedText(store.getState().doc, slideId));
    expect(color(typed)).toEqual(theme('NIGHT').colors.TEXT);
  });

  it('are colours of the file: changing one changes the deck, and numbers have them too', () => {
    const { store, pageId, ids } = everyLayout();
    const { apply } = store.getState();
    apply('Theme', (d) => setSlideTheme(d, ids, 'HARBOUR'));
    apply('Numbers', (d) => setSlideNumbers(d, pageId, true));
    const number = (index: number): TextNode => slideFieldOf(store.getState().doc, ids[index] as NodeId, 'NUMBER') as TextNode;
    // The title slide is on the accent colour, the one with text is not.
    expect(color(number(1))).toEqual(theme('HARBOUR').colors.ON_ACCENT);
    expect(color(number(2))).toEqual(theme('HARBOUR').colors.QUIET);
    const pink = { r: 1, g: 0, b: 1 };
    apply('Pink', (d) => setVariableValue(d, 'evora-slide-theme-text', 'evora-slide-theme-harbour', pink));
    expect(color(part(store, ids[2] as NodeId, 'Title'))).toEqual(pink);
    // Choosing it again later does not undo that.
    apply('Theme', (d) => setSlideTheme(d, ids, 'PAPER'));
    apply('Theme', (d) => setSlideTheme(d, ids, 'HARBOUR'));
    expect(color(part(store, ids[2] as NodeId, 'Title'))).toEqual(pink);
    expect(color(number(1))).toEqual(theme('HARBOUR').colors.ON_ACCENT);
  });

  it('are kept in the file, and only known ones are read', () => {
    const { store, ids } = everyLayout();
    store.getState().apply('Theme', (d) => setSlideTheme(d, ids, 'PAPER'));
    const { doc } = store.getState();
    const read = repairDocument(JSON.parse(JSON.stringify(doc)));
    expect(read.repairs).toEqual([]);
    expect(read.doc.nodes).toEqual(doc.nodes);
    const bad = JSON.parse(JSON.stringify(doc)) as { nodes: Record<string, Record<string, unknown>> };
    Object.assign(bad.nodes[ids[0] as NodeId] as object, { slideTheme: 'EVIL', slideLayout: '<b>' });
    expect(repairDocument(bad).doc.nodes[ids[0] as NodeId]).not.toHaveProperty('slideTheme');
    expect(repairDocument(bad).doc.nodes[ids[0] as NodeId]).not.toHaveProperty('slideLayout');
  });
});
