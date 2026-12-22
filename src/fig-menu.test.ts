import { describe, expect, it } from 'vitest';
import { approximateMeasurer, compileSchema, encodeBinarySchema, FIG_SCHEMA, parseSchemaText, readFig, sha256Hex, type Document, type FigEnvironment, type KiwiObject, type LayerNode } from './core';
import { figExtrasSchema } from './core/fig/figExtras';

/**
 * How the menus and cards of design kits made in Figma are read: frames that
 * hug across while all they hold fills them, boolean groups made of icons,
 * and the look of instances swapped inside instances. Each file is built
 * here with Figma's own fields.
 */

const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array };
const env: FigEnvironment = {
  inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)),
  deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)),
  sha256Hex,
  measurer: approximateMeasurer,
};

/** A bare canvas.fig built with Figma's field names and numbers, as Figma's own files are. */
function figmaFile(nodeChanges: KiwiObject[]): Uint8Array {
  const schema = parseSchemaText(figExtrasSchema(FIG_SCHEMA));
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
const g = (local: number): KiwiObject => ({ sessionID: 1, localID: local });
const PAGE = { sessionID: 0, localID: 1 };
const solid = (red: number, green: number, blue: number): KiwiObject => ({ type: 'SOLID', color: { r: red, g: green, b: blue, a: 1 }, opacity: 1, visible: true });
/** A layer in the node `parent` (the page without one), at the place its number gives it. */
const node = (type: string, id: number, parent: number | null, name: string, [x, y, width, height]: readonly number[], more: KiwiObject = {}): KiwiObject => ({
  guid: g(id), parentIndex: { guid: parent === null ? PAGE : g(parent), position: String.fromCharCode(33 + id) }, type, name, visible: true, opacity: 1, size: { x: width!, y: height! }, transform: { m00: 1, m01: 0, m02: x!, m10: 0, m11: 1, m12: y! }, ...more,
});
async function read(...nodes: KiwiObject[]): Promise<Document> {
  const file = figmaFile([{ guid: { sessionID: 0, localID: 0 }, type: 'DOCUMENT', name: 'Document' }, { guid: PAGE, parentIndex: { guid: { sessionID: 0, localID: 0 }, position: '!' }, type: 'CANVAS', name: 'Page', visible: true }, ...nodes]);
  return (await readFig(file, 'Kit', env)).doc;
}
/** The layer reached by names from the page. */
function find(doc: Document, ...path: string[]): LayerNode {
  let parent = Object.values(doc.nodes).find((one) => one.type === 'PAGE')!.id;
  let out: LayerNode | undefined;
  for (const name of path) {
    out = Object.values(doc.nodes).find((one): one is LayerNode => one.type !== 'PAGE' && one.parentId === parent && one.name === name);
    if (!out) throw new Error(`No layer “${name}”`);
    parent = out.id;
  }
  return out!;
}

const HUG = 'RESIZE_TO_FIT_WITH_IMPLICIT_SIZE';
const column = { stackMode: 'VERTICAL', stackPrimarySizing: HUG };

describe('menus and cards of Figma kits', () => {
  it('leaves a frame that hugs across the size it has when all in it fills it, and goes on hugging what does not', async () => {
    const row = (id: number, parent: number, more: KiwiObject = {}): KiwiObject[] => [
      node('FRAME', id, parent, 'Row', [0, 0, 208, 40], { ...column, stackCounterSizing: 'FIXED', stackChildAlignSelf: 'STRETCH', ...more }),
      node('RECTANGLE', id + 1, id, 'Text', [0, 0, 60, 40]),
    ];
    const doc = await read(
      node('SYMBOL', 10, null, 'Menu', [0, 0, 208, 80], column),
      ...row(11, 10),
      ...row(13, 10),
      node('INSTANCE', 20, null, 'Use', [300, 0, 208, 80], { ...column, stackCounterSizing: HUG, symbolData: { symbolID: g(10), symbolOverrides: [] } }),
      node('FRAME', 30, null, 'Mixed', [600, 0, 208, 80], { ...column, stackCounterSizing: HUG }),
      ...row(31, 30),
      ...row(33, 30, { stackChildAlignSelf: 'AUTO', size: { x: 90, y: 40 } }),
    );
    expect([find(doc, 'Use').width, find(doc, 'Use', 'Row').width]).toEqual([208, 208]);
    expect(find(doc, 'Mixed').width).toBe(90);
  });

  it('makes a boolean group of an icon’s shapes, not of the frame they are in', async () => {
    const doc = await read(
      node('SYMBOL', 10, null, 'Icon', [0, 0, 20, 20]),
      node('RECTANGLE', 11, 10, 'Shape', [4, 6, 12, 8], { fillPaints: [solid(0, 0, 0)] }),
      node('BOOLEAN_OPERATION', 20, null, 'Union', [100, 100, 12, 8], { booleanOperation: 'UNION', fillPaints: [solid(0, 0, 0)] }),
      node('INSTANCE', 21, 20, 'Glyph', [-4, -6, 20, 20], { fillPaints: [solid(1, 1, 1)], symbolData: { symbolID: g(10), symbolOverrides: [] } }),
    );
    const union = find(doc, 'Union');
    expect(union.type === 'BOOLEAN_OPERATION' && union.network.segments.length).toBe(4);
    expect([union.x, union.y, union.width, union.height]).toEqual([100, 100, 12, 8]);
  });

  it('gives an instance swapped inside another the look of its new component, not the style of the one it replaced', async () => {
    const style = { styleIdForFill: { guid: g(5) } };
    const doc = await read(
      node('RECTANGLE', 5, null, 'Blue', [0, 0, 10, 10], { styleType: 'FILL', fillPaints: [solid(0, 0, 1)] }),
      node('SYMBOL', 10, null, 'Placeholder', [0, 0, 32, 32], { ...style, fillPaints: [solid(0, 0, 1)] }),
      node('SYMBOL', 12, null, 'Content', [50, 0, 32, 32]),
      node('SYMBOL', 14, null, 'Card', [100, 0, 100, 100]),
      node('INSTANCE', 15, 14, 'Block', [0, 0, 32, 32], { ...style, fillPaints: [solid(0, 0, 1)], symbolData: { symbolID: g(10), symbolOverrides: [] } }),
      node('INSTANCE', 20, null, 'Same', [300, 0, 100, 100], { symbolData: { symbolID: g(14), symbolOverrides: [] } }),
      node('INSTANCE', 21, null, 'Swapped', [500, 0, 100, 100], { symbolData: { symbolID: g(14), symbolOverrides: [{ guidPath: { guids: [g(15)] }, overriddenSymbolID: g(12), styleIdForStrokeFill: { guid: g(5) }, strokePaints: [solid(0, 0, 1)] }] } }),
    );
    expect(find(doc, 'Same', 'Block')).toMatchObject({ fills: [{ type: 'SOLID', color: { b: 1 } }], styleRefs: { fills: expect.any(String) } });
    expect(find(doc, 'Swapped', 'Block')).toMatchObject({ fills: [], styleRefs: { strokes: expect.any(String) } });
    expect(find(doc, 'Swapped', 'Block').styleRefs.fills).toBeUndefined();
  });
});
