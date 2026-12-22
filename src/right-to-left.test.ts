import { beforeAll, describe, expect, it } from 'vitest';
import { addLayer, approximateMeasurer, createDocument, displayText, getPages, languageFromTyped, languageName, layoutText, patchNodes, readLanguage, repairDocument, solidPaint, styleTextRange, type Document, type NodeId, type TextLine, type TextNode } from './core';
import { bidiClass, detectDirection, embeddingLevels, hasRightToLeft, lineLevels, visualOrder } from './core/text/bidi';
import { lettersAlone } from './core/text/cursive';
import { openTypeLanguage } from './core/text/language';
import { glyphEdges } from './core/text/textOnPath';
import { attachTextToPath } from './core/ops/textPath';
import { cssFor } from './core/dev/code';
import { clearFontData, ensureFontEngine, fontFor, registerFontBytes } from './engine/text/fontData';
import { shapeWith } from './engine/text/shaping';
import { exportShaper, subsetFont, writtenAsText } from './engine/export/fontExport';
import { exportPdf, writableAsPdfText } from './engine/export/pdf';
import { exportSvg } from './engine/export/svg';
import { buildVectorScene } from './engine/export/vector';

/** Right-to-left and mixed text: the order it is seen in, exports, text on a path, and the language of a layer. */

const { readFileSync } = (await import('node:fs' as string)) as { readFileSync(path: string): Uint8Array };
const read = (path: string): Uint8Array => new Uint8Array(readFileSync(path));

function text(characters: string, props: Partial<TextNode> = {}): { doc: Document; id: NodeId; node: TextNode } {
  const doc = createDocument('Text');
  const out = addLayer(doc, 'TEXT', (getPages(doc)[0] as { id: NodeId }).id, { x: 0, y: 0, characters, fontSize: 20, fills: [solidPaint({ r: 0, g: 0, b: 0 })], ...props } as never);
  return { doc: out.doc, id: out.id, node: out.doc.nodes[out.id] as TextNode };
}
const linesOf = (node: TextNode): TextLine[] => layoutText(node, approximateMeasurer).lines;
/** A line as it is seen: its runs from left to right. */
const seen = (line: TextLine | undefined): string[] => [...(line?.runs ?? [])].sort((a, b) => a.x - b.x).map((run) => run.text);

/** Letters stand for classes: capitals are Hebrew, the rest is itself. */
const hebrew = (sample: string): string => sample.replace(/[A-Z]/g, (letter) => String.fromCharCode(0x5d0 + letter.charCodeAt(0) - 65));
/** The characters of a line in the order they are seen in, with Hebrew written as capitals again. */
function visual(sample: string, direction: 'ltr' | 'rtl'): string {
  const line = hebrew(sample);
  return visualOrder([...lineLevels(line, embeddingLevels(line, direction), direction)])
    .map((i) => sample[i])
    .join('');
}

describe('the bidirectional algorithm', () => {
  it('knows the classes of characters', () => {
    const classes = (sample: string): string[] => [...sample].map((char) => bidiClass(char.codePointAt(0) as number));
    expect(classes('aא1٣+$, (')).toEqual(['L', 'R', 'EN', 'AN', 'ES', 'ET', 'CS', 'WS', 'ON']);
    expect(classes('ب\u064b\u200f\u200d۴،؛')).toEqual(['AL', 'NSM', 'R', 'BN', 'EN', 'CS', 'AL']);
  });

  it('puts mixed lines in the order they are seen in', () => {
    expect(visual('car is THE CAR in arabic', 'ltr')).toBe('car is RAC EHT in arabic');
    expect(visual('ABC def GHI', 'rtl')).toBe('IHG def CBA');
    // Numbers keep their order, and a sentence's end is at its left.
    expect(visual('ABC 12.5% DE!', 'rtl')).toBe('!ED 12.5% CBA');
    // Brackets go with what is in them when that is the paragraph's way, and with what is before them otherwise.
    expect(visual('ab (CD) ef', 'ltr')).toBe('ab (DC) ef');
    expect(visual('AB (cd) EF', 'rtl')).toBe('FE )cd( BA');
    // A phone number beside Hebrew, and a tab, which goes the paragraph's way.
    expect(visual('AB\t12', 'ltr')).toBe('BA\t12');
  });

  it('heeds marks, embeddings, overrides and isolates', () => {
    expect([...embeddingLevels('a\u202eb\u202cc', 'ltr')]).toEqual([0, 0, 1, 1, 0]);
    expect([...embeddingLevels(hebrew('a\u2067B1\u2069c'), 'ltr')]).toEqual([0, 0, 1, 2, 0, 0]);
    expect([...embeddingLevels(hebrew('a\u2068B\u2069'), 'ltr')]).toEqual([0, 0, 1, 0]);
    // A closing mark with nothing open changes nothing.
    expect([...embeddingLevels('a\u202c\u2069b', 'ltr')]).toEqual([0, 0, 0, 0]);
  });

  it('gives both halves of a surrogate pair one level', () => {
    expect([...embeddingLevels('א😀ב', 'rtl')]).toEqual([1, 1, 1, 1]);
  });

  it('finds a paragraph’s direction and skips plain text', () => {
    expect(detectDirection('12 שלום a')).toBe('rtl');
    expect(detectDirection('\u2067שלום\u2069 a')).toBe('ltr');
    expect(hasRightToLeft('plain “text” 12')).toBe(false);
    expect(hasRightToLeft('say שלום')).toBe(true);
  });
});

describe('laying out mixed lines', () => {
  it('leaves left-to-right lines as they were', () => {
    const line = linesOf(text('Hello world').node)[0];
    expect(line?.runs).toHaveLength(1);
    expect(line?.runs[0]).not.toHaveProperty('direction');
  });

  it('places the stretches of a line in the order they are seen, side by side', () => {
    const line = linesOf(text('שלום Evora עולם').node)[0] as TextLine;
    expect(line.text).toBe('שלום Evora עולם');
    expect(seen(line)).toEqual([' עולם', 'Evora', 'שלום ']);
    expect(line.runs.map((run) => run.direction)).toEqual(['rtl', 'ltr', 'rtl']);
    let x = line.x;
    for (const run of [...line.runs].sort((a, b) => a.x - b.x)) {
      expect(run.x).toBeCloseTo(x);
      x += run.width;
    }
    expect(x - line.x).toBeCloseTo(line.width);
    expect(seen(linesOf(text('see שלום עולם now').node)[0])).toEqual(['see ', 'שלום עולם', ' now']);
  });

  it('cuts at styles as well', () => {
    const { doc, id } = text('שלום abc');
    const node = styleTextRange(doc, id, 2, 6, { fontWeight: 700 }).nodes[id] as TextNode;
    expect(seen(linesOf(node)[0])).toEqual(['a', 'bc', 'ום ', 'של']);
  });

  it('orders every wrapped line by itself, and justified lines fill the width', () => {
    const { node } = text('שלום לכולם this is a text עם מילים בעברית', { textAutoResize: 'HEIGHT', width: 130, textAlign: 'JUSTIFIED' });
    const lines = linesOf(node);
    expect(lines.length).toBeGreaterThan(2);
    for (const line of lines.slice(0, -1)) {
      expect(Math.min(...line.runs.map((run) => run.x))).toBeCloseTo(0);
      expect(Math.max(...line.runs.map((run) => run.x + run.width))).toBeCloseTo(130);
    }
    const last = lines[lines.length - 1] as TextLine;
    expect(last.x + last.width).toBeCloseTo(130);
  });

  it('puts the ellipsis of a cut line at its left end', () => {
    const { node } = text('שלום לכולם וברוכים הבאים', { textAutoResize: 'NONE', width: 100, height: 24, maxLines: 1, textTruncation: 'ENDING' });
    const line = linesOf(node)[0] as TextLine;
    expect(line.runs).toHaveLength(1);
    expect(line.runs[0]).toMatchObject({ direction: 'rtl' });
    expect(line.text.endsWith('…')).toBe(true);
  });
});

describe('exports of right-to-left text', () => {
  beforeAll(async () => {
    await ensureFontEngine();
    clearFontData();
    registerFontBytes('Noto Sans Arabic', 400, false, read('e2e/fixtures/fonts/noto-sans-arabic-arabic-400-normal.woff2'));
    registerFontBytes('Inter', 400, false, read('node_modules/@fontsource/inter/files/inter-latin-400-normal.woff2'));
  });
  const arabic = { fontFamily: 'Noto Sans Arabic' };
  const sceneOf = (doc: Document, id: NodeId) => buildVectorScene(doc, [id], { measurer: approximateMeasurer, origin: { x: 0, y: 0 } });
  const svg = (characters: string, props: Partial<TextNode> = {}, options = {}): string => {
    const { doc, id } = text(characters, props);
    return exportSvg(sceneOf(doc, id), { width: 300, height: 60, ...options }).svg;
  };
  const pdf = async (doc: Document, id: NodeId): Promise<string> =>
    new TextDecoder('latin1').decode((await exportPdf([{ width: 300, height: 60, scene: sceneOf(doc, id) }], { measurer: approximateMeasurer, shape: exportShaper, subset: (font, glyphs, family) => subsetFont(font, glyphs, family) })).bytes);

  it('shapes a run the way it runs, with its brackets turned', () => {
    const font = fontFor('Inter', 400, false, '(')!;
    const style = { fontFamily: 'Inter', fontSize: 20, fontWeight: 400, italic: false, letterSpacing: 0 };
    const id = (char: string): number => font.glyphForCodePoint(char.charCodeAt(0)).id;
    expect(shapeWith(font, '(a', style, 'rtl').glyphs.map((glyph) => glyph.id)).toEqual([id('a'), id(')')]);
    expect(shapeWith(font, '(a', style, 'ltr').glyphs.map((glyph) => glyph.id)).toEqual([id('('), id('a')]);
  });

  it('writes SVG text at its left edge, or from its right edge with its direction where it needs one', () => {
    expect(svg('שלום')).toMatch(/<tspan x="0" [^>]*>שלום</);
    expect(svg('שלום')).not.toContain('direction=');
    const marked = svg('שלום!');
    expect(marked).toMatch(/<tspan x="50" [^>]*direction="rtl" unicode-bidi="embed"/);
  });

  it('outlines joined letters in SVGs with embedded fonts, whose glyphs would come out unjoined', () => {
    const out = svg('مرحبا', arabic, { textMode: 'EMBED', shape: exportShaper });
    expect(out).toContain('<path d="M');
    expect(out).not.toContain('<tspan');
  });

  it('does not write a PDF text as text when a run of it would lose characters', async () => {
    // The Arabic font has no ellipsis, and the whole run was once lost with it.
    const whole = text('مرحبا بالعالم', arabic).node;
    expect(writtenAsText(whole, approximateMeasurer, writableAsPdfText)).toBe(true);
    const cut = text('مرحبا بالعالم وأهلا', { ...arabic, textAutoResize: 'NONE', width: 100, height: 24, maxLines: 1, textTruncation: 'ENDING' }).node;
    expect(writtenAsText(cut, approximateMeasurer, writableAsPdfText)).toBe(false);
    // English beside it can be in another font.
    expect(writtenAsText(text('مرحبا hello', arabic).node, approximateMeasurer, writableAsPdfText)).toBe(true);
  });

  it('writes text on a path along the path in a PDF with the real font', async () => {
    const { doc, id } = text('Path', { fontFamily: 'Inter' });
    const page = (getPages(doc)[0] as { id: NodeId }).id;
    const path = addLayer(doc, 'VECTOR', page, { x: 0, y: 0, width: 10, height: 200, network: { vertices: [{ x: 0, y: 0 }, { x: 10, y: 200 }], segments: [{ start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }] } } as never);
    const on = attachTextToPath(path.doc, id, path.id) ?? path.doc;
    expect((on.nodes[id] as TextNode).textPath).toBeTruthy();
    const placed = [...(await pdf(on, id)).matchAll(/([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) [-\d.]+ [-\d.]+ Tm </g)];
    expect(placed).toHaveLength(4);
    // Turned almost a quarter: the path runs down.
    for (const match of placed) expect(Math.abs(Number(match[2]))).toBeGreaterThan(0.9);
    expect(await pdf(doc, id)).toMatch(/1 0 0 -1 [-\d.]+ [-\d.]+ Tm </);
  });
});

describe('letters one at a time', () => {
  it('keeps the form a letter has in its word', () => {
    const J = '\u200d';
    expect(lettersAlone('مرحبا').map((item) => item.shown)).toEqual([`م${J}`, `${J}ر`, `ح${J}`, `${J}ب${J}`, `${J}ا`]);
    // Lam and alef are one, and Hebrew does not join.
    expect(lettersAlone('سلام').map((item) => item.shown)).toEqual([`س${J}`, `${J}لا`, 'م']);
    expect(lettersAlone('שלו').map((item) => item.shown)).toEqual(['ש', 'ל', 'ו']);
  });

  it('starts a right-to-left run from its right edge', () => {
    const edges = glyphEdges('אבג', 10, (prefix) => prefix.length * 5, 'rtl');
    expect(edges.map((edge) => [edge.char, edge.x, edge.advance])).toEqual([['א', 20, 5], ['ב', 15, 5], ['ג', 10, 5]]);
  });
});

describe('the language of a text layer', () => {
  it('is read as a tag or a name', () => {
    expect(readLanguage('PT_br')).toBe('pt-BR');
    expect(readLanguage('not a tag')).toBeUndefined();
    expect(readLanguage('')).toBeUndefined();
    expect(languageFromTyped('arabic')).toBe('ar');
    expect(languageFromTyped('he-il')).toBe('he-IL');
    expect(languageFromTyped('Klingon')).toBeNull();
    expect(openTypeLanguage('ur-PK')).toBe('URD');
    expect(openTypeLanguage('zh-Hant')).toBe('ZHT');
    expect(openTypeLanguage(undefined)).toBeNull();
  });

  it('is named, and may be typed, in the language of the interface', () => {
    expect(languageName('he')).toBe('Hebrew');
    expect(languageName('he', 'de')).toBe('Hebräisch');
    expect(languageFromTyped('hebräisch', 'de')).toBe('he');
    expect(languageFromTyped('Hebrew', 'de')).toBe('he');
    expect(languageName('he-IL', 'de')).toBe('he-IL');
  });

  it('is kept in files, and dropped when it is not a language', () => {
    const { doc, id } = text('مرحبا', { language: 'ar' });
    expect((repairDocument(JSON.parse(JSON.stringify(doc))).doc.nodes[id] as TextNode).language).toBe('ar');
    const wrong = patchNodes(doc, { [id]: { language: '<b>' } });
    expect((repairDocument(JSON.parse(JSON.stringify(wrong))).doc.nodes[id] as TextNode).language).toBeUndefined();
  });

  it('decides capitals, and reaches the runs, SVG and CSS', () => {
    expect(displayText({ characters: 'istanbul', textCase: 'UPPER', language: 'tr' })).toBe('İSTANBUL');
    expect(displayText({ characters: 'istanbul', textCase: 'UPPER', language: '' })).toBe('ISTANBUL');
    const { doc, id, node } = text('مرحبا', { language: 'ar' });
    expect(linesOf(node)[0]?.runs[0]?.style.language).toBe('ar');
    expect(linesOf(text('hi', { language: '' }).node)[0]?.runs[0]?.style).not.toHaveProperty('language');
    expect(exportSvg(buildVectorScene(doc, [id], { measurer: approximateMeasurer, origin: { x: 0, y: 0 } }), { width: 100, height: 30 }).svg).toContain('xml:lang="ar"');
    const css = cssFor(doc, id);
    expect(css).toContain('direction: rtl');
    expect(css).toContain('text-align: left');
  });
});
