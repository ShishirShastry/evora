import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  addSlide,
  addStep,
  approximateMeasurer,
  createDocument,
  createLayer,
  elements,
  getChildIds,
  getPages,
  localName,
  parseXml,
  patchNodes,
  readZip,
  setNodes,
  setSlideFooter,
  setSlideNotes,
  setSlideNumbers,
  setSlideSkipped,
  setSlideTheme,
  setSlideTransition,
  sha256Hex,
  slidesOf,
  slideSteps,
  solidPaint,
  DEFAULT_TRANSITION,
  type Document,
  type LayerNode,
  type LayerPatch,
  type LayerType,
  type NodeId,
  type Paint,
  type TextNode,
  type XmlElement,
} from './core';
import type { ExportCanvas, ExportEnvironment } from './engine/export/export';
import { exportPptx } from './engine/export/pptx';
import { readPptx } from './core/formats/pptx/pptxRead';
import { inflateRaw } from './persistence/compression';

/** A picture of one red pixel. */
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='), (char) => char.charCodeAt(0));
const HASH = 'a'.repeat(64);

/** A canvas that takes every call and draws nothing. */
const context = new Proxy({}, { get: (_, key) => (key === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : key === 'measureText' ? () => ({ width: 1 }) : () => context), set: () => true }) as unknown;
const env: ExportEnvironment = {
  measurer: approximateMeasurer,
  createCanvas: (width, height) => ({ width, height, getContext: () => context }) as unknown as ExportCanvas,
  loadAsset: async () => ({ mimeType: 'image/png', bytes: PNG.slice().buffer }),
  encode: async () => PNG,
};

const slideIds = (doc: Document): NodeId[] => slidesOf(doc, getPages(doc)[0]?.id as NodeId).map((slide) => slide.id);

/** A deck with one of nearly everything a slide can have. */
function richDeck(): Document {
  let doc = createDocument('Quarter & <results>', 'SLIDES');
  const pageId = getPages(doc)[0]?.id as NodeId;
  for (const layout of ['TITLE_BODY', 'TWO_COLUMNS', 'BLANK', 'IMAGE'] as const) doc = addSlide(doc, pageId, { layout })?.doc as Document;
  const [first, second, third, fourth, fifth] = slideIds(doc) as [NodeId, NodeId, NodeId, NodeId, NodeId];
  doc = setSlideTheme(doc, [first, second, third, fourth, fifth], 'HARBOUR');
  doc = setSlideNumbers(setSlideFooter(doc, pageId, 'Footer “text”'), pageId, true);
  doc = setSlideNotes(setSlideNotes(doc, first, 'Say hello\n\nThen <go> on & on'), third, 'Third');
  doc = setSlideSkipped(doc, [fifth], true);
  doc = setSlideTransition(doc, [first], { ...DEFAULT_TRANSITION, type: 'PUSH', direction: 'LEFT', duration: 500 });
  doc = { ...doc, assets: { ...doc.assets, [HASH]: { mimeType: 'image/png', width: 400, height: 200, name: 'Harbour.png' } } };
  const image: Paint = { type: 'IMAGE', imageHash: HASH, scaleMode: 'FILL', crop: { x: 0, y: 0, width: 1, height: 1 }, tileScale: 1, exposure: 0, contrast: 0, saturation: 0, flipX: false, flipY: false, opacity: 1, visible: true };
  let count = 0;
  const add = (type: LayerType, parent: NodeId, props: LayerPatch & Record<string, unknown>): NodeId => {
    const layer = createLayer(type, parent, `z${String.fromCharCode(97 + count++)}`, props as LayerPatch);
    doc = setNodes(doc, { [layer.id]: layer });
    return layer.id;
  };
  add('RECTANGLE', fourth, { name: 'Card', x: 100, y: 100, width: 400, height: 300, cornerRadius: 24, rotation: 12, fills: [solidPaint({ r: 1, g: 0, b: 0 }, 0.5)], strokes: [solidPaint({ r: 0, g: 0, b: 0 })], strokeWeight: 8, strokeAlign: 'INSIDE', effects: [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0 }, opacity: 0.4, offsetX: 0, offsetY: 12, blur: 24, spread: 0, visible: true }] });
  add('ELLIPSE', fourth, { name: 'Dot', x: 600, y: 100, width: 300, height: 300, fills: [{ type: 'GRADIENT_LINEAR', from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, stops: [{ position: 0, color: { r: 1, g: 0.8, b: 0 }, opacity: 1 }, { position: 1, color: { r: 0, g: 0.4, b: 1 }, opacity: 1 }], opacity: 1, visible: true }] });
  add('STAR', fourth, { name: 'Star', x: 1000, y: 100, width: 300, height: 300, fills: [solidPaint({ r: 0.9, g: 0.6, b: 0.1 })] });
  add('LINE', fourth, { name: 'Arrow', x: 100, y: 500, width: 700, height: 0, strokes: [solidPaint({ r: 0, g: 0, b: 0 })], strokeWeight: 6, endArrow: 'TRIANGLE', dashPattern: [18, 12] });
  add('RECTANGLE', fourth, { name: 'Photo', x: 1400, y: 100, width: 300, height: 300, fills: [image] });
  add('RECTANGLE', fourth, { name: 'Dark photo', x: 1400, y: 500, width: 300, height: 300, fills: [{ ...image, exposure: -0.5 }] });
  const frame = add('FRAME', fourth, { name: 'Panel', x: 100, y: 600, width: 500, height: 300, rotation: -10, fills: [solidPaint({ r: 0.9, g: 0.95, b: 1 })] });
  add('TEXT', frame, { name: 'Label', x: 20, y: 20, width: 400, height: 60, characters: 'In a panel', fontSize: 40, textAutoResize: 'NONE' });
  const mask = add('ELLIPSE', fourth, { name: 'Round mask', isMask: true, x: 900, y: 600, width: 300, height: 300, fills: [solidPaint({ r: 0, g: 0, b: 0 })] });
  add('RECTANGLE', fourth, { name: 'Masked', x: 900, y: 600, width: 300, height: 300, fills: [solidPaint({ r: 0, g: 0.5, b: 0 })] });
  expect(doc.nodes[mask]).toBeDefined();
  const [, body] = getChildIds(doc, second).filter((id) => doc.nodes[id]?.type === 'TEXT') as [NodeId, NodeId];
  doc = patchNodes(doc, {
    [body]: {
      characters: 'Bold and linked\nSecond\n\nمرحبا',
      styleRanges: [
        { start: 0, end: 4, fontWeight: 700, color: { r: 0.8, g: 0, b: 0 } },
        { start: 9, end: 15, hyperlink: 'https://example.com/?a=1&b=2' },
      ],
    },
  });
  const [, left, right] = getChildIds(doc, third).filter((id) => doc.nodes[id]?.type === 'TEXT') as NodeId[];
  return addStep(addStep(doc, [left as NodeId]), [right as NodeId], 'APPEAR');
}

const isIn = (doc: Document, id: NodeId, slideId: NodeId): boolean => {
  for (let node = doc.nodes[id]; node && node.type !== 'PAGE'; node = doc.nodes[node.parentId]) if (node.id === slideId) return true;
  return false;
};

const text = new TextDecoder();
async function unpack(bytes: Uint8Array): Promise<Map<string, string>> {
  return new Map((await readZip(bytes, () => Promise.reject(new Error('nothing is compressed')))).map((entry) => [entry.name, text.decode(entry.bytes)]));
}
/** Every element of a name in an XML part. */
function all(root: XmlElement, name: string): XmlElement[] {
  return [...(localName(root.name) === name ? [root] : []), ...elements(root).flatMap((child) => all(child, name))];
}

describe('a deck as PowerPoint', () => {
  it('is a whole package: every part is well formed, declared and there', async () => {
    const out = await exportPptx(richDeck(), getPages(richDeck())[0]?.id as NodeId, env).catch(() => null);
    expect(out).toBeNull(); // another document's page
    const doc = richDeck();
    const { bytes, notWritten } = await exportPptx(doc, getPages(doc)[0]?.id as NodeId, env);
    if (process.env.EVORA_PPTX_OUT) writeFileSync(process.env.EVORA_PPTX_OUT, bytes);
    const parts = await unpack(bytes);
    for (const [name, content] of parts) if (/\.(xml|rels)$/.test(name)) expect(() => parseXml(content), name).not.toThrow();
    const declared = all(parseXml(parts.get('[Content_Types].xml') as string), 'Override').map((each) => (each.attributes.PartName as string).slice(1));
    for (const name of declared) expect(parts.has(name), name).toBe(true);
    for (const name of parts.keys()) if (name.endsWith('.xml') && name !== '[Content_Types].xml') expect(declared, name).toContain(name);
    // Every relationship leads to a part, and every one used is there.
    for (const [name, content] of parts) {
      if (!name.endsWith('.rels') || name === '_rels/.rels') continue;
      const folder = name.replace(/_rels\/[^/]+$/, '');
      const ids = new Set<string>();
      for (const rel of all(parseXml(content), 'Relationship')) {
        ids.add(rel.attributes.Id as string);
        if (rel.attributes.TargetMode === 'External') continue;
        const path = new URL(rel.attributes.Target as string, `http://x/${folder}`).pathname.slice(1);
        expect(parts.has(path), `${name} → ${path}`).toBe(true);
      }
      const source = parts.get(`${folder}${(name.split('/').pop() as string).replace(/\.rels$/, '')}`) as string;
      for (const match of source.matchAll(/r:(?:id|embed)="([^"]+)"/g)) expect(ids.has(match[1] as string), `${name} ${match[1]}`).toBe(true);
    }
    expect(notWritten.join('\n')).toMatch(/because its image is adjusted.*“Dark photo”/);
    expect(notWritten.join('\n')).toMatch(/because it is masked: “Masked”/);
  });

  it('keeps text, shapes, notes, order and what the show does', async () => {
    const doc = richDeck();
    const { bytes } = await exportPptx(doc, getPages(doc)[0]?.id as NodeId, env);
    const parts = await unpack(bytes);
    const slide = (number: number): XmlElement => parseXml(parts.get(`ppt/slides/slide${number}.xml`) as string);
    const says = (root: XmlElement): string[] => all(root, 't').map((each) => each.children.join(''));
    expect(says(slide(1))).toEqual(['Presentation title', 'Subtitle', 'Footer “text”', '1']);
    expect(says(slide(2)).slice(1, 6)).toEqual(['Bold', ' and ', 'linked', 'Second', 'مرحبا']);
    expect(all(slide(2), 'p')).toHaveLength(7);
    expect(all(slide(2), 'rPr').find((run) => all(run, 'hlinkClick').length > 0)).toBeDefined();
    expect(parts.get('ppt/slides/_rels/slide2.xml.rels')).toContain('https://example.com/?a=1&amp;b=2');
    expect(all(slide(1), 'ph').map((ph) => ph.attributes.type)).toEqual(['title', 'ftr', 'sldNum']);
    expect(all(slide(1), 'fld').map((field) => field.attributes.type)).toEqual(['slidenum']);
    // The theme's own colours, so that another theme there changes them.
    expect(all(slide(1), 'schemeClr').map((each) => each.attributes.val)).toContain('accent1');
    expect(parts.get('ppt/theme/theme1.xml')).toContain('IBM Plex Sans');
    expect(says(parseXml(parts.get('ppt/notesSlides/notesslide1.xml') as string))).toEqual(['Say hello', 'Then <go> on & on']);
    expect([1, 2, 3, 4, 5].map((number) => slide(number).attributes.show)).toEqual([undefined, undefined, undefined, undefined, '0']);
    // The transition is that of the slide that arrives.
    expect([1, 2, 3].map((number) => all(slide(number), 'push').length)).toEqual([0, 1, 0]);
    // Two steps, each a click, on the two columns.
    const shapes = new Map(all(slide(3), 'cNvPr').map((each) => [each.attributes.id, each.attributes.name]));
    expect(all(slide(3), 'cTn').filter((each) => each.attributes.nodeType === 'clickEffect')).toHaveLength(2);
    expect([...new Set(all(slide(3), 'spTgt').map((each) => shapes.get(each.attributes.spid as string)))]).toEqual(['Left column', 'Right column']);
    expect(all(slide(3), 'animEffect')).toHaveLength(1);
    // The shapes are shapes; what cannot be one is a picture.
    expect(all(slide(4), 'prstGeom').map((each) => each.attributes.prst)).toEqual(expect.arrayContaining(['roundRect', 'ellipse', 'line']));
    expect(all(slide(4), 'custGeom')).toHaveLength(1);
    expect(all(slide(4), 'pic').map((each) => all(each, 'cNvPr')[0]?.attributes.name)).toEqual(['Photo', 'Dark photo', 'Masked']);
    expect(all(slide(4), 'grpSp').map((each) => all(each, 'cNvPr')[0]?.attributes.name)).toEqual(['Panel']);
    expect(says(slide(4))).toContain('In a panel');
  });

  it('places things where they are, and picks no invalid characters up', async () => {
    let doc = createDocument('Deck', 'SLIDES');
    const pageId = getPages(doc)[0]?.id as NodeId;
    const [first] = slideIds(doc) as [NodeId];
    const [title] = getChildIds(doc, first) as [NodeId];
    doc = patchNodes(doc, { [title]: { characters: 'a\u0000b\ud800c]]>', x: 192, y: 108, width: 960, height: 540, rotation: 90, fontSize: 100 } });
    const parts = await unpack((await exportPptx(doc, pageId, env)).bytes);
    const slide = parseXml(parts.get('ppt/slides/slide1.xml') as string);
    expect(all(slide, 't')[0]?.children.join('')).toBe('abc]]>');
    const place = all(slide, 'xfrm')[1] as XmlElement;
    expect(place.attributes.rot).toBe('5400000');
    expect(elements(place).map((each) => each.attributes)).toEqual([{ x: '1219200', y: '685800' }, { cx: '6096000', cy: '3429000' }]);
    expect(all(slide, 'rPr')[0]?.attributes.sz).toBe('5000');
  });
});

it('needs a slide', async () => {
  const doc = createDocument('Design');
  await expect(exportPptx(doc, getPages(doc)[0]?.id as NodeId, env)).rejects.toThrow('no slides');
  expect((doc.nodes[getPages(doc)[0]?.id as NodeId] as unknown as LayerNode).type).toBe('PAGE');
});

it('reads its own file back as the deck it was', async () => {
  const doc = richDeck();
  const before = slidesOf(doc, getPages(doc)[0]?.id as NodeId);
  const { bytes } = await exportPptx(doc, getPages(doc)[0]?.id as NodeId, env);
  const read = await readPptx(bytes, 'Back', { inflateRaw, sha256Hex, measurer: approximateMeasurer });
  const page = getPages(read.doc)[0];
  const after = slidesOf(read.doc, page?.id as NodeId);
  expect(after.map((slide) => [slide.slideNotes, slide.slideSkipped, slide.slideTransition?.type])).toEqual(before.map((slide) => [slide.slideNotes, slide.slideSkipped, slide.slideTransition?.type]));
  expect(page).toMatchObject({ slideNumbers: true, slideFooter: 'Footer “text”' });
  const named = (from: Document, slideId: NodeId, name: string): LayerNode => {
    const found = Object.values(from.nodes).find((node) => node.name === name && node.type !== 'PAGE' && isIn(from, node.id, slideId));
    expect(found, name).toBeDefined();
    return found as LayerNode;
  };
  // The card's box is smaller by its stroke, which lies inside it here and on the edge in PowerPoint; the star's is that of its points.
  for (const name of ['Card', 'Dot', 'Star', 'Photo', 'Panel']) {
    const was = named(doc, before[3]?.id as NodeId, name);
    const is = named(read.doc, after[3]?.id as NodeId, name);
    for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const) expect(Math.abs(is[key] - was[key]), `${name} ${key}`).toBeLessThan(name === 'Card' ? 8.01 : name === 'Star' ? 30 : 0.1);
  }
  expect(named(read.doc, after[3]?.id as NodeId, 'Card').fills).toMatchObject([{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 0.5 }]);
  expect(named(read.doc, after[3]?.id as NodeId, 'Arrow')).toMatchObject({ type: 'LINE', endArrow: 'TRIANGLE' });
  expect(named(read.doc, after[1]?.id as NodeId, 'Body')).toMatchObject({ type: 'TEXT', characters: 'Bold and linked\nSecond\n\nمرحبا', listType: 'BULLETED' });
  expect((named(read.doc, after[1]?.id as NodeId, 'Body') as TextNode).styleRanges.find((range) => range.hyperlink)).toMatchObject({ start: 9, end: 15, hyperlink: 'https://example.com/?a=1&b=2' });
  // The theme's colours are variables here too, and what appears step by step still does.
  expect(Object.values(read.doc.variables).map((variable) => variable.name)).toContain('Accent 1');
  expect(slideSteps(read.doc, after[2]?.id as NodeId).map((step) => step.map((layer) => [layer.name, layer.slideStepEffect]))).toEqual([[['Left column', undefined]], [['Right column', 'APPEAR']]]);
});
