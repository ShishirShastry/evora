import { describe, expect, it } from 'vitest';
import {
  addLayer,
  addMode,
  applyLibrarySwap,
  applyLibraryUpdate,
  applyStyle,
  bindVariable,
  copyTokens,
  createCollection,
  createComponent,
  createDocument,
  createExtendedCollection,
  createInstance,
  createStyle,
  createVariable,
  extendedVariables,
  extensionsOf,
  getLayer,
  getPages,
  importLibrary,
  importTokensFromDocument,
  isPinnedVersion,
  libraryUpdateDetails,
  listLibraries,
  mirrorId,
  nameSimilarity,
  normalizeName,
  parseTokenClip,
  pasteTokens,
  patchNode,
  pinnedInstances,
  planLibrarySwap,
  publishLibrary,
  repairDocument,
  setExtendedValue,
  setVariableMode,
  setVariableValue,
  solidPaint,
  syncExtendedModes,
  tokenClipText,
  updateInstanceOnly,
  updateStyle,
  type Document,
  type FrameNode,
  type LayerNode,
  type LayerPatch,
  type LayerType,
  type NodeId,
  type Publication,
  type SolidPaint,
} from './core';
import { createEditorStore, type EditorStore } from './state/editorStore';

const RED = { r: 1, g: 0, b: 0 };
const GREEN = { r: 0, g: 1, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };
const WHITE = { r: 1, g: 1, b: 1 };
const AT = '2026-12-20T12:00:00.000Z';
const LATER = '2026-12-20T13:00:00.000Z';

const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);
const layer = (store: EditorStore, id: NodeId): LayerNode => getLayer(now(store), id) as LayerNode;
const fill = (store: EditorStore, id: NodeId) => (layer(store, id).fills[0] as SolidPaint).color;
const pageOf = (store: EditorStore): NodeId => (getPages(now(store))[0] as { id: NodeId }).id;

function add(store: EditorStore, type: LayerType, parentId: NodeId, props: LayerPatch): NodeId {
  let id = '';
  act(store, (doc) => {
    const out = addLayer(doc, type, parentId, props);
    id = out.id;
    return out.doc;
  });
  return id;
}

function make(store: EditorStore, fn: (doc: Document) => { doc: Document; id: string } | null): string {
  let id = '';
  act(store, (doc) => {
    const out = fn(doc) as { doc: Document; id: string };
    id = out.id;
    return out.doc;
  });
  return id;
}

interface Kit {
  store: EditorStore;
  id: string;
  button: NodeId;
  label: NodeId;
  style: string;
  collection: string;
  ink: string;
  paper: string;
  mode: string;
}

/** A library: a button whose fill uses the style "Brand" and whose label is bound to the variable "ink". */
function kit(name = 'Kit', color = BLUE, names = { style: 'Brand', ink: 'ink', button: 'Button' }): Kit {
  const store = createEditorStore(createDocument(name));
  const pageId = pageOf(store);
  const button = add(store, 'FRAME', pageId, { x: 0, y: 0, width: 120, height: 40, name: names.button, fills: [solidPaint(color)] });
  const label = add(store, 'TEXT', button, { x: 10, y: 10, characters: 'OK', name: 'Label', fills: [solidPaint(WHITE)] });
  act(store, (doc) => (createComponent(doc, [button]) as { doc: Document }).doc);
  const style = make(store, (doc) => createStyle(doc, button, 'fills', names.style));
  const collection = make(store, (doc) => createCollection(doc, 'Theme'));
  const ink = make(store, (doc) => createVariable(doc, collection, 'COLOR', names.ink, WHITE));
  const paper = make(store, (doc) => createVariable(doc, collection, 'COLOR', 'paper', WHITE));
  act(store, (doc) => bindVariable(doc, [label], 'fills.0', ink));
  const mode = (now(store).variableCollections[collection] as { modes: { id: string }[] }).modes[0]!.id;
  return { store, id: now(store).id, button, label, style, collection, ink, paper, mode };
}

function published(k: Kit, at = AT): { id: string; name: string; publication: Publication } {
  act(k.store, (doc) => publishLibrary(doc, at));
  return { id: k.id, name: now(k.store).name, publication: now(k.store).publication as Publication };
}

function user(library: { id: string; name: string; publication: Publication }): EditorStore {
  const store = createEditorStore(createDocument('Design'));
  act(store, (doc) => importLibrary(doc, library));
  return store;
}

describe('library updates, item by item', () => {
  it('lists each changed component, style and variable with before and after, and takes one, then all', () => {
    const k = kit();
    const v1 = published(k);
    const store = user(v1);
    const instance = make(store, (doc) => createInstance(doc, mirrorId(k.id, k.button), { parentId: pageOf(store), at: { x: 0, y: 0 } }));
    act(k.store, (doc) => patchNode(doc, k.button, { cornerRadius: 8 }));
    act(k.store, (doc) => updateStyle(doc, k.style, { paints: [solidPaint(GREEN)] }));
    act(k.store, (doc) => setVariableValue(doc, k.ink, k.mode, RED));
    make(k.store, (doc) => createVariable(doc, k.collection, 'COLOR', 'accent', RED));
    const v2 = published(k, LATER);

    const details = libraryUpdateDetails(now(store), v2);
    expect(details.map((item) => [item.kind, item.name, item.change])).toEqual([
      ['component', 'Button', 'modified'],
      ['style', 'Brand', 'modified'],
      ['variable', 'accent', 'added'],
      ['variable', 'ink', 'modified'],
    ]);
    const style = details.find((item) => item.kind === 'style')!;
    expect(((style.before as { paints: SolidPaint[] }).paints[0] as SolidPaint).color).toEqual(BLUE);
    expect(((style.after as { paints: SolidPaint[] }).paints[0] as SolidPaint).color).toEqual(GREEN);
    expect(details.find((item) => item.kind === 'variable' && item.change === 'added')!.before).toBeNull();

    // Only the style: the instance takes the new colour, keeps its corners, and the file stays at version 1.
    act(store, (doc) => applyLibraryUpdate(doc, v2, [style.localId]));
    expect(fill(store, instance)).toEqual(GREEN);
    expect((layer(store, instance) as FrameNode).cornerRadius).toBe(0);
    expect(listLibraries(now(store))[0]!.version).toBe(1);
    expect(libraryUpdateDetails(now(store), v2).map((item) => item.name)).toEqual(['Button', 'accent', 'ink']);

    // Only a variable: its collection comes with it.
    const accent = details.find((item) => item.name === 'accent')!;
    act(store, (doc) => applyLibraryUpdate(doc, v2, [accent.localId]));
    expect(now(store).variables[accent.localId]).toMatchObject({ name: 'accent', remote: k.id });

    // The rest: version 2, everything new.
    act(store, (doc) => applyLibraryUpdate(doc, v2));
    expect(listLibraries(now(store))[0]!.version).toBe(2);
    expect((layer(store, instance) as FrameNode).cornerRadius).toBe(8);
    expect(libraryUpdateDetails(now(store), v2)).toEqual([]);
    // One undo step each.
    store.getState().undo();
    expect((layer(store, instance) as FrameNode).cornerRadius).toBe(0);
  });

  it('updates one instance only, and brings it back to the component when the whole update is taken', () => {
    const k = kit();
    const v1 = published(k);
    const store = user(v1);
    const button = mirrorId(k.id, k.button);
    const one = make(store, (doc) => createInstance(doc, button, { parentId: pageOf(store), at: { x: 0, y: 0 } }));
    const two = make(store, (doc) => createInstance(doc, button, { parentId: pageOf(store), at: { x: 0, y: 100 } }));
    act(store, (doc) => patchNode(doc, one, { name: 'Mine' }));
    act(k.store, (doc) => patchNode(doc, k.button, { cornerRadius: 8 }));
    const v2 = published(k, LATER);

    act(store, (doc) => updateInstanceOnly(doc, v2, one));
    expect((layer(store, one) as FrameNode).cornerRadius).toBe(8);
    expect((layer(store, two) as FrameNode).cornerRadius).toBe(0);
    expect(layer(store, one).name).toBe('Mine');
    expect(pinnedInstances(now(store), k.id)).toEqual([one]);
    const pinned = (layer(store, one) as { componentId: NodeId }).componentId;
    expect(isPinnedVersion(now(store), pinned)).toBe(true);
    // The pinned copy is not an item of the update.
    expect(libraryUpdateDetails(now(store), v2).map((item) => item.name)).toEqual(['Button']);
    // Doing it again changes nothing more.
    act(store, (doc) => updateInstanceOnly(doc, v2, one));
    expect(pinnedInstances(now(store), k.id)).toEqual([one]);

    act(store, (doc) => applyLibraryUpdate(doc, v2));
    expect((layer(store, one) as { componentId: NodeId }).componentId).toBe(button);
    expect((layer(store, one) as FrameNode).cornerRadius).toBe(8);
    expect((layer(store, two) as FrameNode).cornerRadius).toBe(8);
    expect(layer(store, one).name).toBe('Mine');
    expect(now(store).nodes[pinned]).toBeUndefined();
    expect(pinnedInstances(now(store), k.id)).toEqual([]);
  });

  it('does nothing for a layer that is not an instance of the library', () => {
    const k = kit();
    const store = user(published(k));
    const box = add(store, 'RECTANGLE', pageOf(store), { x: 0, y: 0, width: 10, height: 10 });
    const doc = now(store);
    expect(updateInstanceOnly(doc, published(k), box)).toBe(doc);
  });
});

describe('swap library', () => {
  it('matches names loosely', () => {
    expect(normalizeName('Button / Primary')).toBe(normalizeName('button-primary'));
    expect(nameSimilarity('Brand', 'brand')).toBe(1);
    expect(nameSimilarity('Colour/Primary', 'Color/Primary')).toBeGreaterThan(0.8);
    expect(nameSimilarity('Brand', 'Elevation')).toBeLessThan(0.5);
  });

  it('points instances, styles, variables and modes at the other library, as one undo step', () => {
    const a = kit('Kit A', BLUE);
    const b = kit('Kit B', GREEN, { style: 'brand', ink: 'Ink', button: 'button' });
    make(a.store, (doc) => createStyle(doc, a.button, 'strokes', 'Only in A'));
    const libA = published(a);
    const libB = published(b);
    const store = user(libA);
    const pageId = pageOf(store);
    const instance = make(store, (doc) => createInstance(doc, mirrorId(a.id, a.button), { parentId: pageId, at: { x: 0, y: 0 } }));
    const box = add(store, 'RECTANGLE', pageId, { x: 200, y: 0, width: 50, height: 50, fills: [solidPaint(RED)], strokes: [solidPaint(RED)] });
    act(store, (doc) => bindVariable(applyStyle(doc, [box], 'fills', mirrorId(a.id, a.style)), [box], 'strokes.0', mirrorId(a.id, a.ink)));
    act(store, (doc) => setVariableMode(doc, box, mirrorId(a.id, a.collection), a.mode));
    expect(fill(store, box)).toEqual(BLUE);

    const plan = planLibrarySwap(now(store), a.id, libB);
    expect(plan.matched.map((item) => [item.kind, item.fromName, item.toName])).toEqual([
      ['component', 'Button', 'button'],
      ['style', 'Brand', 'brand'],
      ['variable', 'ink', 'Ink'],
      ['variable', 'paper', 'paper'],
      ['collection', 'Theme', 'Theme'],
    ]);
    expect(plan.unmatched.map((item) => item.fromName)).toEqual(['Only in A']);
    expect(plan.targets.style.map((t) => t.name)).toEqual(['brand']);

    act(store, (doc) => applyLibrarySwap(doc, a.id, libB));
    expect((layer(store, instance) as { componentId: NodeId }).componentId).toBe(mirrorId(b.id, b.button));
    expect(fill(store, instance)).toEqual(GREEN);
    expect(layer(store, box).styleRefs.fills).toBe(mirrorId(b.id, b.style));
    expect(fill(store, box)).toEqual(GREEN);
    expect(layer(store, box).boundVariables['strokes.0']).toBe(mirrorId(b.id, b.ink));
    expect(layer(store, box).variableModes).toEqual({ [mirrorId(b.id, b.collection)]: b.mode });
    expect(listLibraries(now(store)).map((l) => l.name)).toEqual(['Kit A', 'Kit B']);
    store.getState().undo();
    expect((layer(store, instance) as { componentId: NodeId }).componentId).toBe(mirrorId(a.id, a.button));
    expect(listLibraries(now(store)).map((l) => l.name)).toEqual(['Kit A']);
  });

  it('takes choices made in review, and can remove the old library', () => {
    const a = kit('Kit A');
    const b = kit('Kit B', GREEN, { style: 'Surface', ink: 'ink', button: 'Button' });
    const libB = published(b);
    const store = user(published(a));
    const box = add(store, 'RECTANGLE', pageOf(store), { x: 0, y: 0, width: 50, height: 50, fills: [solidPaint(RED)] });
    act(store, (doc) => applyStyle(doc, [box], 'fills', mirrorId(a.id, a.style)));
    const plan = planLibrarySwap(now(store), a.id, libB);
    expect(plan.unmatched.map((item) => item.fromName)).toEqual(['Brand']);
    act(store, (doc) => applyLibrarySwap(doc, a.id, libB, { [mirrorId(a.id, a.style)]: mirrorId(b.id, b.style), [mirrorId(a.id, a.ink)]: null }, { removeOld: true }));
    expect(layer(store, box).styleRefs.fills).toBe(mirrorId(b.id, b.style));
    expect(listLibraries(now(store)).map((l) => l.name)).toEqual(['Kit B']);
  });
});

describe('copying styles and variables between files', () => {
  it('copies through the clipboard as the file’s own, with new IDs', () => {
    const k = kit();
    const other = make(k.store, (doc) => createCollection(doc, 'Base'));
    const base = make(k.store, (doc) => createVariable(doc, other, 'COLOR', 'red', RED));
    act(k.store, (doc) => setVariableValue(doc, k.paper, k.mode, { alias: base }));
    act(k.store, (doc) => setVariableValue(doc, k.ink, k.mode, { alias: k.paper }));
    const clip = copyTokens(now(k.store), { styles: [k.style], collections: [k.collection] });
    const read = parseTokenClip(tokenClipText(clip));
    expect(read?.styles.map((s) => s.name)).toEqual(['Brand']);
    expect(parseTokenClip('{"kind":"other"}')).toBeNull();
    expect(parseTokenClip('not json')).toBeNull();

    const target = createDocument('Target');
    const out = pasteTokens(target, read!);
    expect(out).toMatchObject({ styles: 1, collections: 1, variables: 2 });
    const theme = Object.values(out.doc.variableCollections)[0]!;
    expect(theme).toMatchObject({ name: 'Theme', remote: null });
    expect(theme.id).not.toBe(k.collection);
    const vars = Object.values(out.doc.variables);
    const paper = vars.find((v) => v.name === 'paper')!;
    const ink = vars.find((v) => v.name === 'ink')!;
    // An alias to a variable not copied takes its value; one to a variable copied follows it.
    expect(paper.valuesByMode[theme.modes[0]!.id]).toEqual(RED);
    expect(ink.valuesByMode[theme.modes[0]!.id]).toEqual({ alias: paper.id });
    // Pasting again: names get a number, or are left out.
    const again = pasteTokens(out.doc, read!);
    expect(Object.values(again.doc.styles).map((s) => s.name).sort()).toEqual(['Brand', 'Brand 2']);
    expect(pasteTokens(out.doc, read!, { skipExisting: true })).toMatchObject({ styles: 0, collections: 0 });
  });

  it('imports chosen items from another file', () => {
    const k = kit();
    const doc = importTokensFromDocument(createDocument('Target'), now(k.store), { collections: [k.collection] });
    expect(Object.values(doc.styles)).toEqual([]);
    expect(Object.values(doc.variables).map((v) => v.name).sort()).toEqual(['ink', 'paper']);
  });
});

describe('extended collections', () => {
  it('overrides a library collection per mode and stays linked to its updates', () => {
    const k = kit();
    const store = user(published(k));
    const parent = mirrorId(k.id, k.collection);
    const brand = make(store, (doc) => createExtendedCollection(doc, parent, 'Brand B'));
    expect(extensionsOf(now(store), parent).map((c) => c.id)).toEqual([brand]);
    expect(extendedVariables(now(store), brand).map((v) => v.name)).toEqual(['ink', 'paper']);
    const brandMode = now(store).variableCollections[brand]!.modes[0]!.id;
    act(store, (doc) => setExtendedValue(doc, brand, mirrorId(k.id, k.ink), brandMode, RED));
    // A wrong type is refused.
    expect(setExtendedValue(now(store), brand, mirrorId(k.id, k.ink), brandMode, 3)).toBe(now(store));

    const pageId = pageOf(store);
    const frame = add(store, 'FRAME', pageId, { x: 0, y: 0, width: 200, height: 200 });
    const a = add(store, 'RECTANGLE', frame, { x: 0, y: 0, width: 10, height: 10, fills: [solidPaint(BLUE)] });
    const b = add(store, 'RECTANGLE', frame, { x: 20, y: 0, width: 10, height: 10, fills: [solidPaint(BLUE)] });
    act(store, (doc) => bindVariable(bindVariable(doc, [a], 'fills.0', mirrorId(k.id, k.ink)), [b], 'fills.0', mirrorId(k.id, k.paper)));
    expect(fill(store, a)).toEqual(WHITE);
    act(store, (doc) => setVariableMode(doc, frame, parent, brandMode));
    expect(fill(store, a)).toEqual(RED);
    expect(fill(store, b)).toEqual(WHITE);

    // The library changes paper: the brand follows where it does not override.
    act(k.store, (doc) => setVariableValue(doc, k.paper, k.mode, GREEN));
    act(k.store, (doc) => setVariableValue(doc, k.ink, k.mode, BLUE));
    act(store, (doc) => applyLibraryUpdate(doc, published(k, LATER)));
    expect(fill(store, b)).toEqual(GREEN);
    expect(fill(store, a)).toEqual(RED);
    // Back to the parent's value.
    act(store, (doc) => setExtendedValue(doc, brand, mirrorId(k.id, k.ink), brandMode, null));
    expect(fill(store, a)).toEqual(BLUE);
    expect(now(store).variableCollections[brand]!.overrides).toBeUndefined();
  });

  it('is kept when the file is saved and opened, and follows new modes of the parent', () => {
    const store = createEditorStore(createDocument('Design'));
    const theme = make(store, (doc) => createCollection(doc, 'Theme'));
    const ink = make(store, (doc) => createVariable(doc, theme, 'COLOR', 'ink', WHITE));
    const brand = make(store, (doc) => createExtendedCollection(doc, theme));
    const mode = now(store).variableCollections[brand]!.modes[0]!.id;
    act(store, (doc) => setExtendedValue(doc, brand, ink, mode, RED));
    const reopened = repairDocument(JSON.parse(JSON.stringify(now(store)))).doc;
    expect(reopened.variableCollections[brand]).toMatchObject({ name: 'Theme (extended)', extends: { collectionId: theme }, overrides: { [ink]: { [mode]: RED } } });
    act(store, (doc) => (addMode(doc, theme, 'Dark') as { doc: Document }).doc);
    act(store, (doc) => syncExtendedModes(doc, brand));
    expect(now(store).variableCollections[brand]!.modes.map((m) => m.name)).toEqual(['Mode 1', 'Dark']);
    // A collection that extends nothing is not changed.
    expect(syncExtendedModes(now(store), theme)).toBe(now(store));
  });
});
