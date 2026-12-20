import { describe, expect, it } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  createDocument,
  getPages,
  graphemes,
  isLinkText,
  layoutText,
  listMarker,
  normalizeHyperlink,
  paragraphDirection,
  repairDocument,
  replaceText,
  resolveLineHeight,
  safeHyperlink,
  setTextStyle,
  styleTextRange,
  stylesBetween,
  type Document,
  type LayerPatch,
  type NodeId,
  type TextNode,
} from './core';
import { exportPdf } from './engine/export/pdf';
import { exportSvg } from './engine/export/svg';
import { buildVectorScene } from './engine/export/vector';
import { getRenderBounds } from './engine/render/scene';

const m = approximateMeasurer;

function text(props: LayerPatch): { doc: Document; id: NodeId; node: TextNode } {
  const doc = createDocument('Type');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const out = addLayer(doc, 'TEXT', pageId, { fontSize: 20, ...props });
  return { doc: out.doc, id: out.id, node: out.doc.nodes[out.id] as TextNode };
}
const nodeOf = (doc: Document, id: NodeId): TextNode => doc.nodes[id] as TextNode;

describe('line height and letter spacing in % and per range', () => {
  it('resolves a percentage of the font size, on the layer and per character size', () => {
    const { node } = text({ characters: 'ab', lineHeightPercent: 150, letterSpacingPercent: 10 });
    expect(resolveLineHeight(node)).toBe(30);
    const layout = layoutText(node, m);
    expect(layout.lines[0]?.height).toBe(30);
    // 2 characters × (10 + 2) px.
    expect(layout.width).toBe(24);
  });

  it('lets a range have its own line height; the line is as tall as its tallest', () => {
    const { doc, id } = text({ characters: 'one two', lineHeight: 20 });
    const styled = styleTextRange(doc, id, 4, 7, { lineHeight: 50 });
    expect(layoutText(nodeOf(styled, id), m).lines[0]?.height).toBe(50);
    const pct = styleTextRange(doc, id, 0, 3, { lineHeightPercent: 200 });
    expect(layoutText(nodeOf(pct, id), m).lines[0]?.height).toBe(40);
  });

  it('a layer value in px takes away a percentage, on the layer and its ranges', () => {
    const { doc, id } = text({ characters: 'abc', letterSpacingPercent: 10 });
    const ranged = styleTextRange(doc, id, 0, 1, { letterSpacingPercent: 50 });
    const set = setTextStyle(ranged, [id], { letterSpacing: 3 });
    expect(nodeOf(set, id).letterSpacingPercent).toBeUndefined();
    expect(nodeOf(set, id).styleRanges).toEqual([]);
    expect(stylesBetween(nodeOf(set, id), 0, 3)[0]?.letterSpacing).toBe(3);
  });

  it('keeps the new fields through repair and drops bad values', () => {
    const { doc, id } = text({ characters: 'hello', lineHeightPercent: 120, paragraphIndent: 12, listSpacing: 4, textWrap: 'BALANCE', leadingTrim: 'CAP_HEIGHT', direction: 'RTL', hangingPunctuation: true, textDecorationStyle: 'WAVY' });
    const linked = styleTextRange(doc, id, 0, 5, { hyperlink: 'https://evora.app', indentLevel: 2, listType: 'NUMBERED' });
    const raw = JSON.parse(JSON.stringify(linked)) as { nodes: Record<string, Record<string, unknown>> };
    expect(repairDocument(raw).doc).toEqual(linked);
    const bad = JSON.parse(JSON.stringify(linked)) as { nodes: Record<string, Record<string, unknown>> };
    const layer = bad.nodes[id] as Record<string, unknown>;
    layer.textWrap = 'SIDEWAYS';
    layer.lineHeightPercent = 'x';
    (layer.styleRanges as Record<string, unknown>[])[0] = { start: 0, end: 5, hyperlink: 'javascript:alert(1)', indentLevel: 99 };
    const fixed = repairDocument(bad).doc.nodes[id] as TextNode;
    expect(fixed.textWrap).toBeUndefined();
    expect(fixed.lineHeightPercent).toBeUndefined();
    expect(fixed.styleRanges).toEqual([{ start: 0, end: 5, indentLevel: 4 }]);
  });
});

describe('links in text', () => {
  it('accepts web, mail and phone links and layer links; refuses scripts', () => {
    expect(safeHyperlink('https://a.b/c')).toBe('https://a.b/c');
    expect(safeHyperlink('mailto:x@y.z')).toBe('mailto:x@y.z');
    expect(safeHyperlink('tel:+911234')).toBe('tel:+911234');
    expect(safeHyperlink('#12:3')).toBe('#12:3');
    expect(safeHyperlink('javascript:alert(1)')).toBeUndefined();
    expect(normalizeHyperlink('evora.app/docs')).toBe('https://evora.app/docs');
    expect(normalizeHyperlink('me@evora.app')).toBe('mailto:me@evora.app');
    expect(normalizeHyperlink('not a link')).toBeNull();
    expect(isLinkText(' https://x.y ')).toBe(true);
    expect(isLinkText('see https://x.y')).toBe(false);
  });

  it('typing after a link does not extend it, typing inside does', () => {
    const { doc, id } = text({ characters: 'go here' });
    const linked = styleTextRange(doc, id, 3, 7, { hyperlink: 'https://x.y' });
    const after = replaceText(linked, id, 7, 7, '!');
    expect(nodeOf(after, id).styleRanges).toEqual([{ start: 3, end: 7, hyperlink: 'https://x.y' }]);
    const inside = replaceText(linked, id, 5, 5, 'e');
    expect(nodeOf(inside, id).styleRanges).toEqual([{ start: 3, end: 8, hyperlink: 'https://x.y' }]);
  });

  it('writes links into SVG and as clickable areas in PDF', async () => {
    const { doc, id } = text({ characters: 'go here', x: 10, y: 10 });
    const linked = styleTextRange(doc, id, 3, 7, { hyperlink: 'https://x.y/a?b=1&c=2', textDecoration: 'UNDERLINE', textDecorationStyle: 'WAVY' });
    const bounds = getRenderBounds(linked, id);
    const scene = buildVectorScene(linked, [id], { measurer: m, origin: { x: bounds.x, y: bounds.y } });
    const { svg } = exportSvg(scene, { width: bounds.width, height: bounds.height });
    expect(svg).toContain('<a href="https://x.y/a?b=1&amp;c=2"><tspan');
    expect(svg).toContain('text-decoration-style:wavy');
    const { bytes } = await exportPdf([{ width: bounds.width, height: bounds.height, scene }], { measurer: m });
    const all = new TextDecoder('latin1').decode(bytes);
    expect(all).toContain('/Subtype /Link');
    expect(all).toContain('/URI (https://x.y/a?b=1&c=2)');
    expect(all).toMatch(/\/Annots \[\d+ 0 R\]/);
  });
});

describe('paragraph lists, nesting and indents', () => {
  it('cycles markers by level', () => {
    expect([listMarker('BULLETED', 0, 1), listMarker('BULLETED', 1, 1), listMarker('BULLETED', 2, 1)]).toEqual(['•', '◦', '▪']);
    expect([listMarker('NUMBERED', 0, 3), listMarker('NUMBERED', 1, 2), listMarker('NUMBERED', 2, 4), listMarker('NUMBERED', 1, 28)]).toEqual(['3.', 'b.', 'iv.', 'ab.']);
  });

  it('gives each paragraph its own list type and level from its first character', () => {
    const { doc, id } = text({ characters: 'Intro\nA\nB\nC\nEnd', textAutoResize: 'HEIGHT', width: 400 });
    let next = styleTextRange(doc, id, 6, 12, { listType: 'NUMBERED' });
    next = styleTextRange(next, id, 8, 10, { indentLevel: 1 });
    const layout = layoutText(nodeOf(next, id), m);
    expect(layout.lines.map((line) => line.marker?.text ?? null)).toEqual([null, '1.', 'a.', '2.', null]);
    const [intro, a, b] = layout.lines;
    expect(intro?.x).toBe(0);
    expect((b?.x ?? 0) - (a?.x ?? 0)).toBe(30);
  });

  it('applies list spacing between items and paragraph spacing elsewhere', () => {
    const { node } = text({ characters: 'a\nb\nc', listType: 'BULLETED', paragraphSpacing: 10, listSpacing: 2 });
    const tops = layoutText(node, m).lines.map((line) => line.top);
    expect(tops).toEqual([0, 26, 52]);
  });

  it('indents the first line of each paragraph and hangs opening punctuation', () => {
    const { node } = text({ characters: 'one two three four', paragraphIndent: 20, textAutoResize: 'HEIGHT', width: 100 });
    const lines = layoutText(node, m).lines;
    expect(lines[0]?.x).toBe(20);
    expect(lines[1]?.x).toBe(0);
    const hung = text({ characters: '"quoted"', hangingPunctuation: true }).node;
    expect(layoutText(hung, m).lines[0]?.x).toBe(-10);
  });
});

describe('wrapping, trim and scripts', () => {
  it('balances lines and avoids a lone last word', () => {
    const base = { characters: 'aaaa bbbb cccc dddd eeee', textAutoResize: 'HEIGHT' as const, width: 200 };
    const auto = layoutText(text(base).node, m).lines.map((line) => line.text);
    expect(auto).toEqual(['aaaa bbbb cccc dddd', 'eeee']);
    const balanced = layoutText(text({ ...base, textWrap: 'BALANCE' }).node, m).lines.map((line) => line.text);
    expect(balanced).toEqual(['aaaa bbbb cccc', 'dddd eeee']);
    const pretty = layoutText(text({ ...base, textWrap: 'PRETTY' }).node, m).lines.map((line) => line.text);
    expect(pretty).toEqual(['aaaa bbbb cccc', 'dddd eeee']);
  });

  it('trims the box to cap height and baseline', () => {
    const { node } = text({ characters: 'Hi', leadingTrim: 'CAP_HEIGHT' });
    const layout = layoutText(node, m);
    // Ascent 16 + gap 2: baseline 18; cap height 14.
    expect(layout.height).toBe(14);
    expect(layout.lines[0]?.baseline).toBe(14);
  });

  it('never breaks inside an emoji sequence or a conjunct, and breaks CJK between characters', () => {
    expect(graphemes('👨‍👩‍👧क्षa')).toEqual(['👨‍👩‍👧', 'क्ष', 'a']);
    const emoji = text({ characters: '👨‍👩‍👧👨‍👩‍👧', textAutoResize: 'HEIGHT', width: 15 }).node;
    for (const line of layoutText(emoji, m).lines) expect(line.text).toBe('👨‍👩‍👧');
    const cjk = text({ characters: '日本語の文章。', textAutoResize: 'HEIGHT', width: 30 }).node;
    const lines = layoutText(cjk, m).lines.map((line) => line.text);
    expect(lines.length).toBeGreaterThan(1);
    // The full stop never starts a line.
    for (const line of lines) expect(line.startsWith('。')).toBe(false);
  });

  it('detects right-to-left paragraphs and places their runs from the right', () => {
    expect(paragraphDirection('שלום world')).toBe('rtl');
    expect(paragraphDirection('hello שלום')).toBe('ltr');
    expect(paragraphDirection('hello', 'RTL')).toBe('rtl');
    const { doc, id } = text({ characters: 'مرحبا بك', textAlign: 'RIGHT' });
    const styled = styleTextRange(doc, id, 0, 5, { fontWeight: 700 });
    const line = layoutText(nodeOf(styled, id), m).lines[0];
    expect(line?.direction).toBe('rtl');
    // The first word (logically) is drawn rightmost.
    expect((line?.runs[0]?.x ?? 0) > (line?.runs[1]?.x ?? 0)).toBe(true);
  });
});

describe('paragraph commands', () => {
  it('finds the paragraphs a selection touches', async () => {
    const { paragraphSpan, paragraphStarts } = await import('./core');
    expect(paragraphSpan('ab\ncd\nef', 4, 4)).toEqual({ start: 3, end: 6 });
    expect(paragraphSpan('ab\ncd\nef', 1, 4)).toEqual({ start: 0, end: 6 });
    expect(paragraphStarts('ab\ncd\nef', 1, 7)).toEqual([0, 3, 6]);
  });

  it('toggles lists and nests paragraphs; Enter continues the list', async () => {
    const { toggleParagraphList, nestParagraphs, paragraphStyleAt } = await import('./core');
    const { doc, id } = text({ characters: 'a\nb' });
    let next = toggleParagraphList(doc, id, 0, 0, 'BULLETED');
    expect(paragraphStyleAt(nodeOf(next, id), 0).listType).toBe('BULLETED');
    expect(paragraphStyleAt(nodeOf(next, id), 2).listType).toBe('NONE');
    next = nestParagraphs(next, id, 0, 3, 1);
    expect(paragraphStyleAt(nodeOf(next, id), 2).indentLevel).toBe(1);
    next = nestParagraphs(next, id, 0, 3, -1);
    expect(paragraphStyleAt(nodeOf(next, id), 0).indentLevel).toBe(0);
    next = toggleParagraphList(next, id, 0, 0, 'BULLETED');
    expect(nodeOf(next, id).styleRanges).toEqual([]);
    const listed = toggleParagraphList(doc, id, 0, 0, 'NUMBERED');
    const entered = replaceText(listed, id, 1, 1, '\nx');
    expect(paragraphStyleAt(nodeOf(entered, id), 2).listType).toBe('NUMBERED');
  });

  it('turns "- " and "1. " at the start of a paragraph into list items', async () => {
    const { markdownList, paragraphStyleAt } = await import('./core');
    const { doc, id } = text({ characters: 'x\n- ' });
    const out = markdownList(doc, id, 4);
    expect(out?.caret).toBe(2);
    expect(nodeOf(out!.doc, id).characters).toBe('x\n');
    const numbered = text({ characters: '1. ' });
    const result = markdownList(numbered.doc, numbered.id, 3);
    expect(paragraphStyleAt(nodeOf(result!.doc, numbered.id), 0).listType).toBe('NUMBERED');
    expect(markdownList(text({ characters: 'a- ' }).doc, text({ characters: 'a- ' }).id, 3)).toBeNull();
  });
});

describe('find and replace, fonts used', () => {
  it('finds across layers with case, whole-word and regex options, and replaces keeping styles', async () => {
    const { findText, replaceMatches } = await import('./core');
    const first = text({ characters: 'Cat cat category' });
    const pageId = (getPages(first.doc)[0] as { id: NodeId }).id;
    const second = addLayer(first.doc, 'TEXT', pageId, { characters: 'one cat' });
    let doc = styleTextRange(second.doc, first.id, 4, 7, { fontWeight: 700 });
    expect(findText(doc, 'cat').length).toBe(4);
    expect(findText(doc, 'cat', { matchCase: true }).length).toBe(3);
    expect(findText(doc, 'cat', { wholeWord: true }).length).toBe(3);
    expect(findText(doc, 'c(a)t', { regex: true, matchCase: true }).length).toBe(3);
    expect(findText(doc, '(', { regex: true })).toEqual([]);
    expect(findText(doc, 'cat', { within: [second.id] }).length).toBe(1);
    const found = findText(doc, 'cat', { wholeWord: true });
    const replaced = replaceMatches(doc, found, 'dog', 'cat', { wholeWord: true });
    expect(replaced.count).toBe(3);
    doc = replaced.doc;
    expect(nodeOf(doc, first.id).characters).toBe('dog dog category');
    expect(nodeOf(doc, first.id).styleRanges).toEqual([{ start: 4, end: 7, fontWeight: 700 }]);
    const swapped = replaceMatches(doc, findText(doc, '(d)og', { regex: true }), '$1ig', '(d)og', { regex: true });
    expect(nodeOf(swapped.doc, first.id).characters).toBe('dig dig category');
    const locked = { ...doc, nodes: { ...doc.nodes, [second.id]: { ...nodeOf(doc, second.id), locked: true } } };
    expect(replaceMatches(locked, findText(locked, 'dog'), 'x', 'dog').count).toBe(2);
  });

  it('lists font families and replaces one everywhere', async () => {
    const { fontFamiliesUsed, replaceFontFamily } = await import('./core');
    const { doc, id } = text({ characters: 'abc', fontFamily: 'Gone Sans' });
    const styled = styleTextRange(doc, id, 0, 1, { fontFamily: 'Inter' });
    expect([...fontFamiliesUsed(styled)].sort()).toEqual([['Gone Sans', 1], ['Inter', 1]]);
    const replaced = replaceFontFamily(styled, 'Gone Sans', 'Inter');
    expect(nodeOf(replaced, id).fontFamily).toBe('Inter');
    expect(nodeOf(replaced, id).styleRanges).toEqual([]);
  });
});

describe('fonts beyond the bundled one', () => {
  it('reads the face of a font file from its name, and embeds it so copies carry it', async () => {
    const { fontFileFace, referencedAssetHashes } = await import('./core');
    expect(fontFileFace('Roboto-BoldItalic.ttf')).toEqual({ family: 'Roboto', weight: 700, italic: true, mimeType: 'font/ttf' });
    expect(fontFileFace('SourceSerif4_SemiBold.woff2')).toEqual({ family: 'Source Serif4', weight: 600, italic: false, mimeType: 'font/woff2' });
    expect(fontFileFace('Lobster.otf')?.family).toBe('Lobster');
    expect(fontFileFace('notes.txt')).toBeNull();
    const { doc } = text({ characters: 'x' });
    const hash = 'a'.repeat(64);
    const withFont = { ...doc, assets: { [hash]: { mimeType: 'font/ttf', width: 1, height: 1, name: 'Lobster.otf', font: { family: 'Lobster', weight: 400, italic: false } } } };
    expect(referencedAssetHashes(withFont)).toEqual([hash]);
    const repaired = repairDocument(JSON.parse(JSON.stringify(withFont))).doc;
    expect(repaired.assets[hash]?.font).toEqual({ family: 'Lobster', weight: 400, italic: false });
  });

  it('lists installed families once, sorted, and offers the file’s fonts first in a search', async () => {
    const { familiesOf, importFontFile } = await import('./engine/text/localFonts');
    expect(familiesOf([{ family: 'Zed' }, { family: 'Arial' }, { family: 'Zed' }, { family: ' ' }])).toEqual(['Arial', 'Zed']);
    const saved: string[] = [];
    const imported = await importFontFile({ saveAsset: async (hash) => void saved.push(hash) }, { name: 'Mono-Light.woff', arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer });
    expect(imported?.info.font).toEqual({ family: 'Mono', weight: 300, italic: false });
    expect(saved).toEqual([imported?.hash]);
    const { fontChoices } = await import('./ui/panels/FontPicker');
    const choices = fontChoices(['Zeta Sans', 'Inter'], '');
    expect(choices[0]).toEqual({ family: 'Inter', group: 'file' });
    expect(choices[1]).toEqual({ family: 'Zeta Sans', group: 'file' });
    expect(fontChoices(['Zeta Sans'], 'zeta')).toEqual([{ family: 'Zeta Sans', group: 'file' }]);
  });
});

describe('decorations', () => {
  it('places underline and strikethrough with their own thickness and offset', async () => {
    const { decorationGeometry } = await import('./engine/render/textDecoration');
    const { node } = text({ characters: 'ab', textDecoration: 'UNDERLINE' });
    const run = layoutText(node, m).lines[0]!.runs[0]!;
    expect(decorationGeometry(run, 16)).toEqual({ y: 16 + 2.4, thickness: 1.25 });
    const custom = text({ characters: 'ab', textDecoration: 'UNDERLINE', textDecorationThickness: 3, textDecorationOffset: 5 }).node;
    expect(decorationGeometry(layoutText(custom, m).lines[0]!.runs[0]!, 16)).toEqual({ y: 21, thickness: 3 });
    const strike = text({ characters: 'ab', textDecoration: 'STRIKETHROUGH' }).node;
    expect(decorationGeometry(layoutText(strike, m).lines[0]!.runs[0]!, 16)?.y).toBe(10);
    const none = text({ characters: 'ab' }).node;
    expect(decorationGeometry(layoutText(none, m).lines[0]!.runs[0]!, 16)).toBeNull();
  });
});
