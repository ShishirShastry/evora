// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addLayer,
  bindVariable,
  createCollection,
  createDocument,
  createStyle,
  createVariable,
  getPages,
  gradientPaint,
  solidPaint,
  applyStyle,
  type Document,
  type GradientPaint,
  type LayerNode,
  type LayerPatch,
  type LayerType,
  type NodeId,
  type ShadowEffect,
  type SolidPaint,
  type TextNode,
} from './core';
import { collectSelectionColors, recolor, showsSelectionColors, swapStyle, swapVariable, applyStyleToColor } from './core/ops/selectionColors';
import { ImageCache } from './engine/images/imageCache';
import { MemoryStorage } from './persistence/storage';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { EditorContext, type EditorContextValue } from './ui/editor/EditorContext';
import { SELECTION_COLORS_LIMIT, SelectionColorsSection } from './ui/panels/SelectionColorsSection';

/** Figma's "Selection colors": collecting the colours of a selection, changing one everywhere, styles and variables, and the section itself. */

afterEach(cleanup);

const RED = { r: 1, g: 0, b: 0 };
const GREEN = { r: 0, g: 1, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };
const BLACK = { r: 0, g: 0, b: 0 };
const WHITE = { r: 1, g: 1, b: 1 };

const SHADOW: ShadowEffect = { type: 'DROP_SHADOW', color: BLACK, opacity: 0.25, offsetX: 0, offsetY: 4, blur: 8, spread: 0, visible: true };

function build(): { doc: Document; frame: NodeId; a: NodeId; b: NodeId; text: NodeId; hidden: NodeId; page: NodeId } {
  let doc = createDocument('Colours');
  const page = getPages(doc)[0]!.id;
  const add = (type: LayerType, parent: NodeId, props: LayerPatch): NodeId => {
    const out = addLayer(doc, type, parent, props);
    doc = out.doc;
    return out.id;
  };
  const frame = add('FRAME', page, { width: 400, height: 400, fills: [solidPaint(WHITE)] });
  const a = add('RECTANGLE', frame, { width: 10, height: 10, fills: [solidPaint(RED)], strokes: [solidPaint(BLACK)], effects: [SHADOW] });
  const group = add('GROUP', frame, { width: 10, height: 10 });
  const b = add('ELLIPSE', group, { width: 10, height: 10, fills: [gradientPaint('GRADIENT_LINEAR', RED, BLUE)] });
  const text = add('TEXT', frame, {
    characters: 'Hello world',
    fills: [solidPaint(BLACK)],
    styleRanges: [{ start: 0, end: 5, color: GREEN }],
  } as LayerPatch);
  const hidden = add('RECTANGLE', frame, { width: 10, height: 10, visible: false, fills: [solidPaint({ r: 0.5, g: 0.5, b: 0.5 })] });
  return { doc, frame, a, b, text, hidden, page };
}

const summary = (doc: Document, ids: NodeId[]) => collectSelectionColors(doc, ids).map((entry) => `${entry.kind === 'raw' ? entry.hex : entry.name}:${entry.count}`);

describe('collecting selection colours', () => {
  it('lists fills, strokes, effects, gradient stops and text parts of nested layers, with counts, most used first', () => {
    const { doc, frame } = build();
    const entries = collectSelectionColors(doc, [frame]);
    // Red twice (a's fill, the gradient's first stop), black twice (a's stroke, the text's fill); the shadow's black is at 25%, so apart. Ties in the order met.
    expect(summary(doc, [frame])).toEqual(['FF0000:2', '000000:2', 'FFFFFF:1', '000000:1', '0000FF:1', '00FF00:1']);
    const red = entries.find((entry) => entry.hex === 'FF0000')!;
    expect(red.inGradient).toBe(true);
    expect(red.uses).toEqual(['fill']);
    const shadow = entries.find((entry) => entry.hex === '000000' && entry.opacity === 0.25)!;
    expect(shadow.uses).toEqual(['effect']);
    const black = entries.find((entry) => entry.hex === '000000' && entry.opacity === 1)!;
    expect(black.uses.sort()).toEqual(['stroke', 'text']);
    // The hidden layer's grey is not there.
    expect(entries.some((entry) => entry.hex === '808080')).toBe(false);
  });

  it('leaves out a text fill no character shows, and hidden paints', () => {
    const { doc, text, a } = build();
    let next = recolor(doc, [], RED);
    const node = next.nodes[text] as TextNode;
    next = { ...next, nodes: { ...next.nodes, [text]: { ...node, styleRanges: [{ start: 0, end: node.characters.length, color: GREEN }] } } };
    const rect = next.nodes[a] as LayerNode;
    next = { ...next, nodes: { ...next.nodes, [a]: { ...rect, strokes: [{ ...(rect.strokes[0] as SolidPaint), visible: false }] } } };
    expect(summary(next, [text, a])).toEqual(['00FF00:1', 'FF0000:1', '000000:1']);
  });

  it('shows only for several layers or a layer with others in it', () => {
    const { doc, frame, a, text } = build();
    expect(showsSelectionColors(doc, [a])).toBe(false);
    expect(showsSelectionColors(doc, [a, text])).toBe(true);
    expect(showsSelectionColors(doc, [frame])).toBe(true);
  });
});

describe('changing a selection colour', () => {
  it('changes every use of it, stops and text parts included, in one undo step', () => {
    const { doc, frame, a, b, text } = build();
    const store = createEditorStore(doc);
    const red = collectSelectionColors(doc, [frame]).find((entry) => entry.hex === 'FF0000')!;
    store.getState().apply('Change selection colour', (d) => recolor(d, red.refs, GREEN));
    const now = store.getState().doc;
    expect(((now.nodes[a] as LayerNode).fills[0] as SolidPaint).color).toEqual(GREEN);
    expect(((now.nodes[b] as LayerNode).fills[0] as GradientPaint).stops[0]!.color).toEqual(GREEN);
    expect(((now.nodes[b] as LayerNode).fills[0] as GradientPaint).stops[1]!.color).toEqual(BLUE);
    // Green now counts three times: the two that were red and the text's part.
    expect(summary(now, [frame])[0]).toBe('00FF00:3');

    const green = collectSelectionColors(now, [frame]).find((entry) => entry.hex === '00FF00')!;
    store.getState().apply('Change selection colour', (d) => recolor(d, green.refs, BLUE, 0.5));
    expect((store.getState().doc.nodes[text] as TextNode).styleRanges[0]!.color).toEqual(BLUE);
    expect(((store.getState().doc.nodes[a] as LayerNode).fills[0] as SolidPaint).opacity).toBe(0.5);

    store.getState().undo();
    expect(store.getState().doc.nodes[a]).toEqual(now.nodes[a]);
    store.getState().undo();
    expect(((store.getState().doc.nodes[a] as LayerNode).fills[0] as SolidPaint).color).toEqual(RED);
  });

  it('changes shadow colours and keeps their opacity unless one is given', () => {
    const { doc, frame, a } = build();
    const shadow = collectSelectionColors(doc, [frame]).find((entry) => entry.opacity === 0.25)!;
    const next = recolor(doc, shadow.refs, BLUE);
    expect((next.nodes[a] as LayerNode).effects[0]).toMatchObject({ color: BLUE, opacity: 0.25 });
  });
});

describe('styles and variables in selection colours', () => {
  function tokens() {
    const built = build();
    let doc = built.doc;
    const brand = createStyle(doc, built.a, 'fills', 'Brand/red')!;
    doc = applyStyle(brand.doc, [built.a], 'fills', brand.id);
    const other = createStyle(doc, built.frame, 'fills', 'Base/white')!;
    doc = applyStyle(other.doc, [built.frame], 'fills', null);
    const collection = createCollection(doc, 'Theme');
    doc = collection.doc;
    const ink = createVariable(doc, collection.id, 'COLOR', 'ink', BLACK)!;
    doc = ink.doc;
    const accent = createVariable(doc, collection.id, 'COLOR', 'accent', BLUE)!;
    doc = bindVariable(accent.doc, [built.a], 'strokes.0', ink.id);
    return { ...built, store: createEditorStore(doc), brand: brand.id, white: other.id, ink: ink.id, accent: accent.id };
  }

  it('shows style- and variable-bound colours as their style and variable', () => {
    const { store, frame } = tokens();
    const entries = collectSelectionColors(store.getState().doc, [frame]);
    const style = entries.find((entry) => entry.kind === 'style')!;
    expect(style).toMatchObject({ name: 'Brand/red', hex: 'FF0000', count: 1, refs: [{ path: 'fills' }] });
    const variable = entries.find((entry) => entry.kind === 'variable')!;
    expect(variable).toMatchObject({ name: 'ink', hex: '000000', count: 1, refs: [{ path: 'strokes.0' }] });
    // The raw red left is the gradient's stop only.
    expect(entries.find((entry) => entry.kind === 'raw' && entry.hex === 'FF0000')!.count).toBe(1);
  });

  it('swaps a style or a variable for another, and detaches them', () => {
    const { store, frame, a, white, accent } = tokens();
    const entries = () => collectSelectionColors(store.getState().doc, [frame]);
    store.getState().apply('Swap', (d) => swapStyle(d, entries().find((entry) => entry.kind === 'style')!.refs, white));
    expect((store.getState().doc.nodes[a] as LayerNode).styleRefs.fills).toBe(white);
    expect(((store.getState().doc.nodes[a] as LayerNode).fills[0] as SolidPaint).color).toEqual(WHITE);
    store.getState().apply('Swap', (d) => swapVariable(d, entries().find((entry) => entry.kind === 'variable')!.refs, accent));
    expect(((store.getState().doc.nodes[a] as LayerNode).strokes[0] as SolidPaint).color).toEqual(BLUE);
    store.getState().apply('Detach', (d) => swapVariable(d, entries().find((entry) => entry.kind === 'variable')!.refs, null));
    expect((store.getState().doc.nodes[a] as LayerNode).boundVariables['strokes.0']).toBeUndefined();
    expect(((store.getState().doc.nodes[a] as LayerNode).strokes[0] as SolidPaint).color).toEqual(BLUE);
    store.getState().apply('Detach', (d) => swapStyle(d, entries().find((entry) => entry.kind === 'style')!.refs, null));
    expect(entries().some((entry) => entry.kind === 'style')).toBe(false);
  });

  it('gives a raw colour a variable or a style', () => {
    const { store, frame, b, accent, brand } = tokens();
    const doc = store.getState().doc;
    const white = collectSelectionColors(doc, [frame]).find((entry) => entry.hex === 'FFFFFF')!;
    store.getState().apply('Apply', (d) => applyStyleToColor(d, white.refs, brand));
    expect(collectSelectionColors(store.getState().doc, [frame]).find((entry) => entry.kind === 'style')!.count).toBe(2);
    const blue = collectSelectionColors(store.getState().doc, [frame]).find((entry) => entry.hex === '0000FF')!;
    store.getState().apply('Apply', (d) => swapVariable(d, blue.refs, accent));
    expect((store.getState().doc.nodes[b] as LayerNode).boundVariables['fills.0.stops.1']).toBe(accent);
    expect(collectSelectionColors(store.getState().doc, [frame]).find((entry) => entry.kind === 'variable' && entry.name === 'accent')!.count).toBe(1);
  });
});

function editor(store: EditorStore): EditorContextValue {
  return { store, app: {} as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null };
}

describe('the Selection colours section', () => {
  function mount(doc: Document, ids: NodeId[]): EditorStore {
    const store = createEditorStore(doc);
    store.getState().setSelection(ids);
    render(
      <EditorContext.Provider value={editor(store)}>
        <SelectionColorsSection layers={ids.map((id) => store.getState().doc.nodes[id] as LayerNode)} />
      </EditorContext.Provider>,
    );
    return store;
  }

  it('lists colours, changes one by its hex, and selects the layers using it', () => {
    const { doc, frame, a, b } = build();
    const store = mount(doc, [frame]);
    const list = screen.getByRole('list', { name: 'Selection colours' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(6);
    const hex = screen.getByLabelText('Selection colour #FF0000 hex');
    fireEvent.focus(hex);
    fireEvent.change(hex, { target: { value: '00FFFF' } });
    fireEvent.blur(hex);
    expect(((store.getState().doc.nodes[a] as LayerNode).fills[0] as SolidPaint).color).toEqual({ r: 0, g: 1, b: 1 });
    expect(((store.getState().doc.nodes[b] as LayerNode).fills[0] as GradientPaint).stops[0]!.color).toEqual({ r: 0, g: 1, b: 1 });
    fireEvent.click(screen.getByLabelText('Select layers using #0000FF'));
    expect(store.getState().selection).toEqual([b]);
  });

  it('limits a long list and shows all on request', () => {
    let doc = createDocument('Many');
    const page = getPages(doc)[0]!.id;
    const ids: NodeId[] = [];
    for (let i = 0; i < SELECTION_COLORS_LIMIT + 3; i++) {
      const out = addLayer(doc, 'RECTANGLE', page, { width: 10, height: 10, fills: [solidPaint({ r: i / 20, g: 0.5, b: 0.5 })] });
      doc = out.doc;
      ids.push(out.id);
    }
    mount(doc, ids);
    const rows = () => within(screen.getByRole('list', { name: 'Selection colours' })).getAllByRole('listitem');
    expect(rows()).toHaveLength(SELECTION_COLORS_LIMIT);
    fireEvent.click(screen.getByRole('button', { name: `Show all ${SELECTION_COLORS_LIMIT + 3} colours` }));
    expect(rows()).toHaveLength(SELECTION_COLORS_LIMIT + 3);
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(rows()).toHaveLength(SELECTION_COLORS_LIMIT);
  });

  it('swaps a variable from its row', () => {
    const { a, text, doc: start } = build();
    let doc = start;
    const collection = createCollection(doc, 'Theme');
    const ink = createVariable(collection.doc, collection.id, 'COLOR', 'ink', BLACK)!;
    const accent = createVariable(ink.doc, collection.id, 'COLOR', 'accent', BLUE)!;
    doc = bindVariable(accent.doc, [a], 'strokes.0', ink.id);
    const store = mount(doc, [a, text]);
    fireEvent.change(screen.getByLabelText('Swap variable ink'), { target: { value: accent.id } });
    expect((store.getState().doc.nodes[a] as LayerNode).boundVariables['strokes.0']).toBe(accent.id);
  });
});
