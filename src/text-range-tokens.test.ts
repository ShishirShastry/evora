import { describe, expect, it } from 'vitest';
import {
  addLayer,
  addMode,
  approximateMeasurer,
  bindRangeVariable,
  createCollection,
  createDocument,
  createStyle,
  createVariable,
  deleteStyle,
  getPages,
  layoutText,
  rangeTextStyleBetween,
  rangeTokenSummary,
  rangeVariableBetween,
  rangeVariablesFor,
  repairDocument,
  setRangeTextStyle,
  setTextStyle,
  setVariableMode,
  setVariableValue,
  styleTextRange,
  updateStyle,
  updateVariable,
  type Document,
  type LayerPatch,
  type NodeId,
  type TextNode,
  type VariableType,
  type VariableValue,
} from './core';
import { compileSchema, decodeBinarySchema, readFig, readZip, rangeCssFor, inspectLayer, sha256Hex, writeFig, type FigEnvironment, type KiwiObject } from './core';
import { textRuns } from './core/dev/screen';
import { createEditorStore, type EditorStore } from './state/editorStore';

const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);
const node = (store: EditorStore, id: NodeId): TextNode => now(store).nodes[id] as TextNode;

function make(store: EditorStore, fn: (doc: Document) => { doc: Document; id: string } | null): string {
  let id = '';
  act(store, (doc) => {
    const out = fn(doc) as { doc: Document; id: string };
    id = out.id;
    return out.doc;
  });
  return id;
}

/** A store with a text layer "Hello brave world" (20px Inter 400) and a "Heading" style (32px 700, line 40, spacing 2, paragraph 12). */
function setup(props: LayerPatch = {}): { store: EditorStore; id: NodeId; heading: string; pageId: NodeId } {
  const store = createEditorStore(createDocument('Ranges'));
  const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
  let id = '';
  let source = '';
  act(store, (doc) => {
    const a = addLayer(doc, 'TEXT', pageId, { characters: 'Hello brave world', fontSize: 20, ...props });
    const b = addLayer(a.doc, 'TEXT', pageId, { y: 200, characters: 'Source', fontSize: 32, fontWeight: 700, lineHeight: 40, letterSpacing: 2, paragraphSpacing: 12 });
    id = a.id;
    source = b.id;
    return b.doc;
  });
  const heading = make(store, (doc) => createStyle(doc, source, 'text', 'Heading'));
  return { store, id, heading, pageId };
}

function variable(store: EditorStore, collection: string, type: VariableType, name: string, value: VariableValue): string {
  return make(store, (doc) => createVariable(doc, collection, type, name, value));
}

describe('text styles on part of a text', () => {
  it('applies a style to selected characters only, and the style is written into the range', () => {
    const { store, id, heading } = setup();
    act(store, (doc) => setRangeTextStyle(doc, id, 6, 11, heading));
    const ranges = node(store, id).styleRanges;
    expect(ranges).toEqual([{ start: 6, end: 11, fontFamily: 'Inter', fontSize: 32, fontWeight: 700, italic: false, letterSpacing: 2, textDecoration: 'NONE', lineHeight: 40, paragraphSpacing: 12, textStyleId: heading }]);
    expect(rangeTextStyleBetween(node(store, id), 6, 11)).toBe(heading);
    expect(rangeTextStyleBetween(node(store, id), 0, 3)).toBeNull();
    expect(rangeTextStyleBetween(node(store, id), 3, 8)).toBe('mixed');
    // The layer itself is unchanged.
    expect(node(store, id)).toMatchObject({ fontSize: 20, fontWeight: 400 });
    // Rendering: the styled word is set in the style's size.
    const laid = layoutText(node(store, id), approximateMeasurer);
    const runs = laid.lines.flatMap((line) => line.runs);
    expect(runs.find((run) => run.text.includes('brave'))?.style.fontSize).toBe(32);
    expect(runs.find((run) => run.text.includes('Hello'))?.style.fontSize).toBe(20);
  });

  it('follows the style when it changes, and keeps the look when the style is deleted', () => {
    const { store, id, heading } = setup();
    act(store, (doc) => setRangeTextStyle(doc, id, 6, 11, heading));
    act(store, (doc) => updateStyle(doc, heading, { text: { ...doc.styles[heading]!.text, fontSize: 48, lineHeight: null } }));
    expect(node(store, id).styleRanges[0]).toMatchObject({ fontSize: 48, textStyleId: heading });
    // The style's line height is automatic and so is the layer's: the range has none of its own.
    expect(node(store, id).styleRanges[0]!.lineHeight).toBeUndefined();
    act(store, (doc) => deleteStyle(doc, heading));
    expect(node(store, id).styleRanges[0]).toMatchObject({ fontSize: 48 });
    expect(node(store, id).styleRanges[0]!.textStyleId).toBeUndefined();
  });

  it('detaches the part a hand edit touches, and only that part', () => {
    const { store, id, heading } = setup();
    act(store, (doc) => setRangeTextStyle(doc, id, 6, 17, heading));
    act(store, (doc) => styleTextRange(doc, id, 12, 17, { fontWeight: 400 }));
    const ranges = node(store, id).styleRanges;
    expect(ranges[0]).toMatchObject({ start: 6, end: 12, textStyleId: heading, fontWeight: 700 });
    expect(ranges[1]).toMatchObject({ start: 12, end: 17, fontSize: 32 });
    expect(ranges[1]!.textStyleId).toBeUndefined();
    // A colour does not take a part off its text style.
    act(store, (doc) => styleTextRange(doc, id, 6, 12, { color: { r: 1, g: 0, b: 0 } }));
    expect(node(store, id).styleRanges[0]).toMatchObject({ textStyleId: heading, color: { r: 1, g: 0, b: 0 } });
    // A size for the whole layer replaces the parts' sizes and their styles.
    act(store, (doc) => setTextStyle(doc, [id], { fontSize: 18 }));
    expect(node(store, id).styleRanges.some((range) => range.textStyleId !== undefined || range.fontSize !== undefined)).toBe(false);
  });

  it('carries the style to characters typed inside it, and takes it off with null', () => {
    const { store, id, heading } = setup();
    act(store, (doc) => setRangeTextStyle(doc, id, 6, 11, heading));
    act(store, (doc) => setRangeTextStyle(doc, id, 0, 17, null));
    expect(node(store, id).styleRanges[0]).toMatchObject({ start: 6, end: 11, fontSize: 32 });
    expect(node(store, id).styleRanges[0]!.textStyleId).toBeUndefined();
    // A style that is not a text style is refused.
    const doc = now(store);
    expect(setRangeTextStyle(doc, id, 0, 3, 'nope')).toBe(doc);
  });

  it('survives saving and reading the file, and drops what does not fit', () => {
    const { store, id, heading } = setup();
    act(store, (doc) => setRangeTextStyle(doc, id, 6, 11, heading));
    const read = repairDocument(JSON.parse(JSON.stringify(now(store)))).doc;
    expect((read.nodes[id] as TextNode).styleRanges[0]).toMatchObject({ textStyleId: heading, paragraphSpacing: 12 });
    const raw = JSON.parse(JSON.stringify(now(store)));
    raw.nodes[id].styleRanges = [{ start: 0, end: 3, textStyleId: 5, boundVariables: { width: 'v', fontSize: 'v1', color: '' }, paragraphSpacing: -4 }];
    const again = repairDocument(raw).doc;
    expect((again.nodes[id] as TextNode).styleRanges).toEqual([{ start: 0, end: 3, paragraphSpacing: 0, boundVariables: { fontSize: 'v1' } }]);
  });
});

describe('variables on part of a text', () => {
  it('binds size, family, weight, line height, letter spacing, paragraph spacing and colour, and follows modes', () => {
    const { store, id } = setup({ characters: 'One\nTwo' });
    const collection = make(store, (doc) => createCollection(doc, 'Type'));
    const size = variable(store, collection, 'FLOAT', 'size', 24);
    const family = variable(store, collection, 'STRING', 'family', 'Roboto');
    const weight = variable(store, collection, 'FLOAT', 'weight', 600);
    const leading = variable(store, collection, 'FLOAT', 'leading', 30);
    const tracking = variable(store, collection, 'FLOAT', 'tracking', 1.5);
    const gap = variable(store, collection, 'FLOAT', 'gap', 16);
    const ink = variable(store, collection, 'COLOR', 'ink', { r: 0, g: 0, b: 1 });
    const bindings: [string, string][] = [['fontSize', size], ['fontFamily', family], ['fontWeight', weight], ['lineHeight', leading], ['letterSpacing', tracking], ['paragraphSpacing', gap], ['color', ink]];
    for (const [key, variableId] of bindings) act(store, (doc) => bindRangeVariable(doc, id, 0, 3, key, variableId));
    const range = node(store, id).styleRanges[0]!;
    expect(range).toMatchObject({ start: 0, end: 3, fontSize: 24, fontFamily: 'Roboto', fontWeight: 600, lineHeight: 30, letterSpacing: 1.5, paragraphSpacing: 16, color: { r: 0, g: 0, b: 1 } });
    expect(Object.keys(range.boundVariables ?? {}).sort()).toEqual(bindings.map(([key]) => key).sort());
    expect(rangeVariableBetween(node(store, id), 0, 3, 'fontSize')).toBe(size);
    expect(rangeVariableBetween(node(store, id), 0, 7, 'fontSize')).toBe('mixed');
    // Paragraph spacing of the first paragraph is the range's own: the second line starts 16px further down.
    const laid = layoutText(node(store, id), approximateMeasurer);
    expect(laid.lines[1]!.top - laid.lines[0]!.top).toBe(30 + 16);

    // Changing the variable changes the characters.
    const mode = now(store).variableCollections[collection]!.modes[0]!.id;
    act(store, (doc) => setVariableValue(doc, size, mode, 40));
    expect(node(store, id).styleRanges[0]!.fontSize).toBe(40);
    // Another mode, chosen on the layer, gives other values.
    const dark = make(store, (doc) => addMode(doc, collection, 'Large'));
    act(store, (doc) => setVariableValue(doc, size, dark, 64));
    act(store, (doc) => setVariableMode(doc, id, collection, dark));
    expect(node(store, id).styleRanges[0]!.fontSize).toBe(64);
    act(store, (doc) => setVariableMode(doc, id, collection, null));
    expect(node(store, id).styleRanges[0]!.fontSize).toBe(40);
  });

  it('unbinds the key a hand edit changes, and unbinds with null keeping the value', () => {
    const { store, id } = setup();
    const collection = make(store, (doc) => createCollection(doc, 'Type'));
    const size = variable(store, collection, 'FLOAT', 'size', 24);
    const ink = variable(store, collection, 'COLOR', 'ink', { r: 0, g: 1, b: 0 });
    act(store, (doc) => bindRangeVariable(bindRangeVariable(doc, id, 0, 5, 'fontSize', size), id, 0, 5, 'color', ink));
    act(store, (doc) => styleTextRange(doc, id, 0, 5, { fontSize: 10 }));
    expect(node(store, id).styleRanges[0]).toMatchObject({ fontSize: 10, boundVariables: { color: ink } });
    act(store, (doc) => bindRangeVariable(doc, id, 0, 5, 'color', null));
    expect(node(store, id).styleRanges[0]).toMatchObject({ color: { r: 0, g: 1, b: 0 } });
    expect(node(store, id).styleRanges[0]!.boundVariables).toBeUndefined();
  });

  it('offers only variables of the right type and scope, and lets a style decide its keys first', () => {
    const { store, id, heading } = setup();
    const collection = make(store, (doc) => createCollection(doc, 'Type'));
    const size = variable(store, collection, 'FLOAT', 'size', 24);
    const radius = variable(store, collection, 'FLOAT', 'radius', 4);
    act(store, (doc) => updateVariable(doc, radius, { scopes: ['CORNER_RADIUS'] }));
    const ink = variable(store, collection, 'COLOR', 'ink', { r: 0, g: 1, b: 0 });
    expect(rangeVariablesFor(now(store), 'fontSize').map((v) => v.id)).toEqual([size]);
    expect(rangeVariablesFor(now(store), 'color').map((v) => v.id)).toEqual([ink]);
    const before = now(store);
    expect(bindRangeVariable(before, id, 0, 5, 'fontSize', ink)).toBe(before);
    expect(bindRangeVariable(before, id, 0, 5, 'width', size)).toBe(before);
    act(store, (doc) => bindRangeVariable(setRangeTextStyle(doc, id, 0, 5, heading), id, 0, 5, 'fontSize', size));
    expect(node(store, id).styleRanges[0]).toMatchObject({ fontSize: 32, textStyleId: heading, boundVariables: { fontSize: size } });
    act(store, (doc) => setRangeTextStyle(doc, id, 0, 5, null));
    expect(node(store, id).styleRanges[0]).toMatchObject({ fontSize: 24 });
    expect(rangeTokenSummary(now(store), node(store, id).styleRanges[0]!)).toEqual(['font size → size']);
  });

  it('binds to a variable in a style: the style resolves in the layer\'s mode', () => {
    const { store, id, heading } = setup();
    const collection = make(store, (doc) => createCollection(doc, 'Type'));
    const size = variable(store, collection, 'FLOAT', 'size', 26);
    act(store, (doc) => ({ ...doc, styles: { ...doc.styles, [heading]: { ...doc.styles[heading]!, boundVariables: { 'text.fontSize': size } } } }));
    act(store, (doc) => setRangeTextStyle(doc, id, 0, 5, heading));
    expect(node(store, id).styleRanges[0]).toMatchObject({ fontSize: 26 });
  });
});

const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array };
const env: FigEnvironment = {
  inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)),
  deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)),
  sha256Hex,
  measurer: approximateMeasurer,
};
async function written(bytes: Uint8Array): Promise<KiwiObject[]> {
  const entries = await readZip(bytes, env.inflateRaw);
  const canvas = entries.find((entry) => entry.name === 'canvas.fig')!.bytes;
  const view = new DataView(canvas.buffer, canvas.byteOffset, canvas.byteLength);
  const first = view.getUint32(12, true);
  const second = view.getUint32(16 + first, true);
  const schema = decodeBinarySchema(new Uint8Array(zlib.inflateRawSync(canvas.subarray(16, 16 + first))));
  const message = compileSchema(schema).decode('Message', new Uint8Array(zlib.inflateRawSync(canvas.subarray(20 + first, 20 + first + second))));
  return message.nodeChanges as KiwiObject[];
}

/** A text whose "brave" uses the Heading style and whose "world" has its size and colour bound to variables. */
function tokenText(): { store: EditorStore; id: NodeId; heading: string; size: string; ink: string } {
  const { store, id, heading } = setup();
  act(store, (doc) => patchName(doc, id));
  const collection = make(store, (doc) => createCollection(doc, 'Type'));
  const size = variable(store, collection, 'FLOAT', 'type/size', 24);
  const ink = variable(store, collection, 'COLOR', 'ink', { r: 0, g: 0, b: 1 });
  act(store, (doc) => bindRangeVariable(bindRangeVariable(setRangeTextStyle(doc, id, 6, 11, heading), id, 12, 17, 'fontSize', size), id, 12, 17, 'color', ink));
  return { store, id, heading, size, ink };
}
const patchName = (doc: Document, id: NodeId): Document => ({ ...doc, nodes: { ...doc.nodes, [id]: { ...doc.nodes[id]!, name: 'Copy' } as TextNode } });

describe('text range tokens in .fig files', () => {
  it('writes styleIdForText, variableConsumptionMap and colorVar on the parts, and reads them back', async () => {
    const { store, id } = tokenText();
    const doc = now(store);
    const out = await writeFig(doc, {}, env);
    const changes = await written(out.bytes);
    const copy = changes.find((change) => change.name === 'Copy')!;
    const headingNode = changes.find((change) => change.name === 'Heading' && change.styleType === 'TEXT')!;
    const table = (copy.textData as KiwiObject).styleOverrideTable as KiwiObject[];
    const styled = table.find((entry) => entry.styleIdForText)!;
    expect((styled.styleIdForText as KiwiObject).guid).toEqual(headingNode.guid);
    expect(styled).toMatchObject({ fontSize: 32, paragraphSpacing: 12 });
    const bound = table.find((entry) => entry.variableConsumptionMap)!;
    const sizeNode = changes.find((change) => change.name === 'type/size')!;
    expect((bound.variableConsumptionMap as KiwiObject).entries).toEqual([{ variableField: 'FONT_SIZE', variableData: expect.objectContaining({ value: { alias: { guid: sizeNode.guid } } }) }]);
    expect(((bound.fillPaints as KiwiObject[])[0]!.colorVar as KiwiObject).value).toEqual({ alias: { guid: changes.find((change) => change.name === 'ink')!.guid } });

    const read = await readFig(out.bytes, 'Back', env);
    const text = Object.values(read.doc.nodes).find((n) => n.type === 'TEXT' && n.name === 'Copy') as TextNode;
    const styleId = Object.values(read.doc.styles).find((style) => style.name === 'Heading')!.id;
    const sizeId = Object.values(read.doc.variables).find((v) => v.name === 'type/size')!.id;
    const inkId = Object.values(read.doc.variables).find((v) => v.name === 'ink')!.id;
    expect(text.styleRanges.find((range) => range.start === 6)).toMatchObject({ end: 11, textStyleId: styleId, fontSize: 32 });
    expect(text.styleRanges.find((range) => range.start === 12)).toMatchObject({ end: 17, fontSize: 24, boundVariables: { fontSize: sizeId, color: inkId } });
    void id;
  });
});

describe('text range tokens in Inspect and Dev Mode code', () => {
  it('names the style and variables of each part, and writes bound values as CSS variables', () => {
    const { store, id } = tokenText();
    const doc = now(store);
    const sections = inspectLayer(doc, id);
    const rows = sections.find((section) => section.title === 'Text ranges')!.rows;
    expect(rows.find((row) => row.label.includes('brave'))!.value).toContain('style Heading');
    expect(rows.find((row) => row.label.includes('world'))!.value).toContain('font size → type/size');
    const node = doc.nodes[id] as TextNode;
    const world = node.styleRanges.find((range) => range.start === 12)!;
    expect(rangeCssFor(node, world, undefined, doc)).toEqual(['color: var(--ink, #0000FF);', 'font-size: var(--type-size, 24px);']);
    // Without the document, plain values as before.
    expect(rangeCssFor(node, world)).toEqual(['color: #0000FF;', 'font-size: 24px;']);
    expect(textRuns(node, doc).find((run) => run.text === 'world')!.declarations).toContain('font-size: var(--type-size, 24px);');
  });
});

describe('text range tokens in the plugin API', () => {
  it('sets and reads a range text style and range variable bindings, as Figma plugins do', async () => {
    const { PluginApi } = await import('./plugins/api');
    const { store, id, heading } = setup();
    const collection = make(store, (doc) => createCollection(doc, 'Type'));
    const size = variable(store, collection, 'FLOAT', 'size', 22);
    const ink = variable(store, collection, 'COLOR', 'ink', { r: 1, g: 0, b: 0 });
    const api = new PluginApi({ store, manifest: { id: 'com.example.ranges', name: 'Ranges', permissions: ['read', 'write'] } });
    await api.call('setRangeTextStyleId', [id, 0, 5, heading]);
    expect(node(store, id).styleRanges[0]).toMatchObject({ start: 0, end: 5, textStyleId: heading, fontSize: 32 });
    expect(await api.call('getRangeTextStyleId', [id, 0, 5])).toBe(heading);
    expect(await api.call('getRangeTextStyleId', [id, 0, 8])).toBe('mixed');
    await api.call('setRangeBoundVariable', [id, 6, 11, 'fontSize', size]);
    await api.call('setRangeBoundVariable', [id, 6, 11, 'fills', ink]);
    expect(node(store, id).styleRanges[1]).toMatchObject({ start: 6, end: 11, fontSize: 22, color: { r: 1, g: 0, b: 0 }, boundVariables: { fontSize: size, color: ink } });
    expect(await api.call('getRangeBoundVariable', [id, 6, 11, 'fontSize'])).toBe(size);
    expect(await api.call('getRangeBoundVariable', [id, 12, 17, 'fontSize'])).toBeNull();
    await api.call('setRangeBoundVariable', [id, 6, 11, 'fontSize', null]);
    expect(node(store, id).styleRanges[1]!.boundVariables).toEqual({ color: ink });
    await api.call('setRangeTextStyleId', [id, 0, 5, null]);
    expect(node(store, id).styleRanges[0]!.textStyleId).toBeUndefined();
    // Mistakes are told plainly.
    await expect(api.call('setRangeBoundVariable', [id, 0, 5, 'width', size])).rejects.toThrow('A field of a text range is one of');
    await expect(api.call('setRangeBoundVariable', [id, 0, 5, 'fontSize', ink])).rejects.toThrow('cannot be bound');
    await expect(api.call('setRangeTextStyleId', [id, 0, 99, heading])).rejects.toThrow('The end must be a whole number');
    await expect(api.call('setRangeTextStyleId', [id, 0, 5, 'nope'])).rejects.toThrow('There is no text style');
    const reader = new PluginApi({ store, manifest: { id: 'com.example.reader', name: 'Reader', permissions: ['read'] } });
    await expect(reader.call('setRangeTextStyleId', [id, 0, 5, heading])).rejects.toThrow('"write" permission');
    expect(await reader.call('getRangeTextStyleId', [id, 0, 5])).toBeNull();
  });
});
