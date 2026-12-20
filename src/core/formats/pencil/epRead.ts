import type { LayerPatch, TextAlign } from '../../document/schema';
import { readSvg, SvgImportError, type ImportedLayer } from '../../import/svg';
import { elements, localName, parseXml, textOf, XmlError, type XmlElement } from '../../import/xml';
import { readZip } from '../../files/zip';
import { clamp01, decodeDataUrl, FormatImportError, ImageBin, imageFill, parseHexColor, solid, warnOnce, type ImportedBoard, type ImportedDesign, type ImportedNode } from '../common';

/**
 * Evolus Pencil documents (the open-source GUI prototyping tool): the old
 * `.ep` (one XML file), and Pencil 3's `.epz` (a ZIP of `content.xml` and a
 * `page_*.xml` per page) and `.epgz` (the same as a gzipped tar). Each page
 * becomes a frame. Shapes are SVG groups that name their stencil
 * ("Evolus.Common:RoundedRect") and keep its properties: rectangles,
 * ellipses, lines, text boxes and pictures become Evora layers of their own
 * kind with their colours, borders, fonts and text; every other stencil
 * (buttons, icons, flowchart shapes…) is brought in from the SVG Pencil drew
 * for it, as editable vector layers.
 */

export interface EpReadEnvironment {
  hash: (bytes: Uint8Array) => Promise<string>;
  inflateRaw: (bytes: Uint8Array, limit?: number) => Promise<Uint8Array>;
  gunzip: (bytes: Uint8Array, limit?: number) => Promise<Uint8Array>;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

interface Ctx {
  bin: ImageBin;
  warnings: string[];
  files: Map<string, Uint8Array>;
  count: number;
}

const attr = (element: XmlElement, name: string): string | undefined => {
  for (const [key, value] of Object.entries(element.attributes)) if (localName(key) === name) return value;
  return undefined;
};

/** A shape's properties from its p:metadata. */
function propertiesOf(element: XmlElement): Map<string, string> {
  const out = new Map<string, string>();
  for (const child of elements(element)) {
    if (localName(child.name) !== 'metadata') continue;
    for (const property of elements(child)) if (localName(property.name) === 'property') out.set(attr(property, 'name') ?? '', textOf(property));
  }
  return out;
}

function matrixOf(transform: string | undefined): [number, number, number, number, number, number] {
  const match = transform ? /matrix\(([^)]*)\)/.exec(transform) : null;
  if (match) {
    const v = (match[1] as string).split(/[\s,]+/).filter(Boolean).map(Number);
    if (v.length === 6 && v.every(Number.isFinite)) return v as [number, number, number, number, number, number];
  }
  const translate = transform ? /translate\(\s*([-\d.e]+)[\s,]+([-\d.e]+)?\s*\)/.exec(transform) : null;
  if (translate) return [1, 0, 0, 1, Number(translate[1]), Number(translate[2] ?? 0)];
  return [1, 0, 0, 1, 0, 0];
}

const pair = (value: string | undefined, fallback: [number, number]): [number, number] => {
  const parts = (value ?? '').split(',').map((v) => parseFloat(v));
  return [Number.isFinite(parts[0]) ? (parts[0] as number) : fallback[0], Number.isFinite(parts[1]) ? (parts[1] as number) : fallback[1]];
};

function colorOf(value: string | undefined): { color: { r: number; g: number; b: number }; alpha: number } | null {
  if (!value) return null;
  return parseHexColor(value.trim());
}

/** "Arial|bold|italic|13px|underline" as font properties. */
function fontOf(value: string | undefined): { family: string; weight: number; italic: boolean; size: number; underline: boolean } {
  const parts = (value ?? '').split('|');
  const weightText = (parts[1] ?? 'normal').toLowerCase();
  const weight = weightText === 'bold' ? 700 : /^\d+$/.test(weightText) ? Number(weightText) : 400;
  return { family: (parts[0] ?? 'Arial').split(',')[0]?.replace(/['"]/g, '').trim() || 'Arial', weight, italic: /italic|oblique/i.test(parts[2] ?? ''), size: parseFloat(parts[3] ?? '13') || 13, underline: /underline/i.test(parts[4] ?? '') };
}

/** Rich text (HTML) as plain text with line breaks. */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n+$/, '');
}

const ALIGN: TextAlign[] = ['LEFT', 'CENTER', 'RIGHT'];

function strokeOf(props: Map<string, string>): LayerPatch {
  const style = (props.get('strokeStyle') ?? '1|').split('|');
  const weight = parseFloat(style[0] ?? '1') || 0;
  const color = colorOf(props.get('strokeColor'));
  if (!color || weight <= 0 || color.alpha === 0) return { strokes: [] };
  const dashes = (style[1] ?? '').split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  return { strokes: [solid(color.color, color.alpha)], strokeWeight: weight, strokeAlign: 'INSIDE', dashPattern: dashes.length > 0 ? dashes.map((d) => d * weight) : [] };
}

function textNode(props: Map<string, string>, text: string, box: { x: number; y: number; width: number; height: number }, align: [number, number], fixed: boolean): ImportedNode {
  const font = fontOf(props.get('textFont'));
  const color = colorOf(props.get('textColor')) ?? { color: { r: 0, g: 0, b: 0 }, alpha: 1 };
  return {
    type: 'TEXT',
    props: {
      name: text.slice(0, 40) || 'Text',
      ...box,
      characters: text,
      fontFamily: font.family,
      fontWeight: font.weight,
      italic: font.italic,
      fontSize: font.size,
      textDecoration: font.underline ? 'UNDERLINE' : 'NONE',
      textAlign: ALIGN[align[0]] ?? 'LEFT',
      verticalAlign: align[1] === 1 ? 'MIDDLE' : align[1] === 2 ? 'BOTTOM' : 'TOP',
      textAutoResize: fixed ? 'NONE' : 'WIDTH_AND_HEIGHT',
      fills: [solid(color.color, color.alpha)],
    },
    children: [],
  };
}

/** Writes an element back as XML text (for the SVG of a stencil Evora has no layer kind for). */
function serialize(element: XmlElement | string, depth = 0): string {
  if (typeof element === 'string') return element.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  if (depth > 200) return '';
  const name = element.name;
  if (localName(name) === 'metadata') return '';
  const attributes = Object.entries(element.attributes)
    .filter(([key]) => !key.startsWith('p:') && !key.startsWith('xmlns:p'))
    .map(([key, value]) => ` ${key}="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`)
    .join('');
  return `<${name}${attributes}>${element.children.map((child) => serialize(child, depth + 1)).join('')}</${name}>`;
}

function fromSvgLayers(layers: ImportedLayer[]): ImportedNode[] {
  return layers.map((layer) => ({ type: layer.type, props: layer.props, children: fromSvgLayers(layer.children) }));
}

function offsetNodes(nodes: ImportedNode[], dx: number, dy: number): void {
  for (const node of nodes) {
    if (node.type === 'GROUP') offsetNodes(node.children, dx, dy);
    else {
      node.props.x = (node.props.x ?? 0) + dx;
      node.props.y = (node.props.y ?? 0) + dy;
    }
  }
}

async function readShape(ctx: Ctx, element: XmlElement, parent: [number, number, number, number, number, number]): Promise<ImportedNode[]> {
  ctx.count++;
  if (ctx.count > 50_000) {
    warnOnce(ctx.warnings, 'Only the first 50,000 shapes were brought in.');
    return [];
  }
  const own = matrixOf(attr(element, 'transform'));
  const m: [number, number, number, number, number, number] = [
    parent[0] * own[0] + parent[2] * own[1],
    parent[1] * own[0] + parent[3] * own[1],
    parent[0] * own[2] + parent[2] * own[3],
    parent[1] * own[2] + parent[3] * own[3],
    parent[0] * own[4] + parent[2] * own[5] + parent[4],
    parent[1] * own[4] + parent[3] * own[5] + parent[5],
  ];
  const kind = attr(element, 'type');
  if (kind === 'Group') {
    const out: ImportedNode[] = [];
    for (const child of elements(element)) if (localName(child.name) === 'g') out.push(...(await readShape(ctx, child, m)));
    return out.length > 0 ? [{ type: 'GROUP', props: { name: 'Group' }, children: out }] : [];
  }
  if (kind !== 'Shape') {
    const out: ImportedNode[] = [];
    for (const child of elements(element)) if (localName(child.name) === 'g') out.push(...(await readShape(ctx, child, m)));
    return out;
  }
  const def = attr(element, 'def') ?? '';
  const stencil = def.replace(/^.*:/, '');
  const props = propertiesOf(element);
  const rotation = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
  const [bw, bh] = pair(props.get('box'), [0, 0]);
  // Pencil turns shapes about their corner; Evora about the centre: the box's corner is where Pencil puts it.
  const centre = { x: m[4] + (m[0] * bw + m[2] * bh) / 2, y: m[5] + (m[1] * bw + m[3] * bh) / 2 };
  const box = { x: centre.x - bw / 2, y: centre.y - bh / 2, width: Math.max(0.01, bw), height: Math.max(0.01, bh) };
  const common: LayerPatch = { name: stencil, rotation: Math.abs(rotation) > 0.01 ? rotation : 0 };
  const fill = colorOf(props.get('fillColor'));
  const fills = fill && fill.alpha > 0 ? [solid(fill.color, fill.alpha)] : [];
  const label = props.get('textContent') ?? props.get('label');
  const withLabel = (shape: ImportedNode): ImportedNode[] => {
    const text = label ? htmlToText(label) : '';
    if (!text.trim()) return [shape];
    const align = pair(props.get('textAlign'), [1, 1]);
    const label2 = textNode(props, text, box, [align[0], align[1]], true);
    return [{ type: 'GROUP', props: { name: stencil }, children: [shape, label2] }];
  };

  if (/^(RoundedRect|RoundedRectV2|RectWithGradient|Rectangle)$/i.test(stencil)) {
    const [radius] = pair(props.get('radius'), [0, 0]);
    return withLabel({ type: 'RECTANGLE', props: { ...common, ...box, fills, cornerRadius: radius, ...strokeOf(props) }, children: [] });
  }
  if (/oval|ellipse|circle/i.test(stencil)) return withLabel({ type: 'ELLIPSE', props: { ...common, ...box, fills, ...strokeOf(props) }, children: [] });
  if (/^(Line|2pointline|HLine|VLine)$/i.test(stencil) && bw > 0) {
    const stroke = strokeOf(props);
    return [{ type: 'LINE', props: { ...common, x: box.x, y: box.y + bh / 2, width: bw, height: 0, fills: [], ...stroke, strokeAlign: 'CENTER' }, children: [] }];
  }
  if (/^(PlainText|PlainTextV2|PlainTextV3|RichTextBox|RichTextBoxV2|Label|TextBox)$/i.test(stencil)) {
    const raw = props.get('label') ?? props.get('textContent') ?? '';
    const text = /RichText/i.test(stencil) ? htmlToText(raw) : raw;
    const fixed = props.get('fixedWidth') === 'true';
    const [width] = pair(props.get('width'), [0, 0]);
    const font = fontOf(props.get('textFont'));
    const lines = Math.max(1, text.split('\n').length);
    const height = font.size * 1.25 * lines;
    // Plain text is drawn about its first line's middle; rich text from its top.
    const top = /^PlainText/i.test(stencil) ? m[5] - font.size * 0.65 : m[5];
    const node = textNode(props, text, { x: m[4], y: top, width: fixed && width > 0 ? width : Math.max(10, text.length * font.size * 0.55), height }, pair(props.get('textAlign'), [0, 0]), false);
    if (fixed && width > 0) node.props.textAutoResize = 'HEIGHT';
    node.props.rotation = common.rotation;
    return [node];
  }
  if (/Bitmap/i.test(stencil)) {
    const data = props.get('imageData') ?? '';
    const match = /^(\d+),(\d+),(?:[\d\- ]*,[\d\- ]*,)?(.*)$/s.exec(data);
    const source = match ? (match[3] as string) : data;
    let bytes: Uint8Array | null = null;
    let mime: string | undefined;
    if (source.startsWith('data:')) {
      const decoded = decodeDataUrl(source);
      bytes = decoded?.bytes ?? null;
      mime = decoded?.mimeType;
    } else if (source.startsWith('ref://')) {
      const id = source.slice(6);
      bytes = ctx.files.get(`refs/${id}`) ?? [...ctx.files.entries()].find(([name]) => name.startsWith(`refs/${id}`))?.[1] ?? null;
    }
    if (!bytes) {
      warnOnce(ctx.warnings, 'Pictures whose data is not in the document were brought in as grey boxes.');
      return [{ type: 'RECTANGLE', props: { ...common, ...box, fills: [solid({ r: 0.8, g: 0.8, b: 0.8 })] }, children: [] }];
    }
    const { hash } = await ctx.bin.add(bytes, `${stencil}.png`, mime);
    return [{ type: 'RECTANGLE', props: { ...common, ...box, fills: [imageFill(hash, 'FILL')] }, children: [] }];
  }
  // Every other stencil: the SVG Pencil drew for it.
  let svgText: string;
  if (/SVGImage/i.test(stencil) && props.get('svgXML')) {
    const [ow, oh] = pair(props.get('originalDim'), [bw, bh]);
    const inner = (props.get('svgXML') as string).replace(/^<\?xml[^>]*>/, '');
    svgText = `<svg xmlns="${SVG_NS}" width="${bw}" height="${bh}"><g transform="scale(${bw / (ow || 1)},${bh / (oh || 1)})">${inner}</g></svg>`;
  } else {
    const body = element.children.map((child) => serialize(child)).join('');
    const w = bw || 1000;
    const h = bh || 1000;
    svgText = `<svg xmlns="${SVG_NS}" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" overflow="visible">${body}</svg>`;
  }
  try {
    const drawing = readSvg(svgText);
    for (const warning of drawing.warnings) warnOnce(ctx.warnings, `${stencil}: ${warning}`);
    const nodes = fromSvgLayers(drawing.layers);
    if (nodes.length === 0) return [];
    offsetNodes(nodes, m[4], m[5]);
    if (Math.abs(rotation) > 0.01) warnOnce(ctx.warnings, 'Turned stencils drawn from their SVG were brought in upright.');
    warnOnce(ctx.warnings, 'Stencils Evora has no layer kind for (buttons, icons, flowchart shapes…) were brought in from the drawing Pencil saved for them, as vector layers.');
    return [{ type: 'GROUP', props: { name: stencil }, children: nodes }];
  } catch (error) {
    if (!(error instanceof SvgImportError) && !(error instanceof XmlError)) throw error;
    warnOnce(ctx.warnings, `Some “${stencil}” shapes could not be read and were left out.`);
    return [];
  }
}

async function readPage(ctx: Ctx, page: XmlElement, fallbackName: string): Promise<ImportedBoard> {
  const props = new Map<string, string>();
  let content: XmlElement | undefined;
  for (const child of elements(page)) {
    if (localName(child.name) === 'Properties') for (const property of elements(child)) props.set(attr(property, 'name') ?? '', textOf(property));
    if (localName(child.name) === 'Content') content = child;
  }
  const layers: ImportedNode[] = [];
  for (const shape of content ? elements(content) : []) if (localName(shape.name) === 'g') layers.push(...(await readShape(ctx, shape, [1, 0, 0, 1, 0, 0])));
  let width = parseFloat(props.get('width') ?? '') || 0;
  let height = parseFloat(props.get('height') ?? '') || 0;
  if (width <= 0 || height <= 0) {
    // A page that grows with its content: as big as what is on it.
    let maxX = 800;
    let maxY = 600;
    const visit = (nodes: ImportedNode[]): void => {
      for (const node of nodes) {
        if (node.type === 'GROUP') visit(node.children);
        else {
          maxX = Math.max(maxX, (node.props.x ?? 0) + (node.props.width ?? 0));
          maxY = Math.max(maxY, (node.props.y ?? 0) + (node.props.height ?? 0));
        }
      }
    };
    visit(layers);
    width = width > 0 ? width : Math.ceil(maxX + 20);
    height = height > 0 ? height : Math.ceil(maxY + 20);
  }
  const background = colorOf(props.get('backgroundColor'));
  return { name: props.get('name') ?? fallbackName, width, height, fills: [solid(background?.color ?? { r: 1, g: 1, b: 1 }, background ? clamp01(background.alpha || 1) : 1)], clipsContent: true, layers };
}

/** A tar archive's files (for .epgz). */
function readTar(bytes: Uint8Array): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  let at = 0;
  const text = (start: number, length: number): string => new TextDecoder().decode(bytes.subarray(start, start + length)).replace(/\0.*$/s, '');
  while (at + 512 <= bytes.length) {
    const name = text(at, 100);
    if (!name) break;
    const size = parseInt(text(at + 124, 12).trim() || '0', 8) || 0;
    const type = String.fromCharCode(bytes[at + 156] ?? 48);
    const prefix = text(at + 345, 155);
    const full = (prefix ? `${prefix}/${name}` : name).replace(/^\.\//, '');
    if (type === '0' || type === '\0') out.set(full, bytes.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

export function looksLikeEvolusXml(text: string): boolean {
  return /<Document[\s>][^]*evolus\.vn\/Namespace\/Pencil/.test(text.slice(0, 4000));
}

/** Reads an Evolus Pencil document (.ep, .epz or .epgz). */
export async function readEpDesign(bytes: Uint8Array, env: EpReadEnvironment, name = 'Pencil'): Promise<ImportedDesign> {
  const ctx: Ctx = { bin: new ImageBin(env.hash), warnings: [], files: new Map(), count: 0 };
  let documentXml: string;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    for (const entry of await readZip(bytes, env.inflateRaw, 512 * 2 ** 20)) ctx.files.set(entry.name.replace(/^\.\//, ''), entry.bytes);
  } else if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    ctx.files = readTar(await env.gunzip(bytes, 512 * 2 ** 20));
  }
  if (ctx.files.size > 0) {
    const content = ctx.files.get('content.xml');
    if (!content) throw new FormatImportError('This Pencil archive has no content.xml.');
    documentXml = new TextDecoder().decode(content);
  } else documentXml = new TextDecoder().decode(bytes);
  let root: XmlElement;
  try {
    root = parseXml(documentXml);
  } catch (error) {
    throw new FormatImportError(`This Pencil document could not be read: ${error instanceof Error ? error.message : ''}`);
  }
  if (localName(root.name) !== 'Document') throw new FormatImportError('This is not a Pencil document.');
  const pagesElement = elements(root).find((e) => localName(e.name) === 'Pages');
  const boards: ImportedBoard[] = [];
  let index = 0;
  for (const page of pagesElement ? elements(pagesElement) : []) {
    index++;
    const href = attr(page, 'href');
    if (href) {
      const file = ctx.files.get(href);
      if (!file) {
        warnOnce(ctx.warnings, `A page file (${href}) is missing from the archive.`);
        continue;
      }
      boards.push(await readPage(ctx, parseXml(new TextDecoder().decode(file)), `Page ${index}`));
    } else boards.push(await readPage(ctx, page, `Page ${index}`));
  }
  if (boards.length === 0) throw new FormatImportError('This Pencil document has no pages.');
  return { format: 'Evolus Pencil', pages: [{ name, boards }], images: ctx.bin.images, warnings: ctx.warnings };
}
