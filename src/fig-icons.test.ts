import * as fontkitModule from 'fontkit';
import { describe, expect, it } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  compileSchema,
  createComponent,
  createDocument,
  createInstance,
  decodeBinarySchema,
  encodeBinarySchema,
  getPages,
  mirrorId,
  parseSchemaText,
  patchNode,
  readFig,
  readZip,
  restoreLayout,
  sha256Hex,
  writeFig,
  type Document,
  type FigEnvironment,
  type KiwiObject,
  type LayerPatch,
  type TextNode,
} from './core';
import { figGlyphCommands } from './core/fig/figIcons';
import { exportFigBytes, iconFontFile, importFigBytes } from './persistence/fig';
import type { DocumentStorage } from './persistence/storage';

/** The icons of icon fonts in `.fig` files, shown by the shapes Figma keeps where the font is not installed. */

const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array };
const env: FigEnvironment = {
  inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)),
  deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)),
  sha256Hex,
  measurer: approximateMeasurer,
};
const fontkit = ((fontkitModule as unknown as { default?: typeof fontkitModule }).default ?? fontkitModule) as typeof fontkitModule;

/** A square of `size` ems as Figma keeps a glyph: a byte for each command, and little-endian floats. */
function square(size: number): Uint8Array {
  const out: number[] = [0];
  const put = (command: number, ...args: number[]): void => {
    out.push(command, ...new Uint8Array(new Float32Array(args).buffer));
  };
  put(1, 0, 0);
  put(2, 0, size);
  put(2, size, size);
  put(2, size, 0);
  put(0);
  return Uint8Array.from(out);
}

/** A file written by Evora, with what Figma would have drawn for its texts added. */
async function withDrawn(bytes: Uint8Array, edit: (changes: KiwiObject[]) => void, blobs: Uint8Array[]): Promise<Uint8Array> {
  const canvas = (await readZip(bytes, env.inflateRaw)).find((entry) => entry.name === 'canvas.fig')!.bytes;
  const view = new DataView(canvas.buffer, canvas.byteOffset, canvas.byteLength);
  const first = view.getUint32(12, true);
  const unpack = (at: number, size: number) => new Uint8Array(zlib.inflateRawSync(canvas.subarray(at, at + size)));
  const written = decodeBinarySchema(unpack(16, first));
  const message = compileSchema(written).decode('Message', unpack(20 + first, view.getUint32(16 + first, true)));
  edit(message.nodeChanges as KiwiObject[]);
  message.blobs = blobs.map((blob) => ({ bytes: blob }));
  const drawn = `
    message DrawnGlyph { uint commandsBlob = 1; Vector position = 2; float fontSize = 3; uint firstCharacter = 4; float advance = 5; }
    message DrawnLine { Vector position = 1; float width = 2; float lineY = 3; float lineHeight = 4; float lineAscent = 5; }
    message DrawnFont { FontName key = 1; float fontLineHeight = 2; }
    message DrawnText { Vector layoutSize = 1; DrawnLine[] baselines = 2; DrawnGlyph[] glyphs = 3; DrawnFont[] fontMetaData = 4; }
    message DrawnLayer { GUIDPath guidPath = 1; DrawnText derivedTextData = 2; }
  `;
const added = parseSchemaText(`${drawn} message NodeChange { DrawnText derivedTextData = 9001; DrawnLayer[] derivedSymbolData = 9002; }`).definitions;
  const schema = { definitions: [...written.definitions.map((definition) => (definition.name === 'NodeChange' ? { ...definition, fields: [...definition.fields, ...added.find((entry) => entry.name === 'NodeChange')!.fields] } : definition)), ...added.filter((entry) => entry.name !== 'NodeChange')] };
  const parts = [encodeBinarySchema(schema), compileSchema(schema).encode('Message', message)].map((part) => new Uint8Array(zlib.deflateRawSync(part)));
  const out = [...canvas.subarray(0, 12)];
  for (const part of parts) {
    out.push(part.length & 255, (part.length >> 8) & 255, (part.length >> 16) & 255, part.length >>> 24);
    for (const byte of part) out.push(byte);
  }
  return Uint8Array.from(out);
}

const glyphOf = (blob: number, advance: number): KiwiObject => ({
  layoutSize: { x: 20, y: 23 },
  baselines: [{ position: { x: 0, y: 19 }, width: 20 * advance, lineY: 0, lineHeight: 23, lineAscent: 19 }],
  glyphs: [{ commandsBlob: blob, position: { x: 0, y: 19 }, fontSize: 20, firstCharacter: 0, advance }],
  fontMetaData: [{ key: { family: 'Font Awesome 5 Free', style: 'Solid', postscript: '' }, fontLineHeight: 1.15 }],
});

describe('icon fonts in .fig files', () => {
  it('keeps the shapes of icons, also of those only an instance shows, and makes a font that draws a name as one', async () => {
    let doc = createDocument('Icons');
    const page = getPages(doc)[0]!.id;
    const card = addLayer(doc, 'FRAME', page, { name: 'Card', width: 100, height: 40, layoutMode: 'HORIZONTAL', layoutSizingHorizontal: 'HUG' } as LayerPatch);
    const icon = addLayer(card.doc, 'TEXT', card.id, { name: 'Icon', characters: 'chevron-down', fontFamily: 'Font Awesome 5 Free', fontWeight: 900, fontSize: 20 } as LayerPatch);
    const made = createComponent(icon.doc, [card.id])!;
    const used = createInstance(made.doc, made.id, { parentId: page, at: { x: 0, y: 100 } })!;
    doc = patchNode(used.doc, used.id, { overrides: { [icon.id]: { characters: 'home' } } } as LayerPatch);
    const written = await writeFig(doc, {}, env);
    const bytes = await withDrawn(
      written.bytes,
      (changes) => {
        const text = changes.find((change) => change.name === 'Icon')!;
        expect(text.fontName).toMatchObject({ family: 'Font Awesome 5 Free', style: 'Solid' });
        text.derivedTextData = glyphOf(0, 0.625);
        changes.find((change) => change.type === 'INSTANCE')!.derivedSymbolData = [{ guidPath: { guids: [text.guid as KiwiObject] }, derivedTextData: glyphOf(1, 1.125) }];
      },
      [square(0.5), square(0.8)],
    );
    const read = await readFig(bytes, 'Icons', env);
    expect(read.iconFonts).toHaveLength(1);
    const font = read.iconFonts[0]!;
    expect(font).toMatchObject({ family: 'Font Awesome 5 Free', weight: 900, italic: false });
    expect(font.ascent).toBeCloseTo(950, 0);
    expect(font.descent).toBeCloseTo(-200, 0);
    expect(font.icons.map(({ text, advance }) => [text, advance])).toEqual([['chevron-down', 625], ['home', 1125]]);

    // Texts are as wide as their icons, in instances too.
    const texts = Object.values(read.doc.nodes).filter((node): node is TextNode => node.type === 'TEXT');
    expect(texts.map((text) => [text.characters, text.width]).sort()).toEqual([['chevron-down', 13], ['home', 23]]);
    expect(texts.some((text) => text.sourceId !== null && text.id === mirrorId(text.parentId, text.sourceId))).toBe(true);

    const file = fontkit.create(iconFontFile(font) as unknown as Buffer) as fontkitModule.Font;
    const drawn = (text: string): [number, number] => {
      const run = file.layout(text);
      return [run.glyphs.length, run.advanceWidth];
    };
    expect(drawn('home')).toEqual([1, 1125]);
    expect(drawn('chevron-down')).toEqual([1, 625]);
    expect(file.layout('home').glyphs[0]!.bbox.maxX).toBe(800);
    // A name it has no shape for is boxes, one for each letter.
    expect(drawn('chev')).toEqual([4, 2400]);
  });

  it('writes the shapes back, beside a text and beside the instance that shows it', async () => {
    let doc = createDocument('Icons');
    const page = getPages(doc)[0]!.id;
    const look = { fontFamily: 'Font Awesome 5 Free', fontWeight: 900, fontSize: 20, lineHeight: 30, textAlign: 'CENTER', textAutoResize: 'NONE', width: 40, height: 50, verticalAlign: 'MIDDLE' };
    const icon = (base: Document, parent: string, characters: string) => addLayer(base, 'TEXT', parent, { name: 'Icon', characters, ...look } as LayerPatch);
    // An icon in a button, shown by a card: its instance is two instances deep.
    const button = addLayer(doc, 'FRAME', page, { name: 'Button', width: 100, height: 60 } as LayerPatch);
    const inButton = icon(button.doc, button.id, 'chevron-down');
    const buttonMade = createComponent(inButton.doc, [button.id])!;
    const card = addLayer(buttonMade.doc, 'FRAME', page, { name: 'Card', width: 200, height: 100 } as LayerPatch);
    const inCard = createInstance(card.doc, buttonMade.id, { parentId: card.id, at: { x: 0, y: 0 } })!;
    const cardMade = createComponent(inCard.doc, [card.id])!;
    const used = createInstance(cardMade.doc, cardMade.id, { parentId: page, at: { x: 0, y: 300 } })!;
    doc = icon(used.doc, page, 'home').doc;
    const plain = icon(doc, page, 'home and away');
    doc = icon(plain.doc, page, 'no-such-icon').doc;
    // Instances get their layers.
    doc = restoreLayout({ ...doc, nodes: {} }, doc, approximateMeasurer);

    // The embedded font, as a `.fig` file with these icons leaves it.
    const file = iconFontFile({ family: 'Font Awesome 5 Free', weight: 900, italic: false, ascent: 950, descent: -200, icons: [['chevron-down', 0.5, 625], ['home', 0.8, 1125]].map(([text, size, advance]) => ({ text: text as string, advance: advance as number, commands: figGlyphCommands(square(size as number))! })) });
    const hash = await sha256Hex(file);
    doc = { ...doc, assets: { [hash]: { mimeType: 'font/ttf', width: 1, height: 1, name: 'icons.ttf', font: { family: 'Font Awesome 5 Free', weight: 900, italic: false, source: 'figma' } } } };
    const kept = new Map([[hash, { mimeType: 'font/ttf', bytes: file.slice().buffer }]]);
    let saved: Document | null = null;
    const storage = { loadAsset: async (key: string) => kept.get(key) ?? null, saveAsset: async (key: string, asset: { mimeType: string; bytes: ArrayBuffer }) => void kept.set(key, asset), save: async (next: { document: Document }) => void (saved = next.document) } as unknown as DocumentStorage;
    const { bytes } = await exportFigBytes(storage, doc);

    const canvas = (await readZip(bytes, env.inflateRaw)).find((entry) => entry.name === 'canvas.fig')!.bytes;
    const view = new DataView(canvas.buffer, canvas.byteOffset, canvas.byteLength);
    const first = view.getUint32(12, true);
    const message = compileSchema(decodeBinarySchema(new Uint8Array(zlib.inflateRawSync(canvas.subarray(16, 16 + first))))).decode('Message', new Uint8Array(zlib.inflateRawSync(canvas.subarray(20 + first))));
    const changes = message.nodeChanges as KiwiObject[];
    const drawn = changes.filter((change) => change.derivedTextData).map((change) => [(change.textData as KiwiObject).characters, change.derivedTextData as KiwiObject] as const);
    expect(drawn.map(([text]) => text).sort()).toEqual(['chevron-down', 'home']);
    // In the middle of its box and of its line: 27.5 px across (22.5 wide in 40), its own line of 23 px in one of 30.
    const home = drawn.find(([text]) => text === 'home')![1];
    expect(home.glyphs).toMatchObject([{ fontSize: 20, advance: 1.125, position: { x: 8.75, y: 32.5 } }]);
    expect(home.baselines).toMatchObject([{ lineY: 10, lineHeight: 30, width: 22.5 }]);
    expect(home.fontMetaData).toMatchObject([{ key: { family: 'Font Awesome 5 Free', style: 'Solid' }, fontWeight: 900 }]);
    // An outline is written once however many texts show it.
    expect(message.blobs).toHaveLength(2);
    const outer = changes.filter((change) => change.type === 'INSTANCE').map((change) => (change.derivedSymbolData as KiwiObject[]).map((entry) => ((entry.guidPath as KiwiObject).guids as KiwiObject[]).length));
    expect(outer.sort()).toEqual([[1], [2]]);

    // Opened again, the file has its icons, though the font is nowhere.
    await importFigBytes(storage, bytes, 'Icons.fig');
    const again = Object.entries(saved!.assets).filter(([, asset]) => asset.font);
    expect(again.map(([, asset]) => asset.font)).toEqual([{ family: 'Font Awesome 5 Free', weight: 900, italic: false, source: 'figma' }]);
    const opened = fontkit.create(new Uint8Array(kept.get(again[0]![0])!.bytes) as unknown as Buffer) as fontkitModule.Font;
    expect(['chevron-down', 'home'].map((text) => [opened.layout(text).glyphs.length, opened.layout(text).advanceWidth, opened.layout(text).glyphs[0]!.bbox.maxX])).toEqual([[1, 625, 500], [1, 1125, 800]]);
  });

  it('takes nothing from texts in other fonts', async () => {
    const doc = createDocument('Plain');
    const text = addLayer(doc, 'TEXT', getPages(doc)[0]!.id, { name: 'Icon', characters: 'home' });
    const bytes = await withDrawn((await writeFig(text.doc, {}, env)).bytes, (changes) => void (changes.find((change) => change.name === 'Icon')!.derivedTextData = glyphOf(0, 1)), [square(1)]);
    expect((await readFig(bytes, 'Plain', env)).iconFonts).toEqual([]);
  });
});
