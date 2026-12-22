import { describe, expect, it } from 'vitest';
import {
  addComponentProp,
  addLayer,
  addMeasurement,
  measurementsOn,
  approximateMeasurer,
  compileSchema,
  createComponent,
  createDocument,
  decodeBinarySchema,
  encodeBinarySchema,
  FIG_SCHEMA,
  getPages,
  parseSchemaText,
  readFig,
  readZip,
  resolveLineHeight,
  setSlotSettings,
  sha256Hex,
  writeFig,
  type Document,
  type FigEnvironment,
  type FrameNode,
  type KiwiObject,
  type LayerNode,
  type TextNode,
  type VectorNode,
  type LayerPatch,
  type NodeId,
  type PageNode,
} from './core';
import { figExtrasSchema } from './core/fig/figExtras';

/**
 * `.fig` extras (src/core/fig/figExtras.ts): Dev Mode measurements and
 * extended collections with Figma's fields, slot limits as Evora's plugin
 * data. Each written, checked in the written data, read back the same, and
 * read from a file built with Figma's fields.
 */

const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array };
const env: FigEnvironment = {
  inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)),
  deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)),
  sha256Hex,
  measurer: approximateMeasurer,
};

const pageOf = (doc: Document): NodeId => (getPages(doc)[0] as PageNode).id;
const byName = (doc: Document, name: string): LayerNode => Object.values(doc.nodes).find((node) => node.type !== 'PAGE' && node.name === name && node.sourceId === null) as LayerNode;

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
const named = (changes: KiwiObject[], name: string): KiwiObject => changes.find((change) => change.name === name) as KiwiObject;

/** Figma's component property definitions (a subset of its schema), for files built here as Figma would write them. */
const PROP_DEFS = `
enum ComponentPropType { BOOL = 0; TEXT = 1; COLOR = 2; INSTANCE_SWAP = 3; VARIANT = 4; NUMBER = 5; IMAGE = 6; SLOT = 7; }
message ComponentPropDef { GUID id = 1; string name = 2; ComponentPropType type = 6; }
`;

function figmaFile(nodeChanges: KiwiObject[]): Uint8Array {
  const text = figExtrasSchema(FIG_SCHEMA).replace('message NodeChange { ', 'message NodeChange { ComponentPropDef[] componentPropDefs = 266; NodeChange[] derivedSymbolData = 1000; ') + PROP_DEFS;
  const schema = parseSchemaText(text);
  const parts = [encodeBinarySchema(schema), compileSchema(schema).encode('Message', { type: 'NODE_CHANGES', nodeChanges, blobs: [] })].map((bytes) => new Uint8Array(zlib.deflateRawSync(bytes)));
  const canvas = new Uint8Array(12 + parts.reduce((sum, part) => sum + 4 + part.length, 0));
  const view = new DataView(canvas.buffer);
  canvas.set(new TextEncoder().encode('fig-kiwi'));
  view.setUint32(8, 106, true);
  let at = 12;
  for (const part of parts) {
    view.setUint32(at, part.length, true);
    canvas.set(part, at + 4);
    at += 4 + part.length;
  }
  return canvas;
}
const g = (session: number, local: number): KiwiObject => ({ sessionID: session, localID: local });
const at = (x: number, y: number): KiwiObject => ({ m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y });
const box = (name: string, local: number, x: number): KiwiObject => ({ guid: g(1, local), type: 'ROUNDED_RECTANGLE', name, parentIndex: { guid: g(0, 1), position: String.fromCharCode(97 + local) }, size: { x: 40, y: 40 }, transform: at(x, 0), visible: true, opacity: 1 });

describe('the schema hook', () => {
  it('adds Figma’s fields once, and leaves fields already there alone', () => {
    const once = figExtrasSchema(FIG_SCHEMA);
    expect(once).toContain('AnnotationMeasurement[] measurements = 384');
    expect(once).toContain('VariableSetID parentVariableSetId = 4');
    expect(figExtrasSchema(once)).toBe(once);
    expect(() => parseSchemaText(once)).not.toThrow();
  });
});

describe('Dev Mode measurements in .fig files', () => {
  function measured(): Document {
    let doc = createDocument('Measured');
    const pageId = pageOf(doc);
    const a = addLayer(doc, 'RECTANGLE', pageId, { name: 'A', x: 0, y: 0, width: 40, height: 40 });
    const b = addLayer(a.doc, 'RECTANGLE', pageId, { name: 'B', x: 100, y: 0, width: 40, height: 40 });
    doc = b.doc;
    doc = addMeasurement(doc, { nodeId: a.id, side: 'RIGHT' }, { nodeId: b.id, side: 'LEFT' }, { offset: 12 })!.doc;
    doc = addMeasurement(doc, { nodeId: a.id, side: 'LEFT' }, { nodeId: b.id, side: 'LEFT' }, { freeText: 'Gutter' })!.doc;
    return doc;
  }

  it('writes them on the page with Figma’s fields and reads them back the same', async () => {
    const doc = measured();
    const out = await writeFig(doc, {}, env);
    expect(out.notWritten).toEqual([]);
    const changes = await written(out.bytes);
    const canvas = changes.find((change) => change.type === 'CANVAS' && change.internalOnly !== true)!;
    const a = named(changes, 'A').guid;
    const b = named(changes, 'B').guid;
    expect(canvas.measurements).toMatchObject([
      { fromNode: a, toNode: b, fromNodeSide: 'RIGHT', toSameSide: false, innerOffsetRelative: expect.closeTo(0.6, 5) },
      { fromNode: a, toNode: b, fromNodeSide: 'LEFT', toSameSide: true, freeText: 'Gutter' },
    ]);
    const read = await readFig(out.bytes, 'Measured', env);
    const page = getPages(read.doc)[0] as PageNode;
    const ra = byName(read.doc, 'A').id;
    const rb = byName(read.doc, 'B').id;
    expect(page.measurements).toMatchObject([
      { start: { nodeId: ra, side: 'RIGHT' }, end: { nodeId: rb, side: 'LEFT' }, offset: 12 },
      { start: { nodeId: ra, side: 'LEFT' }, end: { nodeId: rb, side: 'LEFT' }, offset: 0, freeText: 'Gutter' },
    ]);
    expect(read.notConverted).toEqual([]);
  });

  it('reads Figma’s measurements, and lists one whose layer is missing', async () => {
    const bytes = figmaFile([
      { guid: g(0, 0), type: 'DOCUMENT', name: 'Document' },
      {
        guid: g(0, 1),
        type: 'CANVAS',
        name: 'Page',
        parentIndex: { guid: g(0, 0), position: 'a' },
        measurements: [
          { id: g(5, 1), fromNode: g(1, 1), toNode: g(1, 2), fromNodeSide: 'BOTTOM', toSameSide: true, outerOffsetFixed: -8 },
          { id: g(5, 3), fromNode: g(1, 1), toNode: g(1, 2), fromNodeSide: 'BOTTOM', toSameSide: false, innerOffsetRelative: 0.5 },
          { id: g(5, 2), fromNode: g(1, 1), toNode: g(9, 9), fromNodeSide: 'TOP', toSameSide: false },
        ],
      },
      box('One', 1, 0),
      box('Two', 2, 80),
    ]);
    const read = await readFig(bytes, 'Figma', env);
    const page = getPages(read.doc)[0] as PageNode;
    expect(page.measurements).toHaveLength(2);
    const [one, two] = [byName(read.doc, 'One').id, byName(read.doc, 'Two').id];
    // The first line is 8 before the left end of the edge; the second a quarter from its right end.
    const lines = measurementsOn(read.doc, page.id);
    expect(page.measurements).toMatchObject([
      { start: { nodeId: one, side: 'BOTTOM' }, end: { nodeId: two, side: 'BOTTOM' } },
      { start: { nodeId: one, side: 'BOTTOM' }, end: { nodeId: two, side: 'TOP' } },
    ]);
    const edge = byName(read.doc, 'One');
    expect(lines.map((line) => line.from.x)).toEqual([edge.x - 8, edge.x + edge.width * 0.75]);
    expect(read.notConverted.join('\n')).toContain('Measurements to layers that are not in the file');
  });
});

describe('grid track limits in .fig files', () => {
  it('writes a limit Figma has as its minimum or maximum, keeps the others for Evora, and reads both back', async () => {
    const doc = createDocument('Grid');
    const columns = [{ type: 'FLEX', value: 1, min: 80 }, { type: 'HUG', value: 0, max: 200 }, { type: 'HUG', value: 0, min: 40 }, { type: 'FIXED', value: 50 }] as const;
    const rows = [{ type: 'FLEX', value: 1, max: 90 }, { type: 'HUG', value: 0, min: 10, max: 60 }] as const;
    const out = await writeFig(addLayer(doc, 'FRAME', pageOf(doc), { name: 'Grid', width: 400, height: 200, layoutMode: 'GRID', layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FIXED', gridColumnSizes: [...columns], gridRowSizes: [...rows] } as LayerPatch).doc, {}, env);
    expect(out.notWritten).toEqual(['The largest size of a grid column or row that is flexible or has a smallest size too (Figma has one limit; kept for Evora): 1']);
    const grid = named(await written(out.bytes), 'Grid');
    expect(((grid.gridColumnsSizing as KiwiObject).entries as KiwiObject[]).map((entry) => entry.trackSize)).toEqual([
      { minSizing: { type: 'FIXED', value: 80 }, maxSizing: { type: 'FLEX', value: 1 } },
      { minSizing: { type: 'HUG', value: 0 }, maxSizing: { type: 'FIXED', value: 200 } },
      { minSizing: { type: 'FIXED', value: 40 }, maxSizing: { type: 'HUG', value: 0 } },
      { minSizing: { type: 'FIXED', value: 50 }, maxSizing: { type: 'FIXED', value: 50 } },
    ]);
    expect(byName((await readFig(out.bytes, 'Grid', env)).doc, 'Grid')).toMatchObject({ gridColumnSizes: columns, gridRowSizes: rows });
  });
});

describe('extended collections in .fig files', () => {
  function themed(): Document {
    const doc = createDocument('Brands');
    const modes = [{ id: 'm-light', name: 'Light' }, { id: 'm-dark', name: 'Dark' }];
    return {
      ...doc,
      variableCollections: {
        theme: { id: 'theme', name: 'Theme', modes, remote: null },
        brandB: { id: 'brandB', name: 'Brand B', modes: [{ id: 'b-light', name: 'Light' }, { id: 'b-dark', name: 'Dark' }], remote: null, extends: { collectionId: 'theme', modes: { 'b-light': 'm-light', 'b-dark': 'm-dark' } }, overrides: { brand: { 'b-dark': { r: 0, g: 1, b: 0 } }, gap: { 'b-light': 6, 'b-dark': 10 } } },
      },
      variables: {
        brand: { id: 'brand', name: 'Brand', description: '', collectionId: 'theme', type: 'COLOR', scopes: [], valuesByMode: { 'm-light': { r: 1, g: 0, b: 0 }, 'm-dark': { r: 0, g: 0, b: 1 } }, remote: null },
        gap: { id: 'gap', name: 'Gap', description: '', collectionId: 'theme', type: 'FLOAT', scopes: [], valuesByMode: { 'm-light': 4, 'm-dark': 8 }, remote: null },
      },
    };
  }

  it('writes the parent modes and the overridden values with Figma’s fields, and reads them back the same', async () => {
    const out = await writeFig(themed(), {}, env);
    expect(out.notWritten).toEqual([]);
    const changes = await written(out.bytes);
    const theme = named(changes, 'Theme');
    const brandB = named(changes, 'Brand B');
    const themeModes = theme.variableSetModes as KiwiObject[];
    expect(brandB.variableSetModes).toMatchObject([
      { name: 'Light', parentVariableSetId: { guid: theme.guid }, parentModeId: themeModes[0]!.id },
      { name: 'Dark', parentVariableSetId: { guid: theme.guid }, parentModeId: themeModes[1]!.id },
    ]);
    const overrides = changes.filter((change) => change.type === 'VARIABLE_OVERRIDE');
    expect(overrides).toHaveLength(2);
    expect(overrides[0]).toMatchObject({ name: 'Brand', variableSetID: { guid: brandB.guid }, overriddenVariableId: { guid: named(changes, 'Brand').guid } });

    const read = await readFig(out.bytes, 'Brands', env);
    expect(read.notConverted).toEqual([]);
    const collections = Object.values(read.doc.variableCollections);
    const parent = collections.find((c) => c.name === 'Theme')!;
    const extension = collections.find((c) => c.name === 'Brand B')!;
    const variable = (name: string) => Object.values(read.doc.variables).find((v) => v.name === name)!;
    expect(extension.extends).toEqual({ collectionId: parent.id, modes: { [extension.modes[0]!.id]: parent.modes[0]!.id, [extension.modes[1]!.id]: parent.modes[1]!.id } });
    expect(extension.overrides).toEqual({
      [variable('Brand').id]: { [extension.modes[1]!.id]: { r: 0, g: 1, b: 0 } },
      [variable('Gap').id]: { [extension.modes[0]!.id]: 6, [extension.modes[1]!.id]: 10 },
    });
  });
});

describe('slot limits in .fig files', () => {
  it('writes them in Figma’s own field of the property', async () => {
    let doc = createDocument('Slots');
    const pageId = pageOf(doc);
    const frame = addLayer(doc, 'FRAME', pageId, { name: 'Card', width: 100, height: 100 });
    const component = createComponent(frame.doc, [frame.id])!;
    const prop = addComponentProp(component.doc, component.id, 'SLOT', 'Content')!;
    doc = setSlotSettings(prop.doc, component.id, prop.id, { minChildren: 1, maxChildren: 3, allowPreferredValuesOnly: true });
    const out = await writeFig(doc, {}, env);
    const card = named(await written(out.bytes), 'Card');
    expect(card.componentPropDefs).toMatchObject([{ name: 'Content', type: 'SLOT', slotPropConfig: { minChildren: 1, maxChildren: 3, allowPreferredValuesOnly: true } }]);
    expect((byName((await readFig(out.bytes, 'Slots', env)).doc, 'Card') as FrameNode).componentProps).toMatchObject([{ name: 'Content', minChildren: 1, maxChildren: 3, allowPreferredValuesOnly: true }]);
  });

  it('reads them from a file of Evora 1.3, which kept them as plugin data, onto the SLOT property of that name', async () => {
    const limits = [{ name: 'Content', minChildren: 5, maxChildren: 2, allowPreferredValuesOnly: true }, { name: 'Gone', maxChildren: 1 }];
    const bytes = figmaFile([
      { guid: g(0, 0), type: 'DOCUMENT', name: 'Document' },
      { guid: g(0, 1), type: 'CANVAS', name: 'Page', parentIndex: { guid: g(0, 0), position: 'a' } },
      {
        guid: g(1, 1),
        type: 'SYMBOL',
        name: 'Card',
        parentIndex: { guid: g(0, 1), position: 'a' },
        size: { x: 100, y: 100 },
        transform: at(0, 0),
        visible: true,
        opacity: 1,
        componentPropDefs: [{ id: g(7, 1), name: 'Content', type: 'SLOT' }, { id: g(7, 2), name: 'Label', type: 'TEXT' }],
        pluginData: [{ pluginID: 'evora', key: 'slotLimits', value: JSON.stringify(limits) }],
      },
    ]);
    const read = await readFig(bytes, 'Figma', env);
    const card = byName(read.doc, 'Card') as FrameNode;
    expect(card.componentProps.find((p) => p.name === 'Content')).toMatchObject({ type: 'SLOT', minChildren: 2, maxChildren: 2, allowPreferredValuesOnly: true });
    expect(card.componentProps.find((p) => p.name === 'Label')?.maxChildren).toBeUndefined();
  });
});

describe('skewed shapes in .fig files', () => {
  it('are read as vectors of what they look like, in the same place', async () => {
    const top = { ...box('Top', 2, 0), size: { x: 20, y: 20 }, transform: { m00: 0.8944, m01: -0.8944, m02: 16, m10: 0.4472, m11: 0.4472, m12: 5 } };
    const turned = { ...box('Turned', 3, 0), transform: { m00: 0, m01: -1, m02: 90, m10: 1, m11: 0, m12: 0 } };
    const read = await readFig(figmaFile([{ guid: g(0, 0), type: 'DOCUMENT', name: 'Document' }, { guid: g(0, 1), type: 'CANVAS', name: 'Page 1', parentIndex: { guid: g(0, 0), position: 'a' } }, top, turned]), 'Skewed', env);
    const shape = byName(read.doc, 'Top') as VectorNode;
    // A flat diamond: 35.8 wide, 17.9 tall.
    expect(shape).toMatchObject({ type: 'VECTOR', rotation: 0, y: 5 });
    expect(shape.x).toBeCloseTo(16 - 17.888, 2);
    expect(shape.width).toBeCloseTo(35.776, 2);
    expect(shape.height).toBeCloseTo(17.888, 2);
    expect(shape.network.vertices.map((v) => [Math.round(v.x), Math.round(v.y)])).toEqual([[18, 0], [36, 9], [18, 18], [0, 9]]);
    expect(byName(read.doc, 'Turned')).toMatchObject({ type: 'RECTANGLE', rotation: 90 });
  });
});

describe('what a .fig file leaves out', () => {
  const fileOf = (...layers: KiwiObject[]) => figmaFile([{ guid: g(0, 0), type: 'DOCUMENT', name: 'Document' }, { guid: g(0, 1), type: 'CANVAS', name: 'Page 1', parentIndex: { guid: g(0, 0), position: 'a' } }, ...layers]);

  it('reads a right or bottom padding that is not there as none', async () => {
    const stack = { type: 'FRAME', stackMode: 'HORIZONTAL', stackPrimarySizing: 'FIXED', stackCounterSizing: 'FIXED', stackHorizontalPadding: 12, stackVerticalPadding: 8 };
    const read = await readFig(fileOf({ ...box('One side', 2, 0), ...stack }, { ...box('Both sides', 3, 0), ...stack, stackPaddingRight: 12, stackPaddingBottom: 8 }), 'Paddings', env);
    expect(byName(read.doc, 'One side')).toMatchObject({ paddingLeft: 12, paddingTop: 8, paddingRight: 0, paddingBottom: 0 });
    expect(byName(read.doc, 'Both sides')).toMatchObject({ paddingLeft: 12, paddingTop: 8, paddingRight: 12, paddingBottom: 8 });
  });

  it('gives a text the line height of its style, not a percentage it had before', async () => {
    const text = (name: string, id: number, more: KiwiObject): KiwiObject => ({ ...box(name, id, 0), type: 'TEXT', textData: { characters: 'Title' }, fontName: { family: 'Inter', style: 'Regular', postscript: '' }, fontSize: 20, ...more });
    const style = text('Heading', 9, { styleType: 'TEXT', lineHeight: { value: 1.2, units: 'RAW' } });
    const read = await readFig(
      fileOf(style, text('Old', 2, { styleIdForText: { guid: g(1, 9) }, lineHeight: { value: 160, units: 'PERCENT' } }), text('Same', 3, { styleIdForText: { guid: g(1, 9) }, lineHeight: { value: 1.2, units: 'RAW' } })),
      'Line heights',
      env,
    );
    const old = byName(read.doc, 'Old') as TextNode;
    expect(resolveLineHeight(old)).toBeCloseTo(24, 4);
    expect(old.styleRefs.text).toBeDefined();
    expect((byName(read.doc, 'Same') as TextNode).lineHeightPercent).toBe(120);
  });

  it('has a group follow the constraints of what is in it, which is where Figma keeps them', async () => {
    const inside = (name: string, id: number, group: number, vertical: string): KiwiObject => ({ ...box(name, id, 0), parentIndex: { guid: g(1, group), position: String(id) }, horizontalConstraint: 'SCALE', verticalConstraint: vertical });
    const group = (name: string, id: number): KiwiObject => ({ ...box(name, id, 0), type: 'BOOLEAN_OPERATION', booleanOperation: 'INTERSECT', parentIndex: { guid: g(1, 2), position: String(id) }, horizontalConstraint: 'SCALE', verticalConstraint: 'SCALE' });
    const read = await readFig(
      fileOf({ ...box('Frame', 2, 0), type: 'FRAME', size: { x: 40, y: 200 } }, group('Agree', 3), inside('A', 4, 3, 'MAX'), inside('B', 5, 3, 'MAX'), group('Differ', 6), inside('C', 7, 6, 'MAX'), inside('D', 8, 6, 'MIN')),
      'Groups',
      env,
    );
    expect(byName(read.doc, 'Agree').constraints).toEqual({ horizontal: 'SCALE', vertical: 'MAX' });
    expect(byName(read.doc, 'Differ').constraints).toEqual({ horizontal: 'SCALE', vertical: 'SCALE' });
    const changes = await written((await writeFig(read.doc, {}, env)).bytes);
    expect(named(changes, 'A')).toMatchObject({ horizontalConstraint: 'SCALE', verticalConstraint: 'MAX' });
    expect(named(changes, 'D')).toMatchObject({ verticalConstraint: 'SCALE' });
  });

  it('keeps the size of a hugging instance swapped for a component without Auto Layout', async () => {
    const hugs = { stackMode: 'VERTICAL', stackPrimarySizing: 'RESIZE_TO_FIT', stackCounterSizing: 'RESIZE_TO_FIT' };
    const icon = (name: string, id: number, x: number, size: number, more: KiwiObject = {}): KiwiObject[] => [
      { ...box(name, id, x), type: 'SYMBOL', size: { x: size, y: size }, ...more },
      { ...box(`${name} shape`, id + 1, 0), parentIndex: { guid: g(1, id), position: 'a' }, size: { x: size, y: size }, horizontalConstraint: 'SCALE', verticalConstraint: 'SCALE' },
    ];
    const read = await readFig(
      fileOf(
        ...icon('Small', 10, 0, 14, hugs),
        ...icon('Large', 12, 100, 36),
        { ...box('Button', 14, 200), type: 'SYMBOL' },
        { ...box('Icon', 15, 5), type: 'INSTANCE', parentIndex: { guid: g(1, 14), position: 'a' }, size: { x: 14, y: 14 }, ...hugs, symbolData: { symbolID: g(1, 10) } },
        { ...box('Use', 16, 300), type: 'INSTANCE', symbolData: { symbolID: g(1, 14), symbolOverrides: [{ guidPath: { guids: [g(1, 15)] }, overriddenSymbolID: g(1, 12) }] } },
      ),
      'Swapped',
      env,
    );
    const use = byName(read.doc, 'Use');
    const inside = Object.values(read.doc.nodes).filter((node): node is LayerNode => node.type !== 'PAGE' && node.parentId === use.id);
    expect(inside.map((node) => [node.width, node.height])).toEqual([[14, 14]]);
    const shape = Object.values(read.doc.nodes).filter((node): node is LayerNode => node.type !== 'PAGE' && node.parentId === inside[0]?.id);
    expect(shape.map((node) => [node.name, node.width, node.height])).toEqual([['Large shape', 14, 14]]);
  });

  it('scales what is in an instance only where the file says the scale tool was used', async () => {
    const stack = { stackMode: 'HORIZONTAL', stackPrimarySizing: 'RESIZE_TO_FIT', stackCounterSizing: 'RESIZE_TO_FIT' };
    const pad = (by: number): KiwiObject => ({ stackHorizontalPadding: by, stackVerticalPadding: by, stackPaddingRight: by, stackPaddingBottom: by });
    const use = (name: string, id: number, size: number, factor: number, more: KiwiObject): KiwiObject => ({ ...box(name, id, id * 100), type: 'INSTANCE', size: { x: size, y: size }, ...stack, symbolData: { symbolID: g(1, 2), uniformScaleFactor: factor, ...more } });
    const read = await readFig(
      fileOf(
        { ...box('Button', 2, 0), type: 'SYMBOL', size: { x: 24, y: 24 }, ...stack, ...pad(5) },
        { ...box('Icon', 3, 5), parentIndex: { guid: g(1, 2), position: 'a' }, size: { x: 14, y: 14 }, transform: at(5, 5) },
        // Smaller only because it has less padding: exactly in proportion to its component, but nothing in it is scaled.
        use('Tight', 4, 18, 1, { symbolOverrides: [{ guidPath: { guids: [g(1, 2)] }, ...pad(2) }] }),
        { ...box('Sign', 6, 600), type: 'SYMBOL', size: { x: 24, y: 24 } },
        { ...box('Icon', 7, 5), parentIndex: { guid: g(1, 6), position: 'a' }, size: { x: 14, y: 14 }, transform: at(5, 5) },
        { ...box('Double', 5, 500), type: 'INSTANCE', size: { x: 48, y: 48 }, symbolData: { symbolID: g(1, 6), uniformScaleFactor: 2 } },
      ),
      'Factors',
      env,
    );
    const icon = (name: string): LayerNode => Object.values(read.doc.nodes).find((node): node is LayerNode => node.type !== 'PAGE' && node.parentId === byName(read.doc, name).id) as LayerNode;
    expect(icon('Tight')).toMatchObject({ width: 14, height: 14 });
    expect(icon('Double')).toMatchObject({ width: 28, height: 28 });
  });

  it('reads a frame that fits what is in it as a group, whatever the file says of its fills and clipping', async () => {
    const group = { type: 'FRAME', resizeToFit: true, frameMaskDisabled: false, fillPaints: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: 'NORMAL' }] };
    const inside = (name: string, id: number, x: number, horizontal: string): KiwiObject => ({ ...box(name, id, x), parentIndex: { guid: g(1, 2), position: String(id) }, size: { x: 10, y: 10 }, horizontalConstraint: horizontal });
    const read = await readFig(fileOf({ ...box('Pair', 2, 0), ...group, size: { x: 60, y: 10 } }, inside('Left', 3, 0, 'MIN'), inside('Right', 4, 50, 'MAX')), 'Group', env);
    expect(byName(read.doc, 'Pair')).toMatchObject({ type: 'GROUP', width: 60, constraints: { horizontal: 'MIN' } });
    // Its layers follow edges of their own in Figma, and still do once saved here.
    const again = await readFig((await writeFig(read.doc, {}, env)).bytes, 'Group', env);
    expect(['Left', 'Right'].map((name) => byName(again.doc, name).constraints.horizontal)).toEqual(['MIN', 'MAX']);
  });

  it('keeps what is in a mirrored frame to the edge it was kept to in Figma', async () => {
    const inside = (name: string, id: number, parent: number, vertical: string): KiwiObject => ({ ...box(name, id, 0), parentIndex: { guid: g(1, parent), position: String(id) }, verticalConstraint: vertical });
    const read = await readFig(
      fileOf({ ...box('Mirrored', 2, 0), type: 'FRAME', size: { x: 40, y: 100 }, transform: { m00: -1, m01: 0, m02: 40, m10: 0, m11: 1, m12: 0 } }, inside('Low', 3, 2, 'MAX'), inside('High', 4, 2, 'MIN'), inside('Both', 5, 2, 'STRETCH')),
      'Mirrored',
      env,
    );
    // The frame is turned half round here and what it holds is mirrored in it, so its bottom is its top.
    expect(byName(read.doc, 'Mirrored').rotation).toBeCloseTo(180);
    expect(['Low', 'High', 'Both'].map((name) => byName(read.doc, name).constraints.vertical)).toEqual(['MIN', 'MAX', 'STRETCH']);
  });

  it('sizes an instance swapped again by the component it now shows, not by what an earlier swap set', async () => {
    const inside = (id: number): KiwiObject => ({ parentIndex: { guid: g(1, id), position: 'a' } });
    const row = { stackMode: 'HORIZONTAL', stackPrimarySizing: 'FIXED' };
    const read = await readFig(
      fileOf(
        { ...box('First', 10, 0), type: 'SYMBOL', ...row, stackCounterSizing: 'RESIZE_TO_FIT', size: { x: 30, y: 30 } },
        { ...box('Label', 11, 100), type: 'SYMBOL', ...row, stackCounterSizing: 'RESIZE_TO_FIT', size: { x: 30, y: 30 } },
        { ...box('Chart', 12, 200), type: 'SYMBOL', ...row, stackCounterSizing: 'RESIZE_TO_FIT', size: { x: 30, y: 90 } },
        { ...box('Bars', 13, 0), ...inside(12), size: { x: 30, y: 90 } },
        { ...box('Block', 14, 300), type: 'SYMBOL', size: { x: 30, y: 30 } },
        { ...box('Place', 15, 0), type: 'INSTANCE', ...inside(14), ...row, size: { x: 30, y: 30 }, symbolData: { symbolID: g(1, 10) } },
        { ...box('Card', 16, 400), type: 'SYMBOL', size: { x: 30, y: 30 } },
        { ...box('Body', 17, 0), type: 'INSTANCE', ...inside(16), size: { x: 30, y: 30 }, symbolData: { symbolID: g(1, 14), symbolOverrides: [{ guidPath: { guids: [g(1, 15)] }, overriddenSymbolID: g(1, 11), stackCounterSizing: 'FIXED' }] } },
        { ...box('Use', 18, 500), type: 'INSTANCE', size: { x: 30, y: 30 }, symbolData: { symbolID: g(1, 16), symbolOverrides: [{ guidPath: { guids: [g(1, 17), g(1, 15)] }, overriddenSymbolID: g(1, 12) }] } },
      ),
      'Swapped twice',
      env,
    );
    const only = (id: string): LayerNode => Object.values(read.doc.nodes).find((node): node is LayerNode => node.type !== 'PAGE' && node.parentId === id) as LayerNode;
    expect(only(only(byName(read.doc, 'Use').id).id)).toMatchObject({ layoutSizingVertical: 'HUG', height: 90 });
  });

  it('gives a turned layer that fills its frame the size Figma worked out for it in each instance', async () => {
    const turned = { m00: 0, m01: 1, m02: 0, m10: -1, m11: 0, m12: 80 };
    const stack = { type: 'SYMBOL', stackMode: 'VERTICAL', stackPrimarySizing: 'RESIZE_TO_FIT', stackCounterSizing: 'FIXED' };
    const read = await readFig(
      fileOf(
        { ...box('Keeper', 2, 0), ...stack, size: { x: 100, y: 80 } },
        { ...box('Side', 3, 0), parentIndex: { guid: g(1, 2), position: 'a' }, size: { x: 80, y: 100 }, transform: turned, stackChildAlignSelf: 'STRETCH' },
        { ...box('Small', 4, 300), ...stack, type: 'INSTANCE', size: { x: 50, y: 40 }, symbolData: { symbolID: g(1, 2) }, derivedSymbolData: [{ guidPath: { guids: [g(1, 3)] }, size: { x: 40, y: 50 } }] },
      ),
      'Turned',
      env,
    );
    const small = byName(read.doc, 'Small');
    expect([small.width, small.height]).toEqual([50, 40]);
    expect(Object.values(read.doc.nodes).find((node) => node.type !== 'PAGE' && node.parentId === small.id)).toMatchObject({ width: 40, height: 50 });
  });
});
