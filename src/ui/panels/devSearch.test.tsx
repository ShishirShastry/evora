// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { flatKit } from '../../../bench/documents';
import { addAnnotation, addLayer, addPage, annotationsOn, bindVariable, createCollection, createComponent, createComponentSet, createDocument, createStyle, createVariable, devStatusList, getDescendantIds, getPages, isLayer, patchNode, setDevStatus, updateVariable, type Document } from '../../core';
import { ImageCache } from '../../engine/images/imageCache';
import { MemoryStorage } from '../../persistence/storage';
import { layersUsing, searchDev } from '../../state/devSearch';
import { createEditorStore, type EditorStore } from '../../state/editorStore';
import { EditorContext, type EditorContextValue } from '../editor/EditorContext';
import { InspectPanel } from './InspectPanel';

/** Developer Mode's search: what it finds, going there, and that it stays quick in a large file. */

afterEach(cleanup);

export function sample() {
  let doc = createDocument('Search');
  const first = getPages(doc)[0]!.id;
  const second = addPage(doc, 'Second');
  doc = second.doc;
  const screenFrame = addLayer(doc, 'FRAME', first, { name: 'Checkout screen', width: 300, height: 400 });
  const title = addLayer(screenFrame.doc, 'TEXT', screenFrame.id, { name: 'Heading', characters: 'Pay for your order' });
  const button = addLayer(title.doc, 'FRAME', second.id, { name: 'State=Default', width: 80, height: 30 });
  const pressed = addLayer(button.doc, 'FRAME', second.id, { name: 'State=Pressed', x: 100, width: 80, height: 30 });
  doc = pressed.doc;
  for (const id of [button.id, pressed.id]) doc = createComponent(doc, [id])!.doc;
  const set = createComponentSet(doc, [button.id, pressed.id])!;
  doc = patchNode(set.doc, set.id, { name: 'Pay button' });
  doc = setDevStatus(doc, [screenFrame.id], 'READY');
  doc = addAnnotation(doc, title.id, 'Payment text comes from the server')!.doc;
  const collection = createCollection(doc, 'Brand');
  const variable = createVariable(collection.doc, collection.id, 'COLOR', 'pay/background', { r: 1, g: 0, b: 0 })!;
  doc = updateVariable(variable.doc, variable.id, { description: 'Behind **every** payment' });
  doc = bindVariable(doc, [screenFrame.id], 'fills.0', variable.id);
  const style = createStyle(doc, title.id, 'text', 'Pay heading')!;
  return { doc: style.doc, first, second: second.id, screen: screenFrame.id, title: title.id, set: set.id, button: button.id, pressed: pressed.id, variable: variable.id, style: style.id };
}

export function mountInspect(store: EditorStore, extra: Partial<EditorContextValue> = {}, children: React.ReactNode = <InspectPanel />): EditorContextValue {
  const value: EditorContextValue = { store, app: {} as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null, ...extra };
  render(<EditorContext.Provider value={value}>{children}</EditorContext.Provider>);
  return value;
}

describe('searching the file in Developer Mode', () => {
  it('finds layers, their text, components, styles, variables, ready frames and notes', () => {
    const s = sample();
    const found = searchDev(s.doc, 'PAY');
    expect(found.map((r) => [r.kind, r.id])).toEqual([
      ['COMPONENT', s.set],
      ['STYLE', s.style],
      ['VARIABLE', s.variable],
      ['ANNOTATION', s.title],
      ['LAYER', s.title],
    ]);
    // A variant is found by its own name, and a frame marked ready is there as such and as a layer.
    expect(searchDev(s.doc, 'pressed').map((r) => r.id)).toEqual([s.pressed]);
    expect(searchDev(s.doc, 'checkout').map((r) => r.kind)).toEqual(['READY', 'LAYER']);
    // One kind, everything of it; nothing typed and no kind finds nothing.
    expect(searchDev(s.doc, '', 'VARIABLE').map((r) => r.id)).toEqual([s.variable]);
    expect(searchDev(s.doc, '')).toEqual([]);
    expect(layersUsing(s.doc, 'VARIABLE', s.variable)).toEqual([s.screen]);
    expect(layersUsing(s.doc, 'STYLE', s.style)).toEqual([s.title]);
  });

  it('goes to a result on another page, also for people who can only view the file', () => {
    const s = sample();
    const store = createEditorStore(s.doc);
    store.getState().setReadOnly(true);
    store.getState().setCanvasSize({ width: 800, height: 600 });
    mountInspect(store);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the file' }), { target: { value: 'pay button' } });
    const list = screen.getByRole('list', { name: 'Found in the file' });
    fireEvent.click(within(list).getByRole('button', { name: /Pay button/ }));
    expect(store.getState().pageId).toBe(s.second);
    expect(store.getState().selection).toEqual([s.set]);
    // The list stays while the layer is inspected; Enter goes to the first result of the next search.
    const field = screen.getByRole('searchbox', { name: 'Search the file' });
    fireEvent.change(field, { target: { value: 'pay for' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(store.getState().selection).toEqual([s.title]);
    expect(store.getState().doc).toBe(s.doc);
  });

  it('shows a variable with its values and steps through the layers that use it', () => {
    const s = sample();
    const store = createEditorStore(s.doc);
    mountInspect(store);
    fireEvent.click(screen.getByRole('button', { name: 'Only variables' }));
    fireEvent.click(within(screen.getByRole('list', { name: 'Found in the file' })).getByRole('button'));
    const card = screen.getByRole('group', { name: 'Variable pay/background' });
    expect(card.textContent).toContain('#FF0000');
    expect(within(card).getByText('every').tagName).toBe('STRONG');
    fireEvent.click(within(card).getByRole('button', { name: 'Next layer that uses it' }));
    expect(store.getState().selection).toEqual([s.screen]);
  });

  it('lists marked layers and notes as a walk of the whole file does', () => {
    let { doc } = sample();
    const layers = Object.values(doc.nodes).filter(isLayer);
    let seed = 7;
    const random = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let i = 0; i < 60; i++) {
      const layer = layers[random(layers.length)]!;
      const kind = random(4);
      if (kind === 0) doc = setDevStatus(doc, [layer.id], random(2) ? 'READY' : 'NONE');
      else if (kind === 1) doc = addAnnotation(doc, layer.id, `Note ${i}`)!.doc;
      else if (kind === 2) doc = patchNode(doc, layer.id, { visible: random(2) === 0 });
      else {
        const page = getPages(doc)[random(2)]!.id;
        const made = addLayer(doc, 'RECTANGLE', page, { name: `R${i}`, annotations: [{ id: `n${i}`, text: 'Here' }] });
        doc = made.doc;
        layers.push(doc.nodes[made.id] as (typeof layers)[number]);
      }
      for (const page of getPages(doc)) {
        const walked = getDescendantIds(doc, page.id).flatMap((id) => (doc.nodes[id] as { annotations: { id: string }[] }).annotations.map((note) => note.id));
        expect(annotationsOn(doc, page.id).map((note) => note.annotation.id)).toEqual(walked);
      }
      const marked = (d: Document): string[] => getPages(d).flatMap((page) => getDescendantIds(d, page.id).filter((id) => (d.nodes[id] as { devStatus: string }).devStatus !== 'NONE')).sort();
      expect(devStatusList(doc).map((entry) => entry.layer.id).sort()).toEqual(marked(doc));
    }
  });

  it('makes only the rows in view of a long list, and stays quick', () => {
    const { doc } = flatKit(10_000);
    const store = createEditorStore(doc);
    mountInspect(store);
    // A set is one result.
    expect(searchDev(doc, '', 'COMPONENT').length).toBe(625);
    const began = performance.now();
    searchDev(doc, 'a');
    expect(performance.now() - began).toBeLessThan(1500);
    fireEvent.click(screen.getByRole('button', { name: 'Only components' }));
    const list = screen.getByRole('list', { name: 'Found in the file' });
    expect(within(list).getAllByRole('button').length).toBeLessThan(40);
  });
});
