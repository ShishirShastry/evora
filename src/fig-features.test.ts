import { describe, expect, it } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  compileSchema,
  createDocument,
  decodeBinarySchema,
  encodeBinarySchema,
  FIG_SCHEMA,
  getPages,
  parseSchemaText,
  readFig,
  readZip,
  restoreLayout,
  sha256Hex,
  writeFig,
  type Document,
  type FigEnvironment,
  type FrameNode,
  type KiwiObject,
  type LayerNode,
  type LayerPatch,
  type NodeId,
  type PageNode,
  type Style,
  type TextNode,
  type VectorNode,
} from './core';

/**
 * The 1.0/1.1 features in `.fig` files, by the field names of Figma's own
 * schema (see `src/core/fig/figSchema.ts`): each written by Evora and read
 * back the same, the fields checked in the written data, and each read from
 * a file built with Figma's fields (no Evora data in it).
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

/** The node changes of a written file, decoded with the schema it carries. */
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

/** A bare canvas.fig built with Figma's field names and numbers, as Figma's own files are. */
function figmaFile(nodeChanges: KiwiObject[]): Uint8Array {
  const schema = parseSchemaText(FIG_SCHEMA);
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
const base = (): KiwiObject[] => [
  { guid: g(0, 0), type: 'DOCUMENT', name: 'Document' },
  { guid: g(0, 1), type: 'CANVAS', name: 'Page', parentIndex: { guid: g(0, 0), position: 'a' } },
];

describe('grid Auto Layout in .fig files', () => {
  function gridDoc(): Document {
    let doc = createDocument('Grid');
    const frame = addLayer(doc, 'FRAME', pageOf(doc), {
      name: 'Grid',
      width: 400,
      height: 300,
      layoutMode: 'GRID',
      gridColumnSizes: [{ type: 'FIXED', value: 120 }, { type: 'FLEX', value: 2 }, { type: 'HUG', value: 0 }],
      gridRowSizes: [{ type: 'HUG', value: 0 }, { type: 'FIXED', value: 60 }],
      itemSpacing: 8,
      counterAxisSpacing: 12,
      paddingLeft: 10,
      paddingTop: 4,
      layoutSizingVertical: 'HUG',
    } as LayerPatch);
    doc = frame.doc;
    doc = addLayer(doc, 'RECTANGLE', frame.id, { name: 'Placed', width: 20, height: 20, gridColumnAnchorIndex: 1, gridRowAnchorIndex: 0, gridColumnSpan: 2, gridChildHorizontalAlign: 'CENTER', gridChildVerticalAlign: 'MAX' } as LayerPatch).doc;
    doc = addLayer(doc, 'RECTANGLE', frame.id, { name: 'In order', width: 20, height: 20, layoutSizingHorizontal: 'FILL' } as LayerPatch).doc;
    // In the third row, which the grid adds: two rows are stored.
    doc = addLayer(doc, 'RECTANGLE', frame.id, { name: 'Below', width: 20, height: 20, gridColumnAnchorIndex: 0, gridRowAnchorIndex: 2 } as LayerPatch).doc;
    return restoreLayout(createDocument('Empty'), doc, approximateMeasurer);
  }

  it('writes tracks, gaps, anchors, spans and alignment with Figma’s fields, and reads them back the same', async () => {
    const doc = gridDoc();
    const out = await writeFig(doc, {}, env);
    expect(out.notWritten).toEqual([]);
    const changes = await written(out.bytes);
    const frame = named(changes, 'Grid');
    expect(frame).toMatchObject({ stackMode: 'GRID', gridColumnGap: 8, gridRowGap: 12, stackHorizontalPadding: 10, stackVerticalPadding: 4, stackCounterSizing: 'RESIZE_TO_FIT_WITH_IMPLICIT_SIZE' });
    const columns = (frame.gridColumns as KiwiObject).entries as KiwiObject[];
    expect(columns).toHaveLength(3);
    expect(((frame.gridRows as KiwiObject).entries as KiwiObject[]).length).toBe(3);
    expect(((frame.gridColumnsSizing as KiwiObject).entries as KiwiObject[]).map((entry) => (entry.trackSize as KiwiObject).maxSizing)).toEqual([{ type: 'FIXED', value: 120 }, { type: 'FLEX', value: 2 }, { type: 'HUG', value: 0 }]);
    const placed = named(changes, 'Placed');
    expect(placed.gridColumnAnchor).toEqual(columns[1]!.id);
    expect(placed).toMatchObject({ gridColumnSpan: 2, gridRowSpan: 1, gridChildHorizontalAlign: 'CENTER', gridChildVerticalAlign: 'MAX' });
    // Placed in order: written in its cell (every child of a Figma grid has one) and marked for Evora.
    expect(named(changes, 'In order').gridColumnAnchor).toBeDefined();
    expect(named(changes, 'In order').pluginData).toEqual([{ pluginID: 'evora', key: 'gridAutoPlaced', value: '["column","row"]' }]);

    const read = await readFig(out.bytes, 'Grid', env);
    expect(read.notConverted).toEqual([]);
    const original = byName(doc, 'Grid') as FrameNode;
    const back = byName(read.doc, 'Grid') as FrameNode;
    for (const key of ['layoutMode', 'gridColumnSizes', 'gridRowSizes', 'itemSpacing', 'counterAxisSpacing', 'paddingLeft', 'paddingTop', 'layoutSizingVertical', 'width', 'height'] as const) expect(back[key]).toEqual(original[key]);
    for (const name of ['Placed', 'In order', 'Below']) {
      const a = byName(doc, name);
      const b = byName(read.doc, name);
      for (const key of ['gridColumnAnchorIndex', 'gridRowAnchorIndex', 'gridColumnSpan', 'gridRowSpan', 'gridChildHorizontalAlign', 'gridChildVerticalAlign', 'layoutSizingHorizontal', 'x', 'y', 'width', 'height'] as const) expect([name, key, b[key]]).toEqual([name, key, a[key]]);
    }
  });

  it('reads a grid from Figma’s fields, tracks in the order of their positions', async () => {
    const read = await readFig(
      figmaFile([
        ...base(),
        {
          guid: g(1, 1),
          type: 'FRAME',
          name: 'Grid',
          parentIndex: { guid: g(0, 1), position: 'a' },
          size: { x: 300, y: 200 },
          transform: at(0, 0),
          stackMode: 'GRID',
          gridColumns: { entries: [{ id: g(5, 2), position: 'b' }, { id: g(5, 1), position: 'a' }] },
          gridColumnsSizing: { entries: [{ id: g(5, 1), trackSize: { minSizing: { type: 'FIXED', value: 100 } } }, { id: g(5, 2), trackSize: { minSizing: { type: 'HUG', value: 0 }, maxSizing: { type: 'FLEX', value: 1 } } }] },
          gridRows: { entries: [{ id: g(6, 1), position: 'a' }] },
          gridColumnGap: 4,
          gridRowGap: 6,
        },
        { guid: g(1, 2), type: 'ROUNDED_RECTANGLE', name: 'Cell', parentIndex: { guid: g(1, 1), position: 'a' }, size: { x: 10, y: 10 }, transform: at(0, 0), gridColumnAnchor: g(5, 2), gridRowAnchor: g(6, 1), gridRowSpan: 2, gridChildVerticalAlign: 'CENTER' },
      ]),
      'Figma grid',
      env,
    );
    expect(read.notConverted).toEqual([]);
    expect(byName(read.doc, 'Grid')).toMatchObject({ layoutMode: 'GRID', gridColumnSizes: [{ type: 'FIXED', value: 100 }, { type: 'FLEX', value: 1 }], gridRowSizes: [{ type: 'HUG', value: 0 }], itemSpacing: 4, counterAxisSpacing: 6 });
    expect(byName(read.doc, 'Cell')).toMatchObject({ gridColumnAnchorIndex: 1, gridRowAnchorIndex: 0, gridRowSpan: 2, gridChildVerticalAlign: 'CENTER' });
  });
});

describe('prototype devices in .fig files', () => {
  it('writes an iPhone 16 as Figma’s preset (screen upright, turned), with the background, and Evora’s settings come back exactly', async () => {
    const doc = createDocument('Device');
    const page = getPages(doc)[0] as PageNode;
    const settings = { device: 'IPHONE_16_PRO', orientation: 'LANDSCAPE' as const, model: 'natural', background: { r: 0.25, g: 0.5, b: 0.75 }, scaling: 'FILL' as const };
    const withSettings = { ...doc, nodes: { ...doc.nodes, [page.id]: { ...page, prototypeSettings: settings } } };
    const out = await writeFig(withSettings, {}, env);
    const canvas = named(await written(out.bytes), page.name);
    // Figma's identifiers, as seen in its files: maker, model and colour (as Apple names it, run together).
    expect(canvas.prototypeDevice).toEqual({ type: 'PRESET', size: { x: 402, y: 874 }, presetIdentifier: 'APPLE_IPHONE_16_PRO_NATURALTITANIUM', rotation: 'CCW_90' });
    expect(canvas.prototypeBackgroundColor).toEqual({ r: 0.25, g: 0.5, b: 0.75, a: 1 });
    const read = await readFig(out.bytes, 'Device', env);
    expect(getPages(read.doc)[0]?.prototypeSettings).toEqual(settings);
    // A device Figma's presets are not known for is written at its screen size.
    const pixel = { ...doc, nodes: { ...doc.nodes, [page.id]: { ...page, prototypeSettings: { ...settings, device: 'PIXEL_9', model: '' } } } };
    expect(named(await written((await writeFig(pixel, {}, env)).bytes), page.name).prototypeDevice).toEqual({ type: 'CUSTOM', size: { x: 412, y: 923 }, presetIdentifier: '', rotation: 'CCW_90' });
  });

  it('reads Figma’s preset, custom and presentation devices', async () => {
    const read = await readFig(
      figmaFile([
        { guid: g(0, 0), type: 'DOCUMENT', name: 'Document' },
        { guid: g(0, 1), type: 'CANVAS', name: 'Preset', parentIndex: { guid: g(0, 0), position: 'a' }, prototypeDevice: { type: 'PRESET', size: { x: 393, y: 852 }, presetIdentifier: 'APPLE_IPHONE_16_PINK', rotation: 'NONE' }, prototypeBackgroundColor: { r: 1, g: 1, b: 1, a: 1 } },
        { guid: g(0, 2), type: 'CANVAS', name: 'Custom', parentIndex: { guid: g(0, 0), position: 'b' }, prototypeDevice: { type: 'CUSTOM', size: { x: 500, y: 700 }, presetIdentifier: '', rotation: 'CCW_90' } },
        { guid: g(0, 3), type: 'CANVAS', name: 'Slides', parentIndex: { guid: g(0, 0), position: 'c' }, prototypeDevice: { type: 'PRESENTATION', size: { x: 0, y: 0 }, presetIdentifier: '', rotation: 'NONE' } },
        // The two below as in files made by Figma: a model by its identifier, and one Evora has no preset for (by its size).
        { guid: g(0, 4), type: 'CANVAS', name: 'Plus', parentIndex: { guid: g(0, 0), position: 'd' }, prototypeDevice: { type: 'PRESET', size: { x: 430, y: 932 }, presetIdentifier: 'APPLE_IPHONE_16_PLUS_ULTRAMARINE', rotation: 'NONE' } },
        { guid: g(0, 5), type: 'CANVAS', name: 'Older', parentIndex: { guid: g(0, 0), position: 'e' }, prototypeDevice: { type: 'PRESET', size: { x: 393, y: 852 }, presetIdentifier: 'APPLE_IPHONE_15_PRO_NATURALTITANIUM', rotation: 'NONE' } },
      ]),
      'Devices',
      env,
    );
    const [preset, custom, slides, plus, older] = getPages(read.doc) as PageNode[];
    expect(plus?.prototypeSettings).toMatchObject({ device: 'IPHONE_16_PLUS', model: 'ultramarine' });
    expect(older?.prototypeSettings).toMatchObject({ device: 'IPHONE_16', orientation: 'PORTRAIT' });
    expect(preset?.prototypeSettings).toEqual({ device: 'IPHONE_16', orientation: 'PORTRAIT', model: 'pink', background: { r: 1, g: 1, b: 1 }, scaling: 'FIT' });
    expect(custom?.prototypeSettings).toEqual({ device: 'CUSTOM', orientation: 'LANDSCAPE', model: '', background: null, scaling: 'FIT', width: 500, height: 700 });
    expect(slides?.prototypeSettings).toMatchObject({ device: 'NONE' });
    expect(read.notConverted).toEqual([]);
  });
});

describe('text in .fig files', () => {
  function textDoc(): { doc: Document; targetId: NodeId } {
    let doc = createDocument('Text');
    const target = addLayer(doc, 'FRAME', pageOf(doc), { name: 'Target', width: 50, height: 50 });
    doc = target.doc;
    const characters = 'Intro line\nFirst item\nNested item\nPlain';
    doc = addLayer(doc, 'TEXT', pageOf(doc), {
      name: 'Copy',
      characters,
      width: 300,
      fontFamily: 'Inter',
      fontSize: 20,
      fontFeatures: { liga: 0, ss01: 1, tnum: 1, smcp: 1 },
      fontVariations: { wght: 650, wdth: 90 },
      lineHeightPercent: 140,
      letterSpacingPercent: -2,
      paragraphIndent: 6,
      listSpacing: 4,
      styleRanges: [
        { start: 0, end: 5, hyperlink: 'https://example.com/a', fontFeatures: { dlig: 1 }, fontVariations: { wght: 800 } },
        { start: 6, end: 10, hyperlink: `#${target.id}`, letterSpacingPercent: 5, lineHeight: 30, fontWeight: 700, color: { r: 1, g: 0, b: 0 } },
        { start: 11, end: 22, listType: 'BULLETED' },
        { start: 22, end: 34, listType: 'NUMBERED', indentLevel: 1 },
      ],
    } as unknown as LayerPatch).doc;
    return { doc, targetId: target.id };
  }

  it('writes features, axes, % units, links and per-paragraph lists with Figma’s fields, and reads them back the same', async () => {
    const { doc } = textDoc();
    const out = await writeFig(doc, {}, env);
    expect(out.notWritten).toEqual([]);
    const changes = await written(out.bytes);
    const copy = named(changes, 'Copy');
    expect(copy).toMatchObject({
      toggledOnOTFeatures: ['SS01'],
      toggledOffOTFeatures: ['LIGA'],
      fontVariantNumericSpacing: 'TABULAR',
      fontVariantCaps: 'SMALL',
      lineHeight: { value: 140, units: 'PERCENT' },
      letterSpacing: { value: -2, units: 'PERCENT' },
      paragraphIndent: 6,
      listSpacing: 4,
    });
    expect(copy.fontVariations).toEqual([
      { axisTag: 0x77676874, axisName: 'Weight', value: 650 },
      { axisTag: 0x77647468, axisName: 'Width', value: 90 },
    ]);
    const data = copy.textData as KiwiObject;
    expect((data.lines as KiwiObject[]).map((line) => [line.lineType, line.indentationLevel])).toEqual([
      ['PLAIN', 0],
      ['UNORDERED_LIST', 1],
      ['ORDERED_LIST', 2],
      ['PLAIN', 0],
    ]);
    const table = data.styleOverrideTable as KiwiObject[];
    expect(table[0]).toMatchObject({ styleID: 1, hyperlink: { url: 'https://example.com/a' }, toggledOnOTFeatures: ['SS01', 'DLIG'] });
    expect(table[1]).toMatchObject({ styleID: 2, letterSpacing: { value: 5, units: 'PERCENT' }, lineHeight: { value: 30, units: 'PIXELS' }, fontName: { family: 'Inter', style: 'Bold' } });
    expect((table[1]!.hyperlink as KiwiObject).guid).toEqual(named(changes, 'Target').guid);
    // One style per code point; Figma leaves out the plain ones at the end.
    expect(data.characterStyleIDs).toEqual([1, 1, 1, 1, 1, 0, 2, 2, 2, 2]);

    const read = await readFig(out.bytes, 'Text', env);
    expect(read.notConverted).toEqual([]);
    const a = byName(doc, 'Copy') as TextNode;
    const b = byName(read.doc, 'Copy') as TextNode;
    for (const key of ['characters', 'fontFeatures', 'fontVariations', 'lineHeightPercent', 'letterSpacingPercent', 'paragraphIndent', 'listSpacing', 'listType'] as const) expect([key, b[key]]).toEqual([key, a[key]]);
    // The link to a layer names the same layer, by its new ID.
    const target = byName(read.doc, 'Target');
    // A part with a weight of its own comes back with Figma's whole font name (the family and slant it shares with the layer).
    expect(b.styleRanges).toEqual(a.styleRanges.map((range) => (range.hyperlink?.startsWith('#') ? { ...range, hyperlink: `#${target.id}`, fontFamily: 'Inter', italic: false } : range)));
  });

  it('reads Figma’s variant settings, feature lists, axes, a link on the whole text, multiples and nested list items', async () => {
    const read = await readFig(
      figmaFile([
        ...base(),
        {
          guid: g(1, 1),
          type: 'TEXT',
          name: 'Copy',
          parentIndex: { guid: g(0, 1), position: 'a' },
          size: { x: 200, y: 60 },
          transform: at(0, 0),
          fontSize: 10,
          fontName: { family: 'Inter', style: 'Regular', postscript: '' },
          lineHeight: { value: 1.5, units: 'RAW' },
          fontVariantNumericFigure: 'OLDSTYLE',
          fontVariantPosition: 'SUPER',
          fontVariantCommonLigatures: false,
          toggledOnOTFeatures: ['ZERO', 'CV11'],
          fontVariations: [{ axisTag: 0x6f70737a, axisName: 'Optical size', value: 14 }],
          hyperlink: { url: 'mailto:hi@example.com' },
          textData: { characters: 'A\nB\nC', lines: [{ lineType: 'ORDERED_LIST', indentationLevel: 1 }, { lineType: 'ORDERED_LIST', indentationLevel: 2 }, { lineType: 'PLAIN', indentationLevel: 0 }] },
        },
      ]),
      'Figma text',
      env,
    );
    expect(read.notConverted).toEqual([]);
    const copy = byName(read.doc, 'Copy') as TextNode;
    expect(copy).toMatchObject({ lineHeightPercent: 150, fontFeatures: { onum: 1, sups: 1, liga: 0, clig: 0, zero: 1, cv11: 1 }, fontVariations: { opsz: 14 }, listType: 'NONE' });
    expect(copy.styleRanges).toEqual([
      { start: 0, end: 2, hyperlink: 'mailto:hi@example.com', listType: 'NUMBERED' },
      { start: 2, end: 4, hyperlink: 'mailto:hi@example.com', listType: 'NUMBERED', indentLevel: 1 },
      { start: 4, end: 5, hyperlink: 'mailto:hi@example.com' },
    ]);
  });
});

describe('aspect lock, spacing, sections and width profiles in .fig files', () => {
  it('writes them with Figma’s fields (or the nearest it has), lists what Figma cannot show, and reads them back the same', async () => {
    let doc = createDocument('Misc');
    const pageId = pageOf(doc);
    doc = addLayer(doc, 'RECTANGLE', pageId, { name: 'Locked', width: 160, height: 90, constrainProportions: true } as LayerPatch).doc;
    doc = addLayer(doc, 'FRAME', pageId, { name: 'Around', width: 300, height: 50, layoutMode: 'HORIZONTAL', primaryAxisAlignItems: 'SPACE_AROUND', layoutWrap: 'WRAP', counterAxisAlignContent: 'SPACE_AROUND' } as LayerPatch).doc;
    doc = addLayer(doc, 'FRAME', pageId, { name: 'Evenly', width: 300, height: 50, layoutMode: 'VERTICAL', primaryAxisAlignItems: 'SPACE_EVENLY' } as LayerPatch).doc;
    doc = addLayer(doc, 'FRAME', pageId, { name: 'Between', width: 300, height: 50, layoutMode: 'VERTICAL', primaryAxisAlignItems: 'SPACE_BETWEEN' } as LayerPatch).doc;
    doc = addLayer(doc, 'FRAME', pageId, { name: 'Section', width: 400, height: 400, kind: 'SECTION', clipsContent: false } as LayerPatch).doc;
    const profile = [{ position: 0, width: 0.2 }, { position: 0.5, width: 2 }, { position: 1, width: 0.2 }];
    doc = addLayer(doc, 'VECTOR', pageId, { name: 'Taper', width: 100, height: 10, network: { vertices: [{ x: 0, y: 5 }, { x: 100, y: 5 }], segments: [{ start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }] }, strokeWidthProfile: profile } as LayerPatch).doc;
    const out = await writeFig(doc, {}, env);
    expect(out.notWritten.sort()).toEqual([
      'Auto Layout spaced around or evenly (Figma has neither: written as space between, kept for Evora): 2',
      'Lines of a wrapping layout spaced evenly or around (written as spaced between, kept for Evora): 1',
      'Variable-width strokes (Figma shows an even stroke; kept for Evora): 1',
    ]);
    const changes = await written(out.bytes);
    expect(named(changes, 'Locked')).toMatchObject({ proportionsConstrained: true, targetAspectRatio: { value: { x: 160, y: 90 } } });
    expect(named(changes, 'Around')).toMatchObject({ stackPrimaryAlignItems: 'SPACE_EVENLY', stackCounterAlignContent: 'SPACE_BETWEEN' });
    // Figma's own “space between” is SPACE_EVENLY in its files (checked against Figma's REST API for the same file).
    expect(named(changes, 'Evenly')).toMatchObject({ stackPrimaryAlignItems: 'SPACE_EVENLY' });
    expect(named(changes, 'Between')).toMatchObject({ stackPrimaryAlignItems: 'SPACE_EVENLY' });
    expect(named(changes, 'Section')).toMatchObject({ type: 'SECTION', frameMaskDisabled: true });
    const read = await readFig(out.bytes, 'Misc', env);
    expect(read.notConverted).toEqual([]);
    expect(byName(read.doc, 'Locked').constrainProportions).toBe(true);
    expect(byName(read.doc, 'Around')).toMatchObject({ primaryAxisAlignItems: 'SPACE_AROUND', counterAxisAlignContent: 'SPACE_AROUND' });
    expect(byName(read.doc, 'Evenly')).toMatchObject({ primaryAxisAlignItems: 'SPACE_EVENLY' });
    expect(byName(read.doc, 'Between')).toMatchObject({ primaryAxisAlignItems: 'SPACE_BETWEEN' });
    expect(byName(read.doc, 'Section')).toMatchObject({ type: 'FRAME', kind: 'SECTION', clipsContent: false });
    expect((byName(read.doc, 'Taper') as VectorNode).strokeWidthProfile).toEqual(profile);
  });

  it('reads Figma’s aspect lock (either field) and lists its own variable-width strokes', async () => {
    const read = await readFig(
      figmaFile([
        ...base(),
        { guid: g(1, 1), type: 'ROUNDED_RECTANGLE', name: 'Old lock', parentIndex: { guid: g(0, 1), position: 'a' }, size: { x: 10, y: 10 }, transform: at(0, 0), proportionsConstrained: true },
        { guid: g(1, 2), type: 'ROUNDED_RECTANGLE', name: 'New lock', parentIndex: { guid: g(0, 1), position: 'b' }, size: { x: 20, y: 10 }, transform: at(0, 0), targetAspectRatio: { value: { x: 2, y: 1 } } },
        { guid: g(1, 3), type: 'ROUNDED_RECTANGLE', name: 'Free', parentIndex: { guid: g(0, 1), position: 'c' }, size: { x: 20, y: 10 }, transform: at(0, 0) },
      ]),
      'Locks',
      env,
    );
    expect(byName(read.doc, 'Old lock').constrainProportions).toBe(true);
    expect(byName(read.doc, 'New lock').constrainProportions).toBe(true);
    expect(byName(read.doc, 'Free').constrainProportions).toBeUndefined();
  });
});

describe('styles and variables in .fig files', () => {
  function tokenDoc(): Document {
    let doc = createDocument('Tokens');
    const pageId = pageOf(doc);
    const modes = [{ id: 'm-light', name: 'Light' }, { id: 'm-dark', name: 'Dark' }];
    const text = { fontFamily: 'Inter', fontSize: 16, fontWeight: 400, italic: false, lineHeight: null, letterSpacing: 0, textDecoration: 'NONE' as const, textCase: 'ORIGINAL' as const };
    const style = (id: string, type: Style['type'], extra: Partial<Style>): Style => ({ id, name: id, description: `${id} style`, type, paints: [], text, effects: [], grids: [], remote: null, ...extra });
    doc = {
      ...doc,
      variableCollections: { theme: { id: 'theme', name: 'Theme', modes, remote: null } },
      variables: {
        brand: { id: 'brand', name: 'Brand', description: 'Main colour', collectionId: 'theme', type: 'COLOR', scopes: ['ALL_FILLS'], valuesByMode: { 'm-light': { r: 1, g: 0, b: 0 }, 'm-dark': { r: 0, g: 0, b: 1, a: 0.5 } }, remote: null },
        radius: { id: 'radius', name: 'Radius', description: '', collectionId: 'theme', type: 'FLOAT', scopes: [], valuesByMode: { 'm-light': 4, 'm-dark': 8 }, remote: null },
        accent: { id: 'accent', name: 'Accent', description: '', collectionId: 'theme', type: 'COLOR', scopes: [], valuesByMode: { 'm-light': { alias: 'brand' }, 'm-dark': { alias: 'brand' } }, remote: null },
        label: { id: 'label', name: 'Label', description: '', collectionId: 'theme', type: 'STRING', scopes: ['TEXT_CONTENT'], valuesByMode: { 'm-light': 'Hi', 'm-dark': 'Hello' }, remote: null },
        on: { id: 'on', name: 'On', description: '', collectionId: 'theme', type: 'BOOLEAN', scopes: [], valuesByMode: { 'm-light': true, 'm-dark': false }, remote: null },
      },
      styles: {
        Primary: style('Primary', 'PAINT', { paints: [{ type: 'SOLID', color: { r: 0, g: 0.5, b: 1 }, opacity: 1, visible: true }] }),
        Body: style('Body', 'TEXT', { text: { ...text, fontSize: 18, fontWeight: 700, lineHeight: 24 } }),
        Shadow: style('Shadow', 'EFFECT', { effects: [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0 }, opacity: 0.25, offsetX: 0, offsetY: 2, blur: 4, spread: 0, visible: true }] }),
        Columns: style('Columns', 'GRID', { grids: [{ pattern: 'COLUMNS', size: 10, count: 12, gutter: 16, offset: 24, alignment: 'STRETCH', sectionSize: 10, color: { r: 1, g: 0, b: 0 }, opacity: 0.25, visible: true }] }),
      },
    };
    const card = addLayer(doc, 'FRAME', pageId, {
      name: 'Card',
      width: 200,
      height: 100,
      fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1, visible: true }],
      boundVariables: { 'fills.0': 'brand', cornerRadius: 'radius' },
      variableModes: { theme: 'm-dark' },
      styleRefs: { effects: 'Shadow', grids: 'Columns' },
      effects: [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0 }, opacity: 0.25, offsetX: 0, offsetY: 2, blur: 4, spread: 0, visible: true }],
      layoutGrids: [{ pattern: 'COLUMNS', size: 10, count: 12, gutter: 16, offset: 24, alignment: 'STRETCH', sectionSize: 10, color: { r: 1, g: 0, b: 0 }, opacity: 0.25, visible: true }],
    } as LayerPatch);
    doc = card.doc;
    doc = addLayer(doc, 'TEXT', card.id, { name: 'Title', characters: 'Title', styleRefs: { text: 'Body', fills: 'Primary' } } as LayerPatch).doc;
    return doc;
  }

  it('writes styles, collections, variables, bindings and modes as Figma keeps them, and reads them back the same', async () => {
    const doc = tokenDoc();
    const out = await writeFig(doc, {}, env);
    expect(out.notWritten).toEqual([]);
    const changes = await written(out.bytes);
    expect(changes.find((change) => change.internalOnly === true)).toMatchObject({ type: 'CANVAS' });
    expect(named(changes, 'Theme')).toMatchObject({ type: 'VARIABLE_SET', variableSetModes: [{ name: 'Light' }, { name: 'Dark' }] });
    expect(named(changes, 'Brand')).toMatchObject({ type: 'VARIABLE', variableResolvedType: 'COLOR', variableScopes: ['ALL_FILLS'] });
    expect(named(changes, 'Primary')).toMatchObject({ styleType: 'FILL', styleDescription: 'Primary style' });
    const card = named(changes, 'Card');
    expect(((card.fillPaints as KiwiObject[])[0]!.colorVar as KiwiObject).dataType).toBe('ALIAS');
    expect((card.variableConsumptionMap as KiwiObject).entries).toMatchObject(['TOP_LEFT', 'TOP_RIGHT', 'BOTTOM_RIGHT', 'BOTTOM_LEFT'].map((corner) => ({ variableField: `RECTANGLE_${corner}_CORNER_RADIUS` })));
    expect(card.parameterConsumptionMap).toEqual(card.variableConsumptionMap);
    expect(card.styleIdForEffect).toEqual({ guid: named(changes, 'Shadow').guid });

    const read = await readFig(out.bytes, 'Tokens', env);
    expect(read.notConverted).toEqual([]);
    const styles = Object.values(read.doc.styles);
    const styleNamed = (name: string): Style => styles.find((s) => s.name === name)!;
    expect(styleNamed('Primary')).toMatchObject({ type: 'PAINT', description: 'Primary style', paints: [{ type: 'SOLID', color: { r: 0, g: 0.5, b: 1 } }] });
    expect(styleNamed('Body')).toMatchObject({ type: 'TEXT', text: { fontSize: 18, fontWeight: 700, lineHeight: 24 } });
    expect(styleNamed('Shadow').effects).toEqual(doc.styles.Shadow!.effects);
    expect(styleNamed('Columns').grids).toEqual(doc.styles.Columns!.grids);
    const collection = Object.values(read.doc.variableCollections)[0]!;
    expect(collection).toMatchObject({ name: 'Theme', modes: [{ name: 'Light' }, { name: 'Dark' }] });
    const mode = (name: string): string => collection.modes.find((m) => m.name === name)!.id;
    const variable = (name: string) => Object.values(read.doc.variables).find((v) => v.name === name)!;
    expect(variable('Brand')).toMatchObject({ type: 'COLOR', description: 'Main colour', scopes: ['ALL_FILLS'] });
    expect(variable('Brand').valuesByMode[mode('Dark')]).toEqual({ r: 0, g: 0, b: 1, a: 0.5 });
    expect(variable('Radius').valuesByMode).toEqual({ [mode('Light')]: 4, [mode('Dark')]: 8 });
    expect(variable('Accent').valuesByMode[mode('Light')]).toEqual({ alias: variable('Brand').id });
    expect(variable('Label').valuesByMode[mode('Dark')]).toBe('Hello');
    expect(variable('On').valuesByMode).toEqual({ [mode('Light')]: true, [mode('Dark')]: false });
    const back = byName(read.doc, 'Card') as FrameNode;
    expect(back.boundVariables).toEqual({ 'fills.0': variable('Brand').id, cornerRadius: variable('Radius').id });
    expect(back.variableModes).toEqual({ [collection.id]: mode('Dark') });
    expect(back.styleRefs).toEqual({ effects: styleNamed('Shadow').id, grids: styleNamed('Columns').id });
    expect(back.layoutGrids).toEqual((byName(doc, 'Card') as FrameNode).layoutGrids);
    expect(byName(read.doc, 'Title').styleRefs).toEqual({ text: styleNamed('Body').id, fills: styleNamed('Primary').id });
  });
});
