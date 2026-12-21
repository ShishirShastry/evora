import { describe, expect, it } from 'vitest';
import {
  approximateMeasurer,
  compileSchema,
  encodeBinarySchema,
  FIG_SCHEMA,
  getPages,
  isLayer,
  parseSchemaText,
  readFig,
  readZip,
  repairDocument,
  sha256Hex,
  writeFig,
  decodeBinarySchema,
  type Document,
  type FigEnvironment,
  type FrameNode,
  type KiwiObject,
  type LayerNode,
  type PageNode,
  type TextNode,
} from './core';

/**
 * `.fig` import and export checked against files made by Figma.
 *
 * Committed (see `fixtures/fig/README.md` for where each comes from
 * and its licence): `components.fig` (Grida, Apache-2.0), `slots.fig`,
 * `variable-override-precedence.fig` and `circle-text.fig` (OpenPencil, MIT).
 *
 * Larger files, or files whose licence does not allow copying them here,
 * are read from the folder named by `EVORA_FIG_SAMPLES` when it is set (the
 * names are those of the files in Grida's and OpenPencil's repositories;
 * see the README); each test is skipped where its file is absent.
 *
 * The rest builds small files with Figma's field names for what was seen in
 * those files (library references by key, deleted styles, components kept on
 * Figma's hidden page, the default sizing, spacing, lists, image
 * adjustments, variable axes).
 */

const fs = (await import('node:fs' as string)) as { existsSync(path: string): boolean; readFileSync(path: string): Uint8Array };
const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array };
const env: FigEnvironment = {
  inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)),
  deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)),
  sha256Hex,
  measurer: approximateMeasurer,
};

const FIXTURES = 'fixtures/fig';
const SAMPLES = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.EVORA_FIG_SAMPLES ?? '';
const sample = (name: string): string | null => (SAMPLES && fs.existsSync(`${SAMPLES}/${name}`) ? `${SAMPLES}/${name}` : null);
const open = async (path: string) => readFig(new Uint8Array(fs.readFileSync(path)), path.split('/').pop() as string, env);

const layers = (doc: Document): LayerNode[] => Object.values(doc.nodes).filter(isLayer).filter((node) => node.sourceId === null);
const frames = (doc: Document): FrameNode[] => layers(doc).filter((node): node is FrameNode => node.type === 'FRAME');
const kinds = (doc: Document): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const node of layers(doc)) {
    const key = node.type === 'FRAME' ? `FRAME:${node.kind}` : node.type;
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
};
const EMPTY_INSTANCES = 'Instances of components that are not in the file (they are left as empty frames)';
const missed = (list: string[], what: string): boolean => list.some((line) => line.startsWith(what));

/** The decoded message of a written file, with the schema it carries. */
async function written(bytes: Uint8Array): Promise<KiwiObject[]> {
  const canvas = (await readZip(bytes, env.inflateRaw)).find((entry) => entry.name === 'canvas.fig')!.bytes;
  const view = new DataView(canvas.buffer, canvas.byteOffset);
  const parts: Uint8Array[] = [];
  for (let at = 12; at + 4 <= canvas.length; ) {
    const size = view.getUint32(at, true);
    parts.push(canvas.subarray(at + 4, at + 4 + size));
    at += 4 + size;
  }
  const schema = decodeBinarySchema(new Uint8Array(zlib.inflateRawSync(parts[0]!)));
  return compileSchema(schema).decode('Message', new Uint8Array(zlib.inflateRawSync(parts[1]!))).nodeChanges as KiwiObject[];
}

describe('files made by Figma (committed)', () => {
  it('components.fig: components, a set of variants and instances, round trip the same', async () => {
    const read = await open(`${FIXTURES}/components.fig`);
    expect(read.notConverted).toEqual([]);
    expect(kinds(read.doc)).toEqual({ 'FRAME:COMPONENT': 4, 'FRAME:COMPONENT_SET': 1, 'FRAME:INSTANCE': 8 });
    const out = await writeFig(read.doc, read.images, env);
    const again = await readFig(out.bytes, 'again', env);
    expect(kinds(again.doc)).toEqual(kinds(read.doc));
    expect(again.notConverted).toEqual([]);
  });

  it('variable-override-precedence.fig: deleted components Figma keeps on its hidden page are left out when no instance shows them', async () => {
    const read = await open(`${FIXTURES}/variable-override-precedence.fig`);
    expect(missed(read.notConverted, EMPTY_INSTANCES)).toBe(false);
    expect(missed(read.notConverted, 'Components from libraries')).toBe(false);
    // Its hidden page keeps 32 deleted components and 28 sets of them; no instance uses them, so no library page is made.
    expect(Object.values(read.doc.nodes).some((node) => node.type === 'PAGE' && node.library !== null)).toBe(false);
    const instances = frames(read.doc).filter((node) => node.kind === 'INSTANCE');
    expect(instances).toHaveLength(6);
    for (const instance of instances) expect(read.doc.nodes[instance.componentId as string]).toBeDefined();
    expect(Object.keys(read.doc.variables)).toHaveLength(1);
    expect(repairDocument(JSON.parse(JSON.stringify(read.doc))).repairs).toEqual([]);
    const again = await readFig((await writeFig(read.doc, read.images, env)).bytes, 'again', env);
    expect(kinds(again.doc)).toEqual(kinds(read.doc));
  });

  it('slots.fig and circle-text.fig open and round trip with the same layers', async () => {
    for (const name of ['slots.fig', 'circle-text.fig']) {
      const read = await open(`${FIXTURES}/${name}`);
      expect(layers(read.doc).length).toBeGreaterThan(0);
      const again = await readFig((await writeFig(read.doc, read.images, env)).bytes, 'again', env);
      expect(kinds(again.doc)).toEqual(kinds(read.doc));
    }
  });
});

describe('files made by Figma (from EVORA_FIG_SAMPLES, skipped when absent)', () => {
  const gold = sample('gold-preview.fig');
  it.skipIf(!gold)('gold-preview.fig: library components, variables and styles referred to by key', async () => {
    const read = await open(gold as string);
    expect(missed(read.notConverted, EMPTY_INSTANCES)).toBe(false);
    expect(missed(read.notConverted, 'Variables from other files')).toBe(false);
    // 320 variables, 28 of them deleted.
    expect(Object.keys(read.doc.variables)).toHaveLength(292);
    expect(Object.keys(read.doc.styles)).toHaveLength(33);
  }, 600_000);

  const radix = sample('1510053249065427020-workos-radix-icons.fig');
  it.skipIf(!radix)('Radix Icons: every instance shows its component', async () => {
    const read = await open(radix as string);
    expect(missed(read.notConverted, EMPTY_INSTANCES)).toBe(false);
    expect(frames(read.doc).filter((node) => node.kind === 'INSTANCE')).toHaveLength(223);
  }, 600_000);

  const playground = sample('784448220678228461-figma-auto-layout-playground.fig');
  it.skipIf(!playground)('Auto Layout Playground: sizing, spacing, deleted styles and library variables', async () => {
    const read = await open(playground as string);
    expect(missed(read.notConverted, EMPTY_INSTANCES)).toBe(false);
    // 81 styles in the file, 8 of them deleted; 12 variables of its own and 19 of libraries.
    expect(Object.keys(read.doc.styles)).toHaveLength(73);
    expect(Object.keys(read.doc.variables)).toHaveLength(31);
    expect(frames(read.doc).some((node) => node.primaryAxisAlignItems === 'SPACE_BETWEEN')).toBe(true);
    expect(frames(read.doc).some((node) => node.primaryAxisAlignItems === 'SPACE_EVENLY')).toBe(false);
  }, 600_000);

  const sds = sample('1380235722331273046-figma-simple-design-system.fig');
  it.skipIf(!sds)('Simple Design System: device presets, and Inter’s axes at its styles’ values left out', async () => {
    const read = await open(sds as string);
    const pages = getPages(read.doc);
    expect(pages.find((page) => page.name === 'Examples')?.prototypeSettings).toMatchObject({ device: 'IPHONE_16', orientation: 'PORTRAIT' });
    expect(pages.find((page) => page.name === 'Cover')?.prototypeSettings).toMatchObject({ device: 'NONE' });
    const texts = layers(read.doc).filter((node): node is TextNode => node.type === 'TEXT');
    expect(texts.some((text) => text.fontVariations?.wght === text.fontWeight)).toBe(false);
  }, 600_000);
});

// ------------------------------------------------------------------ small files with Figma's fields

/** Figma's schema subset, with the fields Figma's files have for what Evora reads but does not write. */
const EXTRA_SCHEMA = FIG_SCHEMA.replace('message NodeChange {', 'message NodeChange { bool isSoftDeleted = 9001; string key = 9002; string sourceLibraryKey = 9003;')
  .replace('message StyleId { GUID guid = 1; }', 'message StyleId { GUID guid = 1; AssetRef assetRef = 2; }')
  .replace('message VariableSetID { GUID guid = 1; }', 'message VariableSetID { GUID guid = 1; AssetRef assetRef = 2; }')
  .replace('message VariableID { GUID guid = 1; }', 'message VariableID { GUID guid = 1; AssetRef assetRef = 2; }\nmessage AssetRef { string key = 1; string version = 2; }');

function figmaFile(nodeChanges: KiwiObject[]): Uint8Array {
  const schema = parseSchemaText(EXTRA_SCHEMA);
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
const page = (local: number, extra: KiwiObject = {}): KiwiObject => ({ guid: g(0, local), type: 'CANVAS', name: `Canvas ${local}`, parentIndex: { guid: g(0, 0), position: String.fromCharCode(96 + local) }, ...extra });
const DOC: KiwiObject = { guid: g(0, 0), type: 'DOCUMENT', name: 'Document' };
const byName = (doc: Document, name: string): LayerNode => layers(doc).find((node) => node.name === name) as LayerNode;

describe('what files made by Figma keep, by Figma’s fields', () => {
  it('links library styles and variables referred to by key, and leaves out deleted ones', async () => {
    const hidden = page(2, { internalOnly: true, name: 'Internal Only Canvas' });
    const red = { r: 1, g: 0, b: 0, a: 1 };
    const read = await readFig(
      figmaFile([
        DOC,
        page(1),
        hidden,
        { guid: g(5, 1), type: 'VARIABLE_SET', name: 'Brand', key: 'set-key', sourceLibraryKey: 'lk-1', parentIndex: { guid: g(0, 2), position: 'a' }, variableSetModes: [{ id: g(5, 9), name: 'Light', sortPosition: '!' }] },
        { guid: g(5, 2), type: 'VARIABLE', name: 'red', key: 'var-key', parentIndex: { guid: g(0, 2), position: 'b' }, variableSetID: { assetRef: { key: 'set-key', version: '1' } }, variableResolvedType: 'COLOR', variableDataValues: { entries: [{ modeID: g(5, 9), variableData: { value: { colorValue: red }, dataType: 'COLOR', resolvedDataType: 'COLOR' } }] } },
        { guid: g(5, 3), type: 'VARIABLE', name: 'gone', isSoftDeleted: true, parentIndex: { guid: g(0, 2), position: 'c' }, variableSetID: { guid: g(5, 1) }, variableResolvedType: 'COLOR' },
        { guid: g(5, 4), type: 'ROUNDED_RECTANGLE', name: 'Brand red', key: 'style-key', styleType: 'FILL', parentIndex: { guid: g(0, 2), position: 'd' }, fillPaints: [{ type: 'SOLID', color: red, opacity: 1, visible: true }] },
        { guid: g(5, 5), type: 'ROUNDED_RECTANGLE', name: 'Old style', isSoftDeleted: true, styleType: 'FILL', parentIndex: { guid: g(0, 2), position: 'e' } },
        { guid: g(1, 1), type: 'ROUNDED_RECTANGLE', name: 'Box', parentIndex: { guid: g(0, 1), position: 'a' }, size: { x: 10, y: 10 }, transform: at(0, 0), styleIdForFill: { assetRef: { key: 'style-key', version: '1' } }, fillPaints: [{ type: 'SOLID', color: red, opacity: 1, visible: true, colorVar: { value: { alias: { assetRef: { key: 'var-key', version: '1' } } }, dataType: 'ALIAS' } }] },
        { guid: g(1, 2), type: 'ROUNDED_RECTANGLE', name: 'Was styled', parentIndex: { guid: g(0, 1), position: 'b' }, size: { x: 10, y: 10 }, transform: at(0, 0), styleIdForFill: { guid: g(5, 5) } },
      ]),
      'Library',
      env,
    );
    expect(read.notConverted).toEqual([]);
    expect(Object.values(read.doc.variables).map((variable) => variable.name)).toEqual(['red']);
    expect(Object.values(read.doc.styles).map((style) => style.name)).toEqual(['Brand red']);
    const box = byName(read.doc, 'Box');
    expect(box.styleRefs?.fills).toBe(Object.keys(read.doc.styles)[0]);
    expect(box.boundVariables['fills.0']).toBe(Object.keys(read.doc.variables)[0]);
    expect(byName(read.doc, 'Was styled').styleRefs?.fills).toBeUndefined();
  });

  it('brings over only the components on the hidden page that instances show, with only the variants used', async () => {
    const box = (local: number, name: string, parent: KiwiObject, extra: KiwiObject = {}): KiwiObject => ({ guid: g(9, local), type: 'SYMBOL', name, parentIndex: { guid: parent, position: String(local) }, size: { x: 20, y: 20 }, transform: at(0, 0), ...extra });
    const read = await readFig(
      figmaFile([
        DOC,
        page(1),
        page(2, { internalOnly: true, name: 'Internal Only Canvas' }),
        box(1, 'Icon', g(0, 2), { sourceLibraryKey: 'lk-1' }),
        box(2, 'Unused', g(0, 2), { sourceLibraryKey: 'lk-1' }),
        { guid: g(9, 3), type: 'FRAME', name: 'Button', isStateGroup: true, parentIndex: { guid: g(0, 2), position: '3' }, size: { x: 100, y: 100 }, transform: at(0, 0) },
        box(4, 'Size=Small', g(9, 3)),
        box(5, 'Size=Large', g(9, 3)),
        { guid: g(9, 6), type: 'INSTANCE', name: 'Icon', parentIndex: { guid: g(9, 4), position: 'a' }, size: { x: 20, y: 20 }, transform: at(0, 0), symbolData: { symbolID: g(9, 1) } },
        { guid: g(1, 1), type: 'INSTANCE', name: 'Small button', parentIndex: { guid: g(0, 1), position: 'a' }, size: { x: 20, y: 20 }, transform: at(0, 0), symbolData: { symbolID: g(9, 4) } },
      ]),
      'Hidden',
      env,
    );
    expect(read.notConverted).toEqual([]);
    const components = frames(read.doc).filter((node) => node.kind === 'COMPONENT').map((node) => node.name).sort();
    // The variant used, and the icon in it; not the unused component or the other variant.
    expect(components).toEqual(['Icon', 'Size=Small']);
    expect(frames(read.doc).filter((node) => node.kind === 'COMPONENT_SET').map((node) => node.name)).toEqual(['Button']);
    expect(getPages(read.doc)).toHaveLength(1);
    // Written back on Figma's hidden page, where instances find them, and read again the same.
    const out = await writeFig(read.doc, {}, env);
    const changes = await written(out.bytes);
    const hiddenPage = changes.find((change) => change.internalOnly === true)!;
    const onHidden = changes.filter((change) => JSON.stringify((change.parentIndex as KiwiObject | undefined)?.guid) === JSON.stringify(hiddenPage.guid)).map((change) => change.name);
    expect(onHidden.sort()).toEqual(['Button', 'Icon']);
    const again = await readFig(out.bytes, 'again', env);
    expect(kinds(again.doc)).toEqual(kinds(read.doc));
    expect(again.notConverted).toEqual([]);
  });

  it('reads no sizing along as hugging, SPACE_EVENLY and SPACE_BETWEEN as space between, and writes between as Figma does', async () => {
    const read = await readFig(
      figmaFile([
        DOC,
        page(1),
        { guid: g(1, 1), type: 'FRAME', name: 'Default', parentIndex: { guid: g(0, 1), position: 'a' }, size: { x: 100, y: 40 }, transform: at(0, 0), stackMode: 'HORIZONTAL' },
        { guid: g(1, 3), type: 'FRAME', name: 'Evenly', parentIndex: { guid: g(0, 1), position: 'c' }, size: { x: 100, y: 40 }, transform: at(0, 0), stackMode: 'HORIZONTAL', stackPrimarySizing: 'FIXED', stackPrimaryAlignItems: 'SPACE_EVENLY' },
        { guid: g(1, 2), type: 'FRAME', name: 'Fixed', parentIndex: { guid: g(0, 1), position: 'b' }, size: { x: 100, y: 40 }, transform: at(0, 0), stackMode: 'VERTICAL', stackPrimarySizing: 'FIXED', stackCounterSizing: 'RESIZE_TO_FIT_WITH_IMPLICIT_SIZE', stackPrimaryAlignItems: 'SPACE_BETWEEN' },
      ]),
      'Sizing',
      env,
    );
    expect(byName(read.doc, 'Default')).toMatchObject({ layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'FIXED' });
    expect(byName(read.doc, 'Evenly')).toMatchObject({ primaryAxisAlignItems: 'SPACE_BETWEEN' });
    expect(byName(read.doc, 'Fixed')).toMatchObject({ layoutSizingVertical: 'FIXED', layoutSizingHorizontal: 'HUG', primaryAxisAlignItems: 'SPACE_BETWEEN' });
    const changes = await written((await writeFig(read.doc, {}, env)).bytes);
    expect(changes.find((change) => change.name === 'Fixed')).toMatchObject({ stackPrimaryAlignItems: 'SPACE_EVENLY' });
  });

  it('reads Figma’s vibrance as saturation and writes saturation as vibrance', async () => {
    const hash = new Uint8Array(20);
    const read = await readFig(
      figmaFile([DOC, page(1), { guid: g(1, 1), type: 'ROUNDED_RECTANGLE', name: 'Photo', parentIndex: { guid: g(0, 1), position: 'a' }, size: { x: 10, y: 10 }, transform: at(0, 0), fillPaints: [{ type: 'IMAGE', opacity: 1, visible: true, image: { hash }, imageScaleMode: 'FILL', rotation: 450, paintFilter: { vibrance: 0.4, contrast: 0.1 } }] }]),
      'Photo',
      env,
    );
    // The picture is not in a bare canvas, so the paint itself does not come over here; the filter is read by imagePaint.ts.
    expect(read.notConverted.some((line) => line.startsWith('Image fills whose pictures'))).toBe(true);
    const { figImageFilters, figPaintFilter } = await import('./core/fig/imagePaint');
    expect(figImageFilters({ vibrance: 0.4, contrast: 0.1 }).values).toMatchObject({ saturation: 0.4, contrast: 0.1 });
    expect(figImageFilters({ vibrance: 0.4 }).unsupported).toBe(false);
    expect(figImageFilters({ vignette: 0.4 }).unsupported).toBe(true);
    expect(figPaintFilter({ saturation: -0.5, exposure: 0, contrast: 0 } as never)).toEqual({ vibrance: -0.5 });
  });

  it('marks the first item of a list and of each list nested deeper, as Figma does', async () => {
    const { createDocument, addLayer } = await import('./core');
    let doc = createDocument('Lists');
    const pageId = (getPages(doc)[0] as PageNode).id;
    doc = addLayer(doc, 'TEXT', pageId, {
      name: 'List',
      characters: 'a\nb\nc\nd\ne',
      styleRanges: [
        { start: 0, end: 4, listType: 'BULLETED' },
        { start: 4, end: 8, listType: 'BULLETED', indentLevel: 1 },
        { start: 8, end: 9, listType: 'BULLETED' },
      ],
    } as never).doc;
    const changes = await written((await writeFig(doc, {}, env)).bytes);
    const lines = ((changes.find((change) => change.name === 'List')!.textData as KiwiObject).lines as KiwiObject[]).map((line) => [line.indentationLevel, line.isFirstLineOfList === true]);
    expect(lines).toEqual([
      [1, true],
      [1, false],
      [2, true],
      [2, false],
      [1, false],
    ]);
  });

  it('reads axis tags big-endian and leaves out axes at the values the style gives', async () => {
    const tag = (text: string): number => [...text].reduce((sum, char) => sum * 256 + char.charCodeAt(0), 0);
    const read = await readFig(
      figmaFile([
        DOC,
        page(1),
        { guid: g(1, 1), type: 'TEXT', name: 'Bold', parentIndex: { guid: g(0, 1), position: 'a' }, size: { x: 100, y: 20 }, transform: at(0, 0), fontSize: 16, fontName: { family: 'Inter', style: 'Bold', postscript: 'Inter-Bold' }, textData: { characters: 'Hi' }, fontVariations: [{ axisTag: tag('slnt'), axisName: 'Slant', value: 0 }, { axisTag: tag('wght'), axisName: 'Weight', value: 700 }] },
        { guid: g(1, 2), type: 'TEXT', name: 'Optical', parentIndex: { guid: g(0, 1), position: 'b' }, size: { x: 100, y: 20 }, transform: at(0, 0), fontSize: 16, fontName: { family: 'Inter', style: 'Regular', postscript: '' }, textData: { characters: 'Hi' }, fontVariations: [{ axisTag: tag('opsz'), axisName: 'Optical size', value: 32 }, { axisTag: tag('wght'), axisName: 'Weight', value: 450 }] },
      ]),
      'Axes',
      env,
    );
    expect((byName(read.doc, 'Bold') as TextNode).fontVariations).toBeUndefined();
    expect((byName(read.doc, 'Optical') as TextNode).fontVariations).toEqual({ opsz: 32, wght: 450 });
  });
});
