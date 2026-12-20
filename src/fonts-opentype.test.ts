import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  createDocument,
  getPages,
  layoutText,
  repairDocument,
  solidPaint,
  styleTextRange,
  type Document,
  type NodeId,
  type TextNode,
  type VectorNode,
} from './core';
import { rangeCharacterStyle, type CharacterStyle } from './core/text/ranges';
import {
  activeFeatures,
  applyChoice,
  CAPS,
  canvasVariantCaps,
  choiceIndex,
  featureSettingsCss,
  FONT_FEATURES,
  mergeTagMaps,
  needsShaping,
  NUMBER_SPACING,
  offeredFeatures,
  readFontFeatures,
  readFontVariations,
  variationSettingsCss,
} from './core/text/opentype';
import { clearFontData, ensureFontEngine, facesFor, fontFor, registerFontBytes } from './engine/text/fontData';
import { axesOfFont, featuresOfFont, outlineToSvgPath, runOutline, shapeWith, styleNeedsShaping, type ShapeStyle } from './engine/text/shaping';
import { buildTrueType, contoursOf } from './engine/text/sfnt';
import { createCanvasMeasurer } from './engine/text/measure';
import { drawShapedRun } from './engine/render/shapedText';
import { exportShaper, subsetFont, svgFontFaces, textEmbeddable, textStylesOf } from './engine/export/fontExport';
import { exportPdf } from './engine/export/pdf';
import { exportSvg } from './engine/export/svg';
import { buildVectorScene } from './engine/export/vector';
import { getRenderBounds } from './engine/render/scene';
import { canOutlineText, outlineTextNodes, outlineTextSelection, skippedTextMessage, skipReason, subpathsOf, textOutline } from './state/outlineText';
import { createEditorStore } from './state/editorStore';
import { getCommand, runCommand, type AppActions, type Command } from './state/commands';

/**
 * OpenType features, variable axes and real fonts in SVG and PDF, with the
 * bundled Inter's own files read from node_modules.
 */

const { readFileSync } = (await import('node:fs' as string)) as { readFileSync(path: string): Uint8Array };
const INTER = (weight: number, script = 'latin'): Uint8Array => new Uint8Array(readFileSync(`node_modules/@fontsource/inter/files/inter-${script}-${weight}-normal.woff2`));

const BLUE = { r: 0, g: 0, b: 1 };

function textDoc(characters: string, props: Partial<TextNode> = {}): { doc: Document; id: NodeId } {
  const doc = createDocument('Fonts');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const out = addLayer(doc, 'TEXT', pageId, { x: 10, y: 20, characters, fontSize: 32, fills: [solidPaint(BLUE)], ...props } as never);
  return { doc: out.doc, id: out.id };
}

const style = (over: Partial<ShapeStyle> = {}): ShapeStyle => ({ fontFamily: 'Inter', fontSize: 20, fontWeight: 400, italic: false, letterSpacing: 0, ...over });

beforeAll(async () => {
  await ensureFontEngine();
  clearFontData();
  registerFontBytes('Inter', 400, false, INTER(400));
  registerFontBytes('Inter', 400, false, INTER(400, 'latin-ext'));
  registerFontBytes('Inter', 700, false, INTER(700));
});

describe('the feature catalogue and stored values', () => {
  it('knows the features of Figma’s Type details, ss01–ss20 and cv01–cv99', () => {
    const tags = FONT_FEATURES.map((info) => info.tag);
    for (const tag of ['liga', 'dlig', 'tnum', 'pnum', 'onum', 'lnum', 'frac', 'ordn', 'zero', 'smcp', 'c2sc', 'sups', 'subs', 'case', 'calt', 'ss01', 'ss20', 'cv01', 'cv99']) expect(tags).toContain(tag);
    expect(offeredFeatures(['tnum', 'ss03', 'xxxx']).map((info) => info.tag)).toEqual(['tnum', 'ss03']);
    expect(offeredFeatures(null).some((info) => info.tag === 'cv01')).toBe(false);
  });

  it('reads feature and axis maps, dropping what is not a tag or a number', () => {
    expect(readFontFeatures({ liga: false, tnum: 1, ss01: true, cv02: 3.4, bad: 1, toolong: 1, zero: 'x' })).toEqual({ liga: 0, tnum: 1, ss01: 1, cv02: 3 });
    expect(readFontFeatures([])).toBeUndefined();
    expect(readFontFeatures({})).toBeUndefined();
    expect(readFontVariations({ wght: 650, wdth: 87.5, GRAD: -50, opsz: Infinity, slnt: '1' })).toEqual({ wght: 650, wdth: 87.5, GRAD: -50 });
  });

  it('writes CSS, leaving out what the font does anyway', () => {
    expect(featureSettingsCss({ tnum: 1, liga: 1, kern: 1, dlig: 0 })).toBe('"tnum" 1');
    expect(featureSettingsCss({ liga: 0, ss02: 1 })).toBe('"liga" 0, "ss02" 1');
    expect(activeFeatures(null)).toEqual({});
    expect(variationSettingsCss({ wght: 612.3456, wdth: 90 })).toBe('"wdth" 90, "wght" 612.346');
    expect(needsShaping({ liga: 1 }, null)).toBe(false);
    expect(needsShaping({ tnum: 1 }, null)).toBe(true);
    expect(needsShaping({ smcp: 1 }, null)).toBe(false);
    expect(needsShaping(null, { wght: 500 })).toBe(true);
  });

  it('maps the grouped choices and the canvas caps setting', () => {
    const tabular = applyChoice({ pnum: 1, ss01: 1 }, NUMBER_SPACING[2]!);
    expect(tabular).toEqual({ ss01: 1, tnum: 1 });
    expect(choiceIndex(tabular, NUMBER_SPACING)).toBe(2);
    const allSmall = applyChoice({}, CAPS[2]!);
    expect(choiceIndex(allSmall, CAPS)).toBe(2);
    expect(canvasVariantCaps(allSmall)).toBe('all-small-caps');
    expect(canvasVariantCaps({ smcp: 1 })).toBe('small-caps');
    expect(canvasVariantCaps(null)).toBe('normal');
    expect(mergeTagMaps({ tnum: 1, liga: 1 }, { liga: 0 })).toEqual({ tnum: 1, liga: 0 });
    expect(mergeTagMaps(undefined, undefined)).toBeNull();
  });

  it('keeps the new fields through validation, on layers and ranges, and new export option', () => {
    let { doc, id } = textDoc('Price 1/2 10');
    doc = { ...doc, nodes: { ...doc.nodes, [id]: { ...(doc.nodes[id] as TextNode), fontFeatures: { tnum: 1 }, fontVariations: { wght: 550 } } } };
    doc = styleTextRange(doc, id, 6, 9, { fontFeatures: { frac: 1 } });
    const node = doc.nodes[id] as TextNode;
    (node as unknown as { exportSettings: unknown[] }).exportSettings = [{ format: 'SVG', svgText: 'OUTLINE' }, { format: 'SVG', svgText: 'NOPE' }];
    const repaired = repairDocument(JSON.parse(JSON.stringify(doc)));
    const back = repaired.doc.nodes[id] as TextNode;
    expect(back.fontFeatures).toEqual({ tnum: 1 });
    expect(back.fontVariations).toEqual({ wght: 550 });
    expect(back.styleRanges[0]?.fontFeatures).toEqual({ frac: 1 });
    expect((back.exportSettings[0] as { svgText?: string }).svgText).toBe('OUTLINE');
    expect((back.exportSettings[1] as { svgText?: string }).svgText).toBeUndefined();
    // The range's map is merged over the layer's.
    const merged = rangeCharacterStyle(back, back.styleRanges[0]!);
    expect(merged.fontFeatures).toEqual({ tnum: 1, frac: 1 });
    expect(merged.fontVariations).toEqual({ wght: 550 });
  });

  it('joins neighbouring ranges with equal maps and tells different maps apart', () => {
    let { doc, id } = textDoc('abcdef');
    doc = styleTextRange(doc, id, 0, 2, { fontFeatures: { ss01: 1 } });
    doc = styleTextRange(doc, id, 2, 4, { fontFeatures: { ss01: 1 } });
    expect((doc.nodes[id] as TextNode).styleRanges).toEqual([{ start: 0, end: 4, fontFeatures: { ss01: 1 } }]);
    doc = styleTextRange(doc, id, 4, 6, { fontFeatures: { ss02: 1 } });
    expect((doc.nodes[id] as TextNode).styleRanges).toHaveLength(2);
    doc = styleTextRange(doc, id, 0, 6, { fontFeatures: null });
    expect((doc.nodes[id] as TextNode).styleRanges).toEqual([]);
  });
});

describe('shaping with the font’s own file', () => {
  it('finds the registered faces, nearest weight first, and lists features and axes', () => {
    expect(facesFor('inter', 400, false)).toHaveLength(2);
    expect(fontFor('Inter', 650, false, 'abc')?.familyName).toBe('Inter');
    expect(fontFor('Inter', 400, false, 'Łźż')?.hasGlyphForCodePoint(0x141)).toBe(true);
    expect(fontFor('Inter', 400, false, 'abc')?.hasGlyphForCodePoint(0x61)).toBe(true);
    expect(featuresOfFont('Inter', 400, false)).toContain('tnum');
    expect(axesOfFont('Inter', 400, false)).toEqual([]);
    expect(fontFor('Nope Sans', 400, false, 'a')).toBeNull();
  });

  it('applies tabular numbers and fractions', () => {
    const font = fontFor('Inter', 400, false, '1')!;
    const plain = shapeWith(font, '1111', style());
    const tabular = shapeWith(font, '1111', style({ fontFeatures: { tnum: 1 } }));
    expect(tabular.width).not.toBeCloseTo(plain.width, 1);
    const one = shapeWith(font, '1', style({ fontFeatures: { tnum: 1 } })).width;
    const eight = shapeWith(font, '8', style({ fontFeatures: { tnum: 1 } })).width;
    expect(one).toBeCloseTo(eight, 5);
    const fraction = shapeWith(font, '1/2', style({ fontFeatures: { frac: 1 } }));
    const unfraction = shapeWith(font, '1/2', style());
    expect(fraction.glyphs.map((g) => g.id)).not.toEqual(unfraction.glyphs.map((g) => g.id));
  });

  it('adds letter spacing per glyph and outlines runs as paths', () => {
    const font = fontFor('Inter', 400, false, 'Hi')!;
    const a = shapeWith(font, 'Hi', style());
    const b = shapeWith(font, 'Hi', style({ letterSpacing: 3 }));
    expect(b.width - a.width).toBeCloseTo(6, 5);
    const d = outlineToSvgPath(runOutline(a, 5, 30));
    expect(d.startsWith('M')).toBe(true);
    expect(d).toContain('Z');
  });

  it('the canvas measurer and painter use shaped glyphs for features the canvas lacks', () => {
    const calls: string[] = [];
    const ctx = {
      font: '',
      letterSpacing: '0px',
      fontVariantCaps: 'normal',
      measureText: (text: string) => ({ width: text.length * 10 }),
      beginPath: () => calls.push('begin'),
      moveTo: () => calls.push('M'),
      lineTo: () => calls.push('L'),
      quadraticCurveTo: () => calls.push('Q'),
      bezierCurveTo: () => calls.push('C'),
      closePath: () => calls.push('Z'),
      fill: () => calls.push('fill'),
      stroke: () => calls.push('stroke'),
    } as unknown as CanvasRenderingContext2D;
    const measurer = createCanvasMeasurer(ctx);
    const plain = rangeCharacterStyle({ fontFamily: 'Inter', fontSize: 20, fontWeight: 400, italic: false, letterSpacing: 0, textDecoration: 'NONE' }, {});
    expect(measurer.width('1111', plain)).toBe(40);
    const tabular: CharacterStyle = { ...plain, fontFeatures: { tnum: 1 } };
    const shaped = shapeWith(fontFor('Inter', 400, false, '1')!, '1111', tabular).width;
    expect(measurer.width('1111', tabular)).toBeCloseTo(shaped, 5);
    expect(drawShapedRun(ctx, { text: '11', x: 0, width: 20, style: plain }, 10, 'fill')).toBe(false);
    expect(drawShapedRun(ctx, { text: '11', x: 0, width: 20, style: tabular }, 10, 'fill')).toBe(true);
    expect(calls).toContain('fill');
    // Small caps alone go to the canvas's own setting.
    measurer.width('abc', { ...plain, fontFeatures: { smcp: 1 } } as CharacterStyle);
    expect((ctx as unknown as { fontVariantCaps: string }).fontVariantCaps).toBe('small-caps');
    expect(styleNeedsShaping(plain)).toBe(false);
  });
});

describe('subset TrueType fonts', () => {
  it('turns cubic curves into quadratic ones and drops a closing point', () => {
    const contours = contoursOf([
      { command: 'moveTo', args: [0, 0] },
      { command: 'bezierCurveTo', args: [0, 100, 100, 100, 100, 0] },
      { command: 'lineTo', args: [0, 0] },
      { command: 'closePath', args: [] },
    ]);
    expect(contours).toHaveLength(1);
    expect(contours[0]!.filter((p) => !p.onCurve)).toHaveLength(4);
    expect(contours[0]!.at(-1)).toMatchObject({ x: 100, y: 0, onCurve: true });
  });

  it('writes a font fontkit reads back, with the glyphs, widths and character map', async () => {
    const fontkit = (await ensureFontEngine())!;
    const font = fontFor('Inter', 400, false, 'Ag')!;
    const a = font.glyphForCodePoint(65);
    const g = font.glyphForCodePoint(103);
    const cmap = new Map([
      [65, a.id],
      [103, g.id],
    ]);
    const subset = subsetFont(font, [a.id, g.id], 'Inter', cmap);
    const back = fontkit.create(subset.bytes) as typeof font;
    expect(back.numGlyphs).toBe(3);
    expect(back.familyName).toBe('Inter');
    expect(back.glyphForCodePoint(65).id).toBe(subset.ids.get(a.id));
    expect(back.glyphForCodePoint(65).advanceWidth).toBe(a.advanceWidth);
    const box = back.glyphForCodePoint(103).path.bbox;
    const original = g.path.bbox;
    expect(Math.abs(box.minY - original.minY)).toBeLessThanOrEqual(2);
    expect(Math.abs(box.maxX - original.maxX)).toBeLessThanOrEqual(2);
    // An empty font still is one.
    expect((fontkit.create(buildTrueType({ familyName: 'X', unitsPerEm: 1000, ascent: 800, descent: -200, glyphs: [], cmap: new Map() })) as typeof font).numGlyphs).toBe(1);
  });
});

describe('export with real fonts', () => {
  const scene = (doc: Document, id: NodeId) => {
    const bounds = getRenderBounds(doc, id);
    return { bounds, scene: buildVectorScene(doc, [id], { measurer: approximateMeasurer, origin: { x: bounds.x, y: bounds.y } }) };
  };

  it('embeds subset fonts in PDF, with widths and a ToUnicode map, instead of a standard font', async () => {
    const { doc, id } = textDoc('Hello 1/2', { fontFeatures: { frac: 1 } });
    const { bounds, scene: vectors } = scene(doc, id);
    const out = await exportPdf([{ width: bounds.width, height: bounds.height, scene: vectors }], { shape: exportShaper, subset: (font, glyphs, family) => subsetFont(font, glyphs, family) });
    const text = new TextDecoder('latin1').decode(out.bytes);
    expect(text).toContain('/Subtype /Type0');
    expect(text).toContain('/CIDFontType2');
    expect(text).toContain('/FontFile2');
    expect(text).toContain('/ToUnicode');
    expect(text).toMatch(/\/BaseFont \/[A-Z]{6}\+Inter/);
    expect(text).not.toContain('/Helvetica');
    // Without the shaping hooks, the standard fonts as before.
    const plain = new TextDecoder('latin1').decode((await exportPdf([{ width: bounds.width, height: bounds.height, scene: vectors }])).bytes);
    expect(plain).toContain('/Helvetica');
  });

  it('keeps unknown fonts on the standard fonts in PDF', async () => {
    const { doc, id } = textDoc('Hello', { fontFamily: 'Nope Sans' });
    const { bounds, scene: vectors } = scene(doc, id);
    const text = new TextDecoder('latin1').decode((await exportPdf([{ width: bounds.width, height: bounds.height, scene: vectors }], { shape: exportShaper, subset: (f, g, n) => subsetFont(f, g, n) })).bytes);
    expect(text).toContain('/Helvetica');
    expect(textEmbeddable(doc.nodes[id] as TextNode)).toBe(false);
  });

  it('writes SVG text as outlines, as text with embedded faces, or as text with feature CSS', () => {
    const { doc, id } = textDoc('Hi 10', { fontFeatures: { tnum: 1 } });
    const { bounds, scene: vectors } = scene(doc, id);
    const size = { width: bounds.width, height: bounds.height };
    const outline = exportSvg(vectors, { ...size, textMode: 'OUTLINE', shape: exportShaper }).svg;
    expect(outline).toContain('<path d="M');
    expect(outline).not.toContain('<tspan');
    const css = exportSvg(vectors, size).svg;
    expect(css).toContain("font-feature-settings:'tnum' 1");
    const { doc: plainDoc, id: plainId } = textDoc('Hi there');
    const plain = scene(plainDoc, plainId);
    const embedded = exportSvg(plain.scene, { width: plain.bounds.width, height: plain.bounds.height, textMode: 'EMBED', shape: exportShaper, fontFaces: svgFontFaces }).svg;
    expect(embedded).toContain('@font-face{font-family:"Inter";font-weight:400');
    expect(embedded).toContain('data:font/ttf;base64,');
    expect(embedded).toContain('<tspan');
  });

  it('lists the styles of a document’s text for loading', () => {
    let { doc, id } = textDoc('ab');
    doc = styleTextRange(doc, id, 0, 1, { fontWeight: 700 });
    expect(textStylesOf(doc, [id]).map((s) => s.fontWeight)).toEqual([400, 700]);
  });
});

describe('outline text', () => {
  it('turns text into a vector layer of its glyphs, keeping id, place and fills', () => {
    const { doc, id } = textDoc('Ag', { fontFeatures: { ss01: 1 } });
    expect(canOutlineText(doc, [id])).toBe(true);
    const commands = textOutline(doc.nodes[id] as TextNode, approximateMeasurer)!;
    expect(subpathsOf(commands).every((path) => path.closed)).toBe(true);
    const out = outlineTextNodes(doc, [id], approximateMeasurer)!;
    const vector = out.doc.nodes[id] as VectorNode;
    expect(vector.type).toBe('VECTOR');
    expect(vector.fills).toEqual((doc.nodes[id] as TextNode).fills);
    expect(vector.network.vertices.length).toBeGreaterThan(10);
    expect(Math.abs(vector.x - 10)).toBeLessThan(40);
    expect(out.skipped).toBe(0);
  });

  it('leaves text whose font is not here, and says so', () => {
    const { doc, id } = textDoc('Hi', { fontFamily: 'Nope Sans' });
    const out = outlineTextNodes(doc, [id], approximateMeasurer)!;
    expect(out.skipped).toBe(1);
    expect(out.skippedLayers).toEqual([{ id, name: (doc.nodes[id] as TextNode).name, reason: expect.stringContaining('Nope Sans 400') }]);
    expect(out.skippedLayers[0]?.reason).toContain('could not be read');
    expect(out.doc.nodes[id]?.type).toBe('TEXT');
    expect(layoutText(doc.nodes[id] as TextNode, approximateMeasurer).lines).toHaveLength(1);
  });

  it('tells the user which layers were left as text, and why', async () => {
    const { doc, id } = textDoc('Hi', { fontFamily: 'Nope Sans', name: 'Heading' } as Partial<TextNode>);
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const good = addLayer(doc, 'TEXT', pageId, { x: 10, y: 120, characters: 'Ok', fontSize: 32 } as never);
    const store = createEditorStore(good.doc);
    store.getState().setSelection([id, good.id]);
    const messages: string[] = [];
    const skipped = await outlineTextSelection(store, approximateMeasurer, (message) => messages.push(message));
    expect(skipped.map((layer) => layer.id)).toEqual([id]);
    expect(store.getState().doc.nodes[good.id]?.type).toBe('VECTOR');
    expect(store.getState().doc.nodes[id]?.type).toBe('TEXT');
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/^Outlined 1 text layer; left 1 as text\. “Heading”: the font file for Nope Sans 400 could not be read/);
  });

  it('the Outline text command shows the notice through the app', async () => {
    const { doc, id } = textDoc('Hi', { fontFamily: 'Nope Sans' });
    const store = createEditorStore(doc);
    store.getState().setSelection([id]);
    const notices: [string, boolean | undefined][] = [];
    const app = { notify: (message: string, error?: boolean) => notices.push([message, error]) } as unknown as AppActions;
    expect(runCommand(getCommand('object.outlineText') as Command, { store, app })).toBe(true);
    await vi.waitFor(() => expect(notices).toHaveLength(1), { timeout: 6000 });
    expect(notices[0]?.[0]).toMatch(/^Left 1 text layer as text\./);
    expect(notices[0]?.[1]).toBe(true);
  });

  it('names a missing glyph, and shortens a long list', () => {
    const fake = (() => ({ hasGlyphForCodePoint: (code: number) => code !== 0x263a })) as never;
    expect(skipReason({ fontFamily: 'Inter', fontWeight: 700, italic: true }, 'a☺', fake)).toBe('Inter 700 italic has no glyph for “☺”');
    const many = [1, 2, 3, 4, 5].map((n) => ({ id: `t${n}`, name: `T${n}`, reason: 'r' }));
    expect(skippedTextMessage(many, 0)).toBe('Left 5 text layers as text. “T1”: r; “T2”: r; “T3”: r; and 2 more.');
    expect(skippedTextMessage([], 3)).toBeNull();
  });
});
