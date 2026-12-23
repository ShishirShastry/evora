import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { approximateMeasurer, getChildIds, getPages, sha256Hex, slidesOf, writeZip, type Document, type FrameNode, type LayerNode, type TextNode } from './core';
import { FormatImportError } from './core/formats';
import { partName, readPptx, type PptxRead } from './core/formats/pptx/pptxRead';
import { inflateRaw } from './persistence/compression';

const env = { inflateRaw, sha256Hex, measurer: approximateMeasurer };
const open = (name: string): Promise<PptxRead> => readPptx(new Uint8Array(readFileSync(`fixtures/pptx/${name}.pptx`)), name, env);
const deckOf = (doc: Document): FrameNode[] => slidesOf(doc, getPages(doc)[0]?.id as string);
const inside = (doc: Document, id: string): LayerNode[] => getChildIds(doc, id).flatMap((child) => [doc.nodes[child] as LayerNode, ...inside(doc, child)]);
const textsOf = (doc: Document, slide: FrameNode | undefined): string[] => inside(doc, slide?.id as string).flatMap((node) => (node.type === 'TEXT' ? [node.characters] : []));
const rgb = (paint: unknown): number[] => Object.values((paint as { color: { r: number; g: number; b: number } }).color).map((value) => Math.round(value * 255));

describe.each(['python-pptx', 'libreoffice'])('a presentation made by %s', (name) => {
  it('opens with its slides, text, shapes, pictures and notes', async () => {
    const { doc, images, notConverted } = await open(name);
    const slides = deckOf(doc);
    expect(slides.map((slide) => [slide.name, slide.width, slide.height, slide.slideSkipped === true])).toEqual([
      ['Plan for autumn', 1920, 1440, false],
      ['Points', 1920, 1440, false],
      ['Shapes', 1920, 1440, false],
      ['Table and chart', 1920, 1440, false],
      ['Slide 5', 1920, 1440, true],
    ]);
    expect(slides[0]?.slideNotes).toBe('Say hello\nand smile');
    expect(textsOf(doc, slides[0])).toEqual(['Plan for autumn', 'A subtitle\nof two lines']);
    expect(rgb(slides[3]?.fills[0])).toEqual([230, 240, 255]);

    // The place, the size and the look of a title come from the layout and the master.
    const [title, body] = inside(doc, slides[1]?.id as string) as [TextNode, TextNode];
    expect(title).toMatchObject({ characters: 'Points', slidePart: 'Title', textAlign: 'CENTER', verticalAlign: 'MIDDLE', fontFamily: 'Calibri' });
    expect(title.fontSize).toBeCloseTo(117.33, 1);
    expect(title.y).toBeGreaterThan(60);
    expect(body).toMatchObject({ characters: 'First bold red\nDeeper\nSecond link', listType: 'BULLETED' });
    const bold = body.styleRanges.find((range) => range.start === 5);
    expect(bold).toMatchObject({ end: 15, fontWeight: 700 });
    expect(rgb(bold)).toEqual([200, 0, 0]);
    expect(body.styleRanges.find((range) => range.indentLevel === 1)).toMatchObject({ start: 15 });
    expect(body.styleRanges.find((range) => range.hyperlink)).toMatchObject({ start: 28, end: 33, hyperlink: 'https://example.com/' });

    const shapes = inside(doc, slides[2]?.id as string);
    const named = (label: string): LayerNode => shapes.find((node) => node.name.startsWith(label)) as LayerNode;
    expect(named('Rounded')).toMatchObject({ type: 'FRAME', x: 96 });
    // LibreOffice rounds to hundredths of a millimetre.
    expect(named('Rounded').width).toBeCloseTo(480, 0);
    expect(named('Chevron')).toMatchObject({ type: 'GROUP' });
    expect(named('Connector').type).toBe('LINE');
    expect(named('Freeform')).toMatchObject({ type: 'VECTOR' });
    expect(named('Freeform').width).toBeCloseTo(384, 0);
    const crop = (named('Picture').fills[0] as { crop: { x: number; width: number } }).crop;
    expect(crop.x).toBeCloseTo(0.25, 2);
    expect(crop.width).toBeCloseTo(0.5, 2);
    expect(Object.keys(images)).toHaveLength(1);

    // One palette, whose colours the shapes are tied to.
    expect(Object.values(doc.variableCollections).map((each) => each.name)).toEqual(['Theme colours: Office']);
    const accent = doc.variables[named('Rounded').boundVariables['fills.0'] as string];
    expect(accent?.name).toBe('Accent 2');

    expect(textsOf(doc, slides[3])).toEqual(['Table and chart', '0.0', '0.1', '0.2', '1.0', '1.1', '1.2', '2.0', '2.1', '2.2']);
    expect(rgb(inside(doc, slides[3]?.id as string).find((node) => node.name === 'Row 2, column 1')?.fills[0])[0]).toSatisfy((red: number) => Math.abs(red - 208) <= 1);
    expect(notConverted).toEqual(['Charts (an empty box is in the place of each): 1']);
  });
});

// ------------------------------------------------------------- hostile files

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const rels = (...list: [string, string, string, string?][]): string => `<Relationships>${list.map(([id, type, target, mode]) => `<Relationship Id="${id}" Type="x/${type}" Target="${target}"${mode ? ` TargetMode="${mode}"` : ''}/>`).join('')}</Relationships>`;
const box = (text: string, more = ''): string => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Box">${more}</p:cNvPr><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="1000000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
const slideXml = (shapes: string, before = ''): string => `<?xml version="1.0"?>${before}<p:sld ${NS}><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`;

/** A small presentation of slides that all have one layout. */
function deck(slides: readonly string[], parts: Record<string, string | Uint8Array> = {}, slideRels = rels(['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'])): Uint8Array {
  const all: Record<string, string | Uint8Array> = {
    '_rels/.rels': rels(['rId1', 'officeDocument', 'ppt/presentation.xml']),
    'ppt/presentation.xml': `<p:presentation ${NS}><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels(...slides.map((_, i): [string, string, string] => [`rId${i + 1}`, 'slide', `slides/slide${i + 1}.xml`])),
    ...Object.fromEntries(slides.flatMap((xml, i) => [[`ppt/slides/slide${i + 1}.xml`, xml], [`ppt/slides/_rels/slide${i + 1}.xml.rels`, slideRels]])),
    ...parts,
  };
  return writeZip(Object.entries(all).map(([name, content]) => ({ name, bytes: typeof content === 'string' ? bytesOf(content) : content })));
}

describe('a presentation nobody should trust', () => {
  it('does not follow entities, linked files or paths out of the archive', async () => {
    const entity = '<!DOCTYPE p [<!ENTITY a "AAAAAAAAAA"><!ENTITY b "&a;&a;&a;&a;"><!ENTITY x SYSTEM "file:///etc/passwd">]>';
    const pictures = ['rId2', 'rId3', 'rId4'].map((id) => `<p:pic><p:nvPicPr><p:cNvPr id="9" name="P"/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100000" cy="100000"/></a:xfrm></p:spPr></p:pic>`).join('');
    const { doc, images, notConverted } = await readPptx(
      deck([slideXml(box('[&x;|&b;]', '<a:hlinkClick r:id="rId5"/>') + pictures, entity)], { '../../evil.png': 'x', '/etc/passwd': 'root' }, rels(['rId2', 'image', 'file:///etc/passwd', 'External'], ['rId3', 'image', '../../../../../../etc/passwd'], ['rId4', 'image', 'https://example.com/spy.png', 'External'], ['rId5', 'hyperlink', 'javascript:alert(1)', 'External'])),
      'x',
      env,
    );
    const [text] = inside(doc, deckOf(doc)[0]?.id as string).filter((node): node is TextNode => node.type === 'TEXT');
    expect(text?.characters).toBe('[&x;|&b;]');
    expect(text?.reactions).toEqual([]);
    expect(images).toEqual({});
    expect(JSON.stringify(doc)).not.toMatch(/javascript:|spy\.png|passwd/);
    expect(notConverted.join('\n')).toContain('Pictures that are only linked to, not in the file: 2');
    expect(partName('ppt/slides/slide1.xml', '..\\..\\../%2e%2e/../x/../secret')).toBe('secret');
  });

  it('unpacks nothing but what it reads, and stops a part that is too large', async () => {
    const asked: string[] = [];
    const bomb = deck([slideXml(box('Hello'))], { 'ppt/media/video1.mp4': 'video', 'ppt/vbaProject.bin': 'macro' });
    const { notConverted, doc } = await readPptx(bomb, 'x', { ...env, inflateRaw: (bytes, limit) => (asked.push('x'), inflateRaw(bytes, limit)) });
    expect(textsOf(doc, deckOf(doc)[0])).toEqual(['Hello']);
    expect(asked).toEqual([]);
    expect(notConverted).toEqual(['Macros: 1']);
    await expect(readPptx(deck([slideXml('')], { 'ppt/presentation.xml': new Uint8Array(64 * 2 ** 20 + 1).fill(32) }), 'x', env)).rejects.toThrow(/more text in it than is read/);
  });

  it('says so when it is no presentation, or a locked one', async () => {
    await expect(readPptx(Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 1, 2), 'x', env)).rejects.toThrow(/password/);
    await expect(readPptx(bytesOf('hello'), 'x', env)).rejects.toThrow(FormatImportError);
    await expect(readPptx(writeZip([{ name: 'a.xml', bytes: bytesOf('<a/>') }]), 'x', env)).rejects.toThrow(/no presentation/);
    await expect(readPptx(deck([]), 'x', env)).rejects.toThrow(/no slides/);
  });

  it('gets over groups in groups, elements in elements, damaged slides and numbers that are none', async () => {
    const nested = (count: number, inner: string): string => '<p:grpSp><p:grpSpPr/>'.repeat(count) + inner + '</p:grpSp>'.repeat(count);
    const { doc, notConverted } = await readPptx(
      deck([slideXml(nested(20_000, box('Deep'))), slideXml(`${'<a:x>'.repeat(50_000)}${'</a:x>'.repeat(50_000)}${box('Odd').replace('cx="1000000"', 'cx="NaN"').replace('x="0"', 'x="1e999"')}`), '<p:sld><broken', slideXml(box('Last'))]),
      'x',
      env,
    );
    expect(deckOf(doc)).toHaveLength(4);
    expect(textsOf(doc, deckOf(doc)[3])).toEqual(['Last']);
    for (const node of Object.values(doc.nodes)) if (node.type !== 'PAGE') expect([node.x, node.y, node.width, node.height].every(Number.isFinite)).toBe(true);
    expect(notConverted.join('\n')).toMatch(/Groups inside more than 30 others: 1[\s\S]*Damaged parts of the file: 1/);
  });

  it('does not write a large layout into every slide without end', async () => {
    const layout = `<p:sldLayout ${NS}><p:cSld><p:spTree>${box('x'.repeat(200_000)).repeat(20)}</p:spTree></p:cSld></p:sldLayout>`;
    const { doc, notConverted } = await readPptx(deck(Array.from({ length: 200 }, () => slideXml(box('Own'))), { 'ppt/slideLayouts/slideLayout1.xml': layout }), 'x', env);
    const characters = Object.values(doc.nodes).reduce((sum, node) => sum + (node.type === 'TEXT' ? node.characters.length : 0), 0);
    expect(characters).toBeLessThan(21_000_000);
    expect(notConverted.join('\n')).toContain('Boxes of text beyond what is read of one file');
  });

  it('does not draw a diagram inside itself', async () => {
    const frame = '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="D"/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="100000" cy="100000"/></p:xfrm><a:graphic><a:graphicData uri="diagram"><a:relIds r:dm="rId2"/></a:graphicData></a:graphic></p:graphicFrame>';
    const own = rels(['rId2', 'diagramData', '../diagrams/data1.xml'], ['rId3', 'diagramDrawing', '../diagrams/drawing1.xml']);
    const { doc, notConverted } = await readPptx(
      deck([slideXml(frame)], { 'ppt/diagrams/data1.xml': '<d><extLst><ext><dataModelExt relId="rId3"/></ext></extLst></d>', 'ppt/diagrams/drawing1.xml': `<d ${NS}><spTree>${box('In it')}${frame.repeat(3)}</spTree></d>`, 'ppt/diagrams/_rels/drawing1.xml.rels': own }, own),
      'x',
      env,
    );
    expect(textsOf(doc, deckOf(doc)[0])).toEqual(['In it']);
    expect(notConverted.join('\n')).toContain('SmartArt');
  });
});
