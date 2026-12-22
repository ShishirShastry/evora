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
  sha256Hex,
  writeFig,
  type FigEnvironment,
  type KiwiObject,
  type LayerPatch,
  type TextNode,
} from './core';
import { iconFontFile } from './persistence/fig';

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

  it('takes nothing from texts in other fonts', async () => {
    const doc = createDocument('Plain');
    const text = addLayer(doc, 'TEXT', getPages(doc)[0]!.id, { name: 'Icon', characters: 'home' });
    const bytes = await withDrawn((await writeFig(text.doc, {}, env)).bytes, (changes) => void (changes.find((change) => change.name === 'Icon')!.derivedTextData = glyphOf(0, 1)), [square(1)]);
    expect((await readFig(bytes, 'Plain', env)).iconFonts).toEqual([]);
  });
});
