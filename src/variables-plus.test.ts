import { describe, expect, it } from 'vitest';
import {
  addLayer,
  bindStyleVariable,
  bindVariable,
  bindableKeys,
  bulkRenameVariables,
  bulkUpdateVariables,
  createBlankStyle,
  createCollection,
  createDocument,
  createStyle,
  createVariable,
  duplicateCollection,
  duplicateMode,
  duplicateStyle,
  duplicateVariable,
  evaluate,
  exportCss,
  exportDtcg,
  exportKotlin,
  exportScss,
  exportSwift,
  exportTailwind,
  exportTokens,
  expressionProblem,
  filterVariables,
  getPages,
  groupVariables,
  importCssVariables,
  importDtcg,
  listVariables,
  modeFor,
  moveMode,
  moveVariables,
  parseColor,
  publishContent,
  previewAllModes,
  tokenizeSelection,
  addMode,
  renameGroup,
  repairDocument,
  resolveVariableInMode,
  setCollectionHidden,
  setDefaultMode,
  setStyleHidden,
  setVariableMode,
  setVariableValue,
  solidPaint,
  updateVariable,
  variableGroups,
  variablesFor,
  variableUsage,
  type Document,
  type FrameNode,
  type GradientPaint,
  type LayerNode,
  type LayerPatch,
  type LayerType,
  type NodeId,
  type ShadowEffect,
  type SolidPaint,
  type TextNode,
  type VariableType,
  type VariableValue,
} from './core';
import { createEditorStore, type EditorStore } from './state/editorStore';

const RED = { r: 1, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };
const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);
const layer = <T extends LayerNode = LayerNode>(store: EditorStore, id: NodeId): T => now(store).nodes[id] as T;

function start(): { store: EditorStore; pageId: NodeId } {
  const store = createEditorStore(createDocument('Tokens'));
  return { store, pageId: (getPages(now(store))[0] as { id: NodeId }).id };
}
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
function variable(store: EditorStore, type: VariableType, name: string, value: VariableValue, collectionId?: string) {
  const collection = collectionId ?? make(store, (doc) => createCollection(doc, 'Theme'));
  const id = make(store, (doc) => createVariable(doc, collection, type, name, value));
  return { collection, id, mode: now(store).variableCollections[collection]!.modes[0]!.id };
}
const gradient = (): GradientPaint => ({
  type: 'GRADIENT_LINEAR',
  stops: [
    { position: 0, color: { r: 0, g: 0, b: 0 }, opacity: 1 },
    { position: 1, color: { r: 1, g: 1, b: 1 }, opacity: 1 },
  ],
  from: { x: 0, y: 0 },
  to: { x: 1, y: 1 },
  opacity: 1,
  visible: true,
});
const shadow: ShadowEffect = { type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0 }, opacity: 0.25, offsetX: 0, offsetY: 2, blur: 4, spread: 0, visible: true };

describe('more bindable properties', () => {
  it('binds gradient stops, paint opacity, shadows, corners, sides, limits and text weight', () => {
    const { store, pageId } = start();
    const frame = add(store, 'FRAME', pageId, { x: 0, y: 0, width: 100, height: 100, fills: [gradient()], effects: [shadow], strokes: [solidPaint(RED)] });
    const brand = variable(store, 'COLOR', 'brand', { ...BLUE, a: 0.5 });
    const n = (name: string, value: number) => variable(store, 'FLOAT', name, value, brand.collection).id;
    const keys = bindableKeys(layer(store, frame)).map((entry) => entry.key);
    expect(keys).toEqual(expect.arrayContaining(['fills.0.stops.1', 'fills.0.opacity', 'effects.0.color', 'effects.0.radius', 'cornerRadii.2', 'strokeSides.bottom', 'minWidth', 'maxHeight']));
    const bind = (key: string, id: string) => act(store, (doc) => bindVariable(doc, [frame], key, id));
    bind('fills.0.stops.1', brand.id);
    bind('fills.0.opacity', n('half', 50));
    bind('effects.0.color', brand.id);
    bind('effects.0.radius', n('blur', 12));
    bind('effects.0.offsetY', n('y', 8));
    bind('cornerRadii.2', n('corner', 16));
    bind('strokeSides.bottom', n('bottom', 3));
    bind('minWidth', n('min', 40));
    const f = layer<FrameNode>(store, frame);
    const paint = f.fills[0] as GradientPaint;
    expect(paint.stops[1]).toMatchObject({ color: BLUE, opacity: 0.5 });
    expect(paint.opacity).toBe(0.5);
    expect(f.effects[0]).toMatchObject({ color: BLUE, opacity: 0.5, blur: 12, offsetY: 8 });
    expect(f.cornerRadii).toEqual([0, 0, 16, 0]);
    expect(f.strokeSides).toEqual({ top: 1, right: 1, bottom: 3, left: 1 });
    expect(f.minWidth).toBe(40);

    const text = add(store, 'TEXT', pageId, { characters: 'Hi' } as LayerPatch);
    const weight = n('weight', 640);
    const italic = variable(store, 'STRING', 'style', 'Bold Italic', brand.collection).id;
    const count = n('count', 3.5);
    const spacing = n('para', 12);
    act(store, (doc) => bindVariable(doc, [text], 'fontWeight', weight));
    act(store, (doc) => bindVariable(doc, [text], 'italic', italic));
    act(store, (doc) => bindVariable(doc, [text], 'characters', count));
    act(store, (doc) => bindVariable(doc, [text], 'paragraphSpacing', spacing));
    expect(layer<TextNode>(store, text)).toMatchObject({ fontWeight: 600, italic: true, characters: '3.5', paragraphSpacing: 12 });
  });

  it('colour alpha sets the paint opacity and a "true"/"false" string sets visibility', () => {
    const { store, pageId } = start();
    const rect = add(store, 'RECTANGLE', pageId, { width: 10, height: 10, fills: [solidPaint(RED)] });
    const c = variable(store, 'COLOR', 'tint', { ...BLUE, a: 0.25 });
    const shown = variable(store, 'STRING', 'shown', 'false', c.collection);
    act(store, (doc) => bindVariable(doc, [rect], 'fills.0', c.id));
    act(store, (doc) => bindVariable(doc, [rect], 'visible', shown.id));
    expect(layer(store, rect).fills[0]).toMatchObject({ color: BLUE, opacity: 0.25 });
    expect(layer(store, rect).visible).toBe(false);
    // A hand edit of the bound opacity detaches the colour binding.
    act(store, (doc) => ({ ...doc, nodes: { ...doc.nodes, [rect]: { ...(doc.nodes[rect] as LayerNode), fills: [{ ...(layer(store, rect).fills[0] as SolidPaint), opacity: 1 }] } as never } }));
    expect(layer(store, rect).boundVariables['fills.0']).toBeUndefined();
    // Alpha survives a save and load.
    const doc = repairDocument(JSON.parse(JSON.stringify(now(store)))).doc;
    expect(doc.variables[c.id]!.valuesByMode[c.mode]).toEqual({ ...BLUE, a: 0.25 });
  });

  it("offers variables by Figma's fine scopes", () => {
    const { store, pageId } = start();
    const rect = add(store, 'RECTANGLE', pageId, { width: 10, height: 10, fills: [solidPaint(RED)] });
    const radius = variable(store, 'FLOAT', 'radius', 4);
    const gap = variable(store, 'FLOAT', 'gap', 4, radius.collection);
    act(store, (doc) => updateVariable(doc, radius.id, { scopes: ['CORNER_RADIUS'] }));
    act(store, (doc) => updateVariable(doc, gap.id, { scopes: ['GAP'] }));
    const ids = (key: string) => variablesFor(now(store), layer(store, rect), key).map((entry) => entry.id);
    expect(ids('cornerRadius')).toEqual([radius.id]);
    expect(ids('cornerRadii.0')).toEqual([radius.id]);
    const fill = variable(store, 'COLOR', 'fill', RED, radius.collection);
    act(store, (doc) => updateVariable(doc, fill.id, { scopes: ['ALL_FILLS'] }));
    expect(ids('fills.0')).toEqual([fill.id]);
  });
});

describe('styles bound to variables', () => {
  it('a colour style takes its colour from a variable in the mode of each layer', () => {
    const { store, pageId } = start();
    const light = add(store, 'FRAME', pageId, { width: 100, height: 100 });
    const dark = add(store, 'FRAME', pageId, { x: 200, width: 100, height: 100 });
    const a = add(store, 'RECTANGLE', light, { width: 10, height: 10, fills: [solidPaint(RED)] });
    const b = add(store, 'RECTANGLE', dark, { width: 10, height: 10, fills: [solidPaint(RED)] });
    const surface = variable(store, 'COLOR', 'surface', { r: 1, g: 1, b: 1 });
    const darkMode = make(store, (doc) => addMode(doc, surface.collection, 'Dark'));
    act(store, (doc) => setVariableValue(doc, surface.id, darkMode, { r: 0, g: 0, b: 0 }));
    act(store, (doc) => setVariableMode(doc, dark, surface.collection, darkMode));
    const style = make(store, (doc) => createStyle(doc, a, 'fills', 'Surface'));
    act(store, (doc) => bindStyleVariable(doc, style, 'paints.0', surface.id));
    act(store, (doc) => ({ ...doc, nodes: { ...doc.nodes, [b]: { ...(doc.nodes[b] as LayerNode), styleRefs: { fills: style } } as never } }));
    expect((layer(store, a).fills[0] as SolidPaint).color).toEqual({ r: 1, g: 1, b: 1 });
    expect((layer(store, b).fills[0] as SolidPaint).color).toEqual({ r: 0, g: 0, b: 0 });
    // A change of the variable flows through the style.
    act(store, (doc) => setVariableValue(doc, surface.id, darkMode, BLUE));
    expect((layer(store, b).fills[0] as SolidPaint).color).toEqual(BLUE);
    expect(layer(store, b).styleRefs.fills).toBe(style);
    // Bindings of a style survive a save and load; a wrong type is refused.
    expect(repairDocument(JSON.parse(JSON.stringify(now(store)))).doc.styles[style]!.boundVariables).toEqual({ 'paints.0': surface.id });
    const n = variable(store, 'FLOAT', 'n', 1, surface.collection);
    expect(bindStyleVariable(now(store), style, 'paints.0', n.id)).toBe(now(store));
  });

  it('a text style takes its size from a variable', () => {
    const { store, pageId } = start();
    const text = add(store, 'TEXT', pageId, { characters: 'Hi' } as LayerPatch);
    const size = variable(store, 'FLOAT', 'size', 30);
    const style = make(store, (doc) => createStyle(doc, text, 'text', 'Heading'));
    act(store, (doc) => bindStyleVariable(doc, style, 'text.fontSize', size.id));
    expect(layer<TextNode>(store, text).fontSize).toBe(30);
  });

  it('creates, duplicates and hides styles', () => {
    const { store } = start();
    const style = make(store, (doc) => createBlankStyle(doc, 'PAINT', 'Accent'));
    const copy = make(store, (doc) => duplicateStyle(doc, style));
    expect(now(store).styles[copy]).toMatchObject({ name: 'Accent copy', type: 'PAINT', remote: null });
    act(store, (doc) => setStyleHidden(doc, copy, true));
    expect(Object.keys(publishContent(now(store)).styles)).toEqual([style]);
  });
});

describe('variable manager', () => {
  it('duplicates, reorders, groups, renames in bulk and filters', () => {
    const { store, pageId } = start();
    const a = variable(store, 'COLOR', 'color/brand', RED);
    const b = variable(store, 'FLOAT', 'space/sm', 4, a.collection);
    const c = variable(store, 'FLOAT', 'space/md', 8, a.collection);
    const copy = make(store, (doc) => duplicateVariable(doc, b.id));
    const names = () => listVariables(now(store), a.collection).map((entry) => entry.name);
    expect(now(store).variables[copy]).toMatchObject({ name: 'space/sm copy', valuesByMode: { [a.mode]: 4 } });
    expect(names().indexOf('space/sm copy')).toBe(names().indexOf('space/sm') + 1);
    act(store, (doc) => moveVariables(doc, a.collection, [c.id], 0));
    expect(names()[0]).toBe('space/md');
    expect(variableGroups(now(store), a.collection)).toEqual(['color', 'space']);
    act(store, (doc) => renameGroup(doc, a.collection, 'space', 'spacing'));
    expect(names()).toContain('spacing/md');
    act(store, (doc) => groupVariables(doc, [a.id], 'colours/core'));
    expect(now(store).variables[a.id]!.name).toBe('colours/core/brand');
    act(store, (doc) => bulkRenameVariables(doc, '^spacing/(\\w+)$', 'gap/$1', { regex: true }));
    expect(names()).toEqual(expect.arrayContaining(['gap/md', 'gap/sm']));
    act(store, (doc) => bulkUpdateVariables(doc, [b.id, c.id], { scopes: ['GAP'] }));
    expect(now(store).variables[c.id]!.scopes).toEqual(['GAP']);

    const rect = add(store, 'RECTANGLE', pageId, { width: 10, height: 10, fills: [solidPaint(BLUE)] });
    act(store, (doc) => bindVariable(doc, [rect], 'fills.0', a.id));
    const filter = (f: Parameters<typeof filterVariables>[1]) => filterVariables(now(store), f).map((entry) => entry.id);
    expect(filter({ query: '#ff0000' })).toEqual([a.id]);
    expect(filter({ type: 'COLOR' })).toEqual([a.id]);
    expect(filter({ usedOn: [rect] })).toEqual([a.id]);
    expect(filter({ unused: true })).not.toContain(a.id);
    expect(variableUsage(now(store))[a.id]!.layers).toEqual([rect]);
    act(store, (doc) => setVariableValue(doc, c.id, a.mode, { alias: b.id }));
    act(store, (doc) => ({ ...doc, variables: Object.fromEntries(Object.entries(doc.variables).filter(([id]) => id !== b.id)) }));
    expect(filter({ brokenAlias: true })).toEqual([c.id]);
  });

  it('duplicates and reorders modes; the first is the default', () => {
    const { store, pageId } = start();
    const v = variable(store, 'FLOAT', 'size', 4);
    act(store, (doc) => setVariableValue(doc, v.id, v.mode, 7));
    const copy = make(store, (doc) => duplicateMode(doc, v.collection, v.mode));
    const collection = () => now(store).variableCollections[v.collection]!;
    expect(collection().modes.map((mode) => mode.name)).toEqual(['Mode 1', 'Mode 1 copy']);
    expect(now(store).variables[v.id]!.valuesByMode[copy]).toBe(7);
    act(store, (doc) => setVariableValue(doc, v.id, copy, 9));
    act(store, (doc) => setDefaultMode(doc, v.collection, copy));
    expect(modeFor(now(store), pageId, v.collection)).toBe(copy);
    act(store, (doc) => moveMode(doc, v.collection, copy, 5));
    expect(collection().modes[1]!.id).toBe(copy);
    const dup = make(store, (doc) => duplicateCollection(doc, v.collection));
    expect(listVariables(now(store), dup)).toHaveLength(1);
  });

  it('keeps hidden variables and collections out of what is published, unless needed', () => {
    const { store, pageId } = start();
    const base = variable(store, 'COLOR', 'base', RED);
    const brand = variable(store, 'COLOR', 'brand', RED, base.collection);
    act(store, (doc) => setVariableValue(doc, brand.id, brand.mode, { alias: base.id }));
    act(store, (doc) => updateVariable(doc, base.id, { hiddenFromPublishing: true }));
    // Needed by "brand", which stands for it.
    expect(Object.keys(publishContent(now(store)).variables).sort()).toEqual([base.id, brand.id].sort());
    act(store, (doc) => setVariableValue(doc, brand.id, brand.mode, BLUE));
    expect(Object.keys(publishContent(now(store)).variables)).toEqual([brand.id]);
    const other = make(store, (doc) => createCollection(doc, 'Private'));
    act(store, (doc) => setCollectionHidden(doc, other, true));
    expect(publishContent(now(store)).variableCollections[other]).toBeUndefined();
    void pageId;
    const repaired = repairDocument(JSON.parse(JSON.stringify(now(store)))).doc;
    expect(repaired.variableCollections[other]!.hiddenFromPublishing).toBe(true);
    expect(repaired.variables[base.id]!.hiddenFromPublishing).toBe(true);
  });
});

describe('modes in expressions', () => {
  it('{name:Mode} reads a variable in a mode', () => {
    const { store, pageId } = start();
    const v = variable(store, 'FLOAT', 'size', 4);
    const large = make(store, (doc) => addMode(doc, v.collection, 'Large'));
    act(store, (doc) => setVariableValue(doc, v.id, large, 10));
    expect(resolveVariableInMode(now(store), v.id, 'large', pageId)).toBe(10);
    expect(evaluate('{size:Large} * 2', (name) => (name === 'size:Large' ? (resolveVariableInMode(now(store), v.id, 'Large', pageId) as number | null) : null))).toBe(20);
    expect(expressionProblem('{size:Large} + 1', ['size'])).toBeNull();
  });
});

describe('design tokens (DTCG) and code', () => {
  function themed(): { store: EditorStore; collection: string; light: string; dark: string } {
    const { store } = start();
    const base = variable(store, 'COLOR', 'color/base', RED);
    const dark = make(store, (doc) => addMode(doc, base.collection, 'Dark'));
    act(store, (doc) => setVariableValue(doc, base.id, dark, { ...BLUE, a: 0.5 }));
    const surface = variable(store, 'COLOR', 'color/surface', RED, base.collection);
    act(store, (doc) => setVariableValue(doc, surface.id, base.mode, { alias: base.id }));
    const space = variable(store, 'FLOAT', 'space/md', 8, base.collection);
    act(store, (doc) => updateVariable(doc, space.id, { scopes: ['GAP'], description: 'Medium gap' }));
    variable(store, 'STRING', 'font', 'Inter', base.collection);
    variable(store, 'BOOLEAN', 'flag', true, base.collection);
    return { store, collection: base.collection, light: base.mode, dark };
  }

  it('exports DTCG per mode and imports it back the same', () => {
    const { store, collection, dark } = themed();
    const json = exportDtcg(now(store), collection, dark) as Record<string, Record<string, Record<string, unknown>>>;
    expect(json.color!.base).toMatchObject({ $type: 'color', $value: { colorSpace: 'srgb', components: [0, 0, 1], alpha: 0.5 } });
    expect(json.space!.md).toMatchObject({ $type: 'dimension', $value: { value: 8, unit: 'px' }, $description: 'Medium gap' });
    const light = exportDtcg(now(store), collection) as Record<string, Record<string, Record<string, unknown>>>;
    expect(light.color!.surface!.$value).toBe('{color.base}');

    const fresh = createDocument('Other');
    const { doc, report } = importDtcg(
      fresh,
      [
        { modeName: 'Light', json: light },
        { modeName: 'Dark', json },
      ],
      { collectionName: 'Theme' },
    );
    expect(report.skipped).toEqual([]);

    expect(report.created.sort()).toEqual(['color/base', 'color/surface', 'flag', 'font', 'space/md']);
    const id = report.collectionId as string;
    const vars = listVariables(doc, id);
    const byName = (name: string) => vars.find((entry) => entry.name === name)!;
    const modes = doc.variableCollections[id]!.modes;
    expect(modes.map((mode) => mode.name)).toEqual(['Light', 'Dark']);
    expect(byName('color/base').valuesByMode[modes[1]!.id]).toEqual({ r: 0, g: 0, b: 1, a: 0.5 });
    expect(byName('color/surface').valuesByMode[modes[0]!.id]).toEqual({ alias: byName('color/base').id });
    expect(byName('space/md')).toMatchObject({ type: 'FLOAT', scopes: ['GAP'], description: 'Medium gap' });
    expect(byName('flag').type).toBe('BOOLEAN');
    // The result is a valid document.
    expect(repairDocument(JSON.parse(JSON.stringify(doc))).repairs).toEqual([]);
  });

  it('imports into an existing collection: matches by name, adds modes, reports what it skipped', () => {
    const { store, collection } = themed();
    const { doc, report } = importDtcg(
      now(store),
      [{ modeName: 'Brand', json: { space: { $type: 'dimension', md: { $value: '1rem' } }, odd: { $type: 'shadow', $value: {} }, color: { base: { $type: 'number', $value: 3 } } } }],
      { collectionId: collection },
    );
    expect(report.updated).toEqual(['space/md']);
    expect(report.skipped.map((entry) => entry.name)).toEqual(['odd', 'color/base']);
    const brand = doc.variableCollections[collection]!.modes.find((mode) => mode.name === 'Brand')!;
    const md = listVariables(doc, collection).find((entry) => entry.name === 'space/md')!;
    expect(md.valuesByMode[brand.id]).toBe(16);
    // Every variable has a value in the new mode.
    for (const v of listVariables(doc, collection)) expect(v.valuesByMode[brand.id]).toBeDefined();
  });

  it('a new collection keeps only tokens in every file with the same type', () => {
    const { report } = importDtcg(createDocument('x'), [
      { modeName: 'A', json: { a: { $type: 'number', $value: 1 }, b: { $type: 'number', $value: 2 } } },
      { modeName: 'B', json: { a: { $type: 'number', $value: 3 } } },
    ]);
    expect(report.created).toEqual(['a']);
    expect(report.skipped).toEqual([{ name: 'b', reason: 'not in every mode with the same type' }]);
  });

  it('writes CSS per mode, SCSS, Tailwind, Swift and Kotlin', () => {
    const { store } = themed();
    const css = exportCss(now(store));
    expect(css).toContain(':root {');
    expect(css).toContain('--color-base: #ff0000;');
    expect(css).toContain('--color-surface: var(--color-base);');
    expect(css).toContain('--space-md: 8px;');
    expect(css).toContain('[data-theme="dark"] {');
    expect(css).toContain('--color-base: #0000ff80;');
    expect(exportScss(now(store))).toContain('$space-md: 8px;');
    expect(exportTailwind(now(store))).toContain('"color-base": "var(--color-base)"');
    expect(exportSwift(now(store))).toContain('static let colorBase = Color(red: 0, green: 0, blue: 1, opacity: 0.5)');
    expect(exportKotlin(now(store))).toContain('val spaceMd = 8.dp');
    expect(exportTokens(now(store), 'dtcg').map((file) => file.name)).toEqual(['Theme.Mode 1.tokens.json', 'Theme.Dark.tokens.json']);
  });

  it('parses colours and imports CSS custom properties', () => {
    expect(parseColor('#f00')).toEqual({ r: 1, g: 0, b: 0 });
    expect(parseColor('#ff000080')).toEqual({ r: 1, g: 0, b: 0, a: 0.502 });
    expect(parseColor('rgb(255 0 0 / 50%)')).toEqual({ r: 1, g: 0, b: 0, a: 0.5 });
    expect(parseColor('hsl(120, 100%, 50%)')).toEqual({ r: 0, g: 1, b: 0 });
    expect(parseColor('nope')).toBeNull();
    const { doc, report } = importCssVariables(createDocument('x'), ':root { --brand: #00f; --gap: 0.5rem; --font: "Inter"; }');
    expect(report.created.sort()).toEqual(['brand', 'font', 'gap']);
    const gap = listVariables(doc).find((entry) => entry.name === 'gap')!;
    expect(Object.values(gap.valuesByMode)[0]).toBe(8);
  });
});

describe('canvas helpers', () => {
  it('previews a frame in every mode side by side', () => {
    const { store, pageId } = start();
    const frame = add(store, 'FRAME', pageId, { x: 0, width: 100, height: 100, fills: [solidPaint(RED)] });
    const bg = variable(store, 'COLOR', 'bg', RED);
    const dark = make(store, (doc) => addMode(doc, bg.collection, 'Dark'));
    act(store, (doc) => setVariableValue(doc, bg.id, dark, BLUE));
    act(store, (doc) => bindVariable(doc, [frame], 'fills.0', bg.id));
    let copies: NodeId[] = [];
    act(store, (doc) => {
      const out = previewAllModes(doc, frame, bg.collection);
      copies = out.ids;
      return out.doc;
    });
    expect(copies).toHaveLength(1);
    const copy = layer(store, copies[0]!);
    expect(copy).toMatchObject({ x: 140, name: 'Frame 1 – Dark', variableModes: { [bg.collection]: dark } });
    expect((copy.fills[0] as SolidPaint).color).toEqual(BLUE);
  });

  it('turns the raw values of a selection into bound variables', () => {
    const { store, pageId } = start();
    const frame = add(store, 'FRAME', pageId, { width: 100, height: 100, fills: [solidPaint(RED)], cornerRadius: 8 });
    const a = add(store, 'RECTANGLE', frame, { width: 10, height: 10, fills: [solidPaint(RED)], cornerRadius: 8 });
    const b = add(store, 'RECTANGLE', frame, { width: 10, height: 10, fills: [solidPaint(BLUE)] });
    let result = { collectionId: '', created: 0, bound: 0 };
    act(store, (doc) => {
      const out = tokenizeSelection(doc, [frame]);
      result = out;
      return out.doc;
    });
    expect(result).toMatchObject({ created: 3, bound: 5 });
    expect(listVariables(now(store), result.collectionId).map((entry) => entry.name).sort()).toEqual(['color/0000ff', 'color/ff0000', 'radius/8']);
    expect(layer(store, a).boundVariables['fills.0']).toBe(layer(store, frame).boundVariables['fills.0']);
    expect(layer(store, b).boundVariables['fills.0']).toBeDefined();
    // Changing the variable changes every layer that had that colour.
    act(store, (doc) => setVariableValue(doc, layer(store, a).boundVariables['fills.0']!, now(store).variableCollections[result.collectionId]!.modes[0]!.id, BLUE));
    expect((layer(store, frame).fills[0] as SolidPaint).color).toEqual(BLUE);
  });
});
