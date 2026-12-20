import { describe, expect, it } from 'vitest';
import {
  addLayer,
  bindVariable,
  copyTokens,
  createCollection,
  createDocument,
  createExtendedCollection,
  createStyle,
  createVariable,
  exportCss,
  exportDtcg,
  exportDtcgFiles,
  getPages,
  importLibrary,
  inspectLayer,
  mirrorId,
  publishLibrary,
  repairDocument,
  setExtendedValue,
  setVariableMode,
  setTable,
  solidPaint,
  tokenClipText,
  type Document,
  type LayerNode,
  type NodeId,
  type Publication,
  type SolidPaint,
} from './core';
import { PluginApi } from './plugins/api';
import { pasteTokenClipText } from './state/commands';
import { createEditorStore, type EditorStore } from './state/editorStore';

const RED = { r: 1, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };
const WHITE = { r: 1, g: 1, b: 1 };

const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);
const pageOf = (store: EditorStore): NodeId => (getPages(now(store))[0] as { id: NodeId }).id;

function make(store: EditorStore, fn: (doc: Document) => { doc: Document; id: string } | null): string {
  let id = '';
  act(store, (doc) => {
    const out = fn(doc) as { doc: Document; id: string };
    id = out.id;
    return out.doc;
  });
  return id;
}

/** A file with a collection "Theme" (ink, paper), an extension "Brand B" overriding ink in red, and a frame using Brand B with a rectangle bound to ink. */
function themed(name = 'Kit') {
  const store = createEditorStore(createDocument(name));
  const theme = make(store, (doc) => createCollection(doc, 'Theme'));
  const ink = make(store, (doc) => createVariable(doc, theme, 'COLOR', 'ink', WHITE));
  const paper = make(store, (doc) => createVariable(doc, theme, 'COLOR', 'paper', WHITE));
  const brand = make(store, (doc) => createExtendedCollection(doc, theme, 'Brand B'));
  const brandMode = now(store).variableCollections[brand]!.modes[0]!.id;
  act(store, (doc) => setExtendedValue(doc, brand, ink, brandMode, RED));
  const frame = make(store, (doc) => addLayer(doc, 'FRAME', pageOf(store), { x: 0, y: 0, width: 100, height: 100 }));
  const rect = make(store, (doc) => addLayer(doc, 'RECTANGLE', frame, { x: 0, y: 0, width: 10, height: 10, fills: [solidPaint(BLUE)] }));
  act(store, (doc) => setVariableMode(bindVariable(doc, [rect], 'fills.0', ink), frame, theme, brandMode));
  return { store, theme, ink, paper, brand, brandMode, frame, rect };
}

describe('token clips with the ordinary paste', () => {
  it('pastes copied styles and collections as the file’s own, one undo step; other text is not a clip', () => {
    const source = createEditorStore(createDocument('Source'));
    const pageId = pageOf(source);
    const rect = make(source, (doc) => addLayer(doc, 'RECTANGLE', pageId, { x: 0, y: 0, width: 10, height: 10, fills: [solidPaint(RED)] }));
    const style = make(source, (doc) => createStyle(doc, rect, 'fills', 'Brand'));
    const collection = make(source, (doc) => createCollection(doc, 'Theme'));
    make(source, (doc) => createVariable(doc, collection, 'COLOR', 'ink', WHITE));
    const text = tokenClipText(copyTokens(now(source), { styles: [style], collections: [collection] }));

    const target = createEditorStore(createDocument('Target'));
    expect(pasteTokenClipText(target, 'just some words')).toBeNull();
    expect(pasteTokenClipText(target, '{"kind":"evora/layers"}')).toBeNull();
    const counts = pasteTokenClipText(target, text);
    expect(counts).toEqual({ styles: 1, collections: 1, variables: 1 });
    expect(Object.values(now(target).styles).map((s) => s.name)).toContain('Brand');
    expect(Object.values(now(target).variableCollections).map((c) => c.name)).toEqual(['Theme']);
    expect(now(target).variables[Object.keys(now(target).variables)[0] as string]).toMatchObject({ name: 'ink', remote: null });
    target.getState().undo();
    expect(Object.keys(now(target).variableCollections)).toEqual([]);
  });
});

describe('extended collections in token clips', () => {
  it('copies an extended collection with what it extends, and pastes it still extending it', () => {
    const t = themed();
    const text = tokenClipText(copyTokens(now(t.store), { collections: [t.brand] }));
    const target = createEditorStore(createDocument('Target'));
    expect(pasteTokenClipText(target, text)).toEqual({ styles: 0, collections: 2, variables: 2 });
    const pasted = Object.values(now(target).variableCollections);
    const theme = pasted.find((c) => c.name === 'Theme');
    const brand = pasted.find((c) => c.name === 'Brand B');
    const ink = Object.values(now(target).variables).find((v) => v.name === 'ink');
    expect(brand?.extends?.collectionId).toBe(theme?.id);
    expect(brand?.extends?.modes).toEqual({ [brand!.modes[0]!.id]: theme!.modes[0]!.id });
    expect(brand?.overrides).toEqual({ [ink!.id]: { [brand!.modes[0]!.id]: RED } });
  });
});

describe('extended collections beyond the canvas', () => {
  it('Inspect shows the extended value and the mode it comes from', () => {
    const t = themed();
    const rows = inspectLayer(now(t.store), t.rect).flatMap((section) => section.rows);
    const row = rows.find((entry) => entry.label === 'ink');
    expect(row?.value).toContain('Brand B / Mode 1, overridden');
    expect(row?.color).toMatchObject(RED);
  });

  it('DTCG and CSS exports include the extension, with its overrides and the parent’s other values', () => {
    const t = themed();
    const tree = exportDtcg(now(t.store), t.brand, t.brandMode) as Record<string, { $value: { hex: string }; $extensions?: Record<string, unknown> }> & { $extensions?: unknown };
    expect(tree.ink?.$value.hex).toBe('#ff0000');
    expect(tree.ink?.$extensions?.['com.evora.overridden']).toBe(true);
    expect(tree.paper?.$value.hex).toBe('#ffffff');
    expect(tree.$extensions).toEqual({ 'com.evora.extends': { collection: 'Theme' } });
    expect(Object.keys(exportDtcgFiles(now(t.store)))).toEqual(['Brand B.Mode 1.tokens.json', 'Theme.Mode 1.tokens.json']);
    const css = exportCss(now(t.store));
    // The parent's values are the defaults; the extension is a theme to switch to.
    expect(css).toMatch(/:root \{\n {2}\/\* Theme \*\/\n {2}--ink: #ffffff;/);
    expect(css).toContain('[data-brand-b="mode-1"] {\n  --ink: #ff0000;\n  --paper: #ffffff;\n}');
  });

  it('the plugin API lists, reads, makes and overrides extended collections', async () => {
    const t = themed();
    const api = new PluginApi({ store: t.store, manifest: { id: 'com.example.ext', name: 'Ext', permissions: ['read', 'write'] } });
    const collections = (await api.call('getVariableCollections', [])) as { id: string; extends?: { collectionId: string } }[];
    expect(collections.find((c) => c.id === t.brand)?.extends?.collectionId).toBe(t.theme);
    expect(((await api.call('getVariables', [t.brand])) as { name: string }[]).map((v) => v.name)).toEqual(['ink', 'paper']);
    expect(await api.call('valuesByModeForCollection', [t.ink, t.brand])).toEqual({ [t.brandMode]: RED });
    expect(await api.call('valuesByModeForCollection', [t.paper, t.brand])).toEqual({ [t.brandMode]: WHITE });
    const made = (await api.call('extendCollection', [t.theme, 'Brand C'])) as { id: string; modes: { id: string }[] };
    await api.call('setExtendedValue', [made.id, t.paper, made.modes[0]!.id, BLUE]);
    expect(now(t.store).variableCollections[made.id]?.overrides).toEqual({ [t.paper]: { [made.modes[0]!.id]: BLUE } });
    await expect(api.call('setExtendedValue', [made.id, t.paper, made.modes[0]!.id, 3])).rejects.toThrow('does not fit');
    await api.call('setExtendedValue', [made.id, t.paper, made.modes[0]!.id, null]);
    expect(now(t.store).variableCollections[made.id]?.overrides).toBeUndefined();
    await expect(api.call('valuesByModeForCollection', [t.ink, 'nope'])).rejects.toThrow();
  });

  it('is published with the library, also when its parent is hidden from publishing, and works in the file that uses it', () => {
    const t = themed();
    act(t.store, (doc) => setTable(doc, 'variableCollections', { [t.theme]: { ...doc.variableCollections[t.theme]!, hiddenFromPublishing: true } }));
    act(t.store, (doc) => publishLibrary(doc, '2026-12-20T12:00:00.000Z'));
    const publication = now(t.store).publication as Publication;
    expect(Object.keys(publication.variableCollections).sort()).toEqual([t.brand, t.theme].sort());

    const user = createEditorStore(createDocument('Design'));
    act(user, (doc) => importLibrary(doc, { id: now(t.store).id, name: 'Kit', publication }));
    const brand = now(user).variableCollections[mirrorId(now(t.store).id, t.brand)];
    expect(brand).toMatchObject({ name: 'Brand B', remote: now(t.store).id, extends: { collectionId: mirrorId(now(t.store).id, t.theme) } });
    const ink = mirrorId(now(t.store).id, t.ink);
    expect(brand?.overrides).toEqual({ [ink]: { [t.brandMode]: RED } });
    // A frame of the using file picks the extension's mode and its layers show the brand's value.
    const frame = make(user, (doc) => addLayer(doc, 'FRAME', pageOf(user), { x: 0, y: 0, width: 50, height: 50 }));
    const rect = make(user, (doc) => addLayer(doc, 'RECTANGLE', frame, { x: 0, y: 0, width: 10, height: 10, fills: [solidPaint(BLUE)] }));
    act(user, (doc) => setVariableMode(bindVariable(doc, [rect], 'fills.0', ink), frame, mirrorId(now(t.store).id, t.theme), t.brandMode));
    expect(((now(user).nodes[rect] as LayerNode).fills[0] as SolidPaint).color).toEqual(RED);
    // Kept when the file is saved and opened.
    const reopened = repairDocument(JSON.parse(JSON.stringify(now(user)))).doc;
    expect(reopened.variableCollections[brand!.id]?.overrides).toEqual(brand?.overrides);
  });
});
