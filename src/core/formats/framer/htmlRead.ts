import { gradientHandles } from '../../document/factory';
import type { CounterAxisAlign, Effect, LayerPatch, Paint, PrimaryAxisAlign, TextAlign, TextStyleRange } from '../../document/schema';
import { readSvg, SvgImportError, type ImportedLayer } from '../../import/svg';
import { clamp01, decodeDataUrl, ImageBin, imageFill, parseCssColor, solid, warnOnce, type ImportedDesign, type ImportedNode } from '../common';

/**
 * Web pages as layers, for sites made with Framer (its published pages, saved
 * from a browser) and any other HTML: the page is laid out by the browser in
 * a sandbox (no scripts run), and what it shows is read element by element
 * into a snapshot (`HtmlSnapshot`, made in `src/persistence/formats/html.ts`).
 * This turns the snapshot into Evora layers: boxes with a background, border,
 * shadow or clipping become frames (flex containers Auto Layout frames with
 * their direction, gap, padding and alignment), text becomes text with its
 * font, size, weight, colour, spacing and the styles of its parts, pictures
 * become image fills, inline SVG becomes vectors. Framer's layer names
 * (`data-framer-name`) name the layers.
 */

export interface HtmlRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HtmlTextRun {
  start: number;
  end: number;
  style: Record<string, string>;
  href?: string;
}

export interface HtmlSnapshotNode {
  tag: string;
  name?: string;
  rect: HtmlRect;
  /** Computed CSS, kebab-case names ("background-color"). */
  style: Record<string, string>;
  /** For an element whose content is text (with inline parts): the text, where it is, and its styled parts. */
  text?: { content: string; rect: HtmlRect; runs: HtmlTextRun[] };
  /** For an <img> (or a background picture): the address of the picture. */
  image?: string;
  /** For an inline <svg>: its markup. */
  svg?: string;
  children: HtmlSnapshotNode[];
}

export interface HtmlSnapshot {
  title: string;
  /** The width the page was laid out at, and its full height. */
  width: number;
  height: number;
  root: HtmlSnapshotNode;
}

export interface HtmlReadOptions {
  hash: (bytes: Uint8Array) => Promise<string>;
  /** The bytes of a picture by its address (files of a saved page or a ZIP; data: addresses are read here). */
  files?: (url: string) => Uint8Array | null;
  name?: string;
}

interface Ctx {
  bin: ImageBin;
  warnings: string[];
  files: (url: string) => Uint8Array | null;
  count: number;
  missingImages: number;
}

const px = (value: string | undefined, fallback = 0): number => {
  const n = parseFloat(value ?? '');
  return Number.isFinite(n) ? n : fallback;
};

/** Each comma-separated part of a CSS value, ignoring commas inside brackets. */
function splitTop(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) {
      out.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(value.slice(start).trim());
  return out.filter(Boolean);
}

function shadowsOf(value: string | undefined): Effect[] {
  if (!value || value === 'none') return [];
  const out: Effect[] = [];
  for (const part of splitTop(value)) {
    const colorMatch = /(rgba?\([^)]*\)|#[0-9a-f]{3,8}\b)/i.exec(part);
    const color = colorMatch ? parseCssColor(colorMatch[1]) : { color: { r: 0, g: 0, b: 0 }, alpha: 1 };
    const numbers = part.replace(colorMatch?.[0] ?? '', '').match(/-?[\d.]+px|-?[\d.]+(?=\s|$)/g)?.map((v) => parseFloat(v)) ?? [];
    const [x = 0, y = 0, blur = 0, spread = 0] = numbers;
    if (!color) continue;
    out.push({ type: /\binset\b/.test(part) ? 'INNER_SHADOW' : 'DROP_SHADOW', color: color.color, opacity: color.alpha, offsetX: x, offsetY: y, blur, spread, visible: true });
  }
  return out;
}

function gradientOf(value: string): Paint | null {
  const match = /^(repeating-)?(linear|radial)-gradient\((.*)\)$/s.exec(value.trim());
  if (!match) return null;
  const parts = splitTop(match[3] as string);
  let angle = 180;
  if (match[2] === 'linear' && parts[0] && !/(rgb|#|hsl)/i.test(parts[0])) {
    const head = parts.shift() as string;
    const deg = /(-?[\d.]+)deg/.exec(head);
    if (deg) angle = parseFloat(deg[1] as string);
    else if (/to top/.test(head)) angle = 0;
    else if (/to right/.test(head)) angle = 90;
    else if (/to left/.test(head)) angle = 270;
  } else if (match[2] === 'radial' && parts[0] && !/(rgb|#|hsl)/i.test(parts[0])) parts.shift();
  const stops = parts
    .map((part, index) => {
      const colorMatch = /(rgba?\([^)]*\)|#[0-9a-f]{3,8}\b|[a-z]+)/i.exec(part);
      const color = colorMatch ? parseCssColor(colorMatch[1]) : null;
      const pos = /([\d.]+)%/.exec(part.replace(colorMatch?.[0] ?? '', ''));
      return color ? { position: pos ? clamp01(parseFloat(pos[1] as string) / 100) : parts.length > 1 ? index / (parts.length - 1) : 0, color: color.color, opacity: color.alpha } : null;
    })
    .filter((s): s is NonNullable<typeof s> => s !== null);
  if (stops.length < 2) return null;
  // CSS: 0deg points up, turning clockwise; Evora's angle runs clockwise from pointing right.
  const handles = match[2] === 'linear' ? gradientHandles(angle - 90) : { from: { x: 0.5, y: 0.5 }, to: { x: 1, y: 0.5 } };
  return { type: match[2] === 'linear' ? 'GRADIENT_LINEAR' : 'GRADIENT_RADIAL', stops, ...handles, opacity: 1, visible: true };
}

async function imagePaint(ctx: Ctx, url: string, fit: string | undefined): Promise<Paint> {
  let bytes: Uint8Array | null = null;
  let mime: string | undefined;
  if (url.startsWith('data:')) {
    const decoded = decodeDataUrl(url);
    bytes = decoded?.bytes ?? null;
    mime = decoded?.mimeType;
  } else bytes = ctx.files(url);
  if (!bytes) {
    ctx.missingImages++;
    return solid({ r: 0.85, g: 0.85, b: 0.85 });
  }
  const { hash } = await ctx.bin.add(bytes, url.replace(/[?#].*$/, '').replace(/^.*\//, '') || 'image', mime);
  return imageFill(hash, fit === 'contain' || fit === 'scale-down' ? 'FIT' : 'FILL');
}

async function backgroundOf(ctx: Ctx, style: Record<string, string>): Promise<Paint[]> {
  const fills: Paint[] = [];
  const color = parseCssColor(style['background-color']);
  if (color && color.alpha > 0) fills.push(solid(color.color, color.alpha));
  const image = style['background-image'];
  if (image && image !== 'none') {
    for (const layer of splitTop(image).reverse()) {
      const url = /url\(["']?([^"')]+)["']?\)/.exec(layer);
      if (url) fills.push(await imagePaint(ctx, url[1] as string, style['background-size'] === 'contain' ? 'contain' : 'cover'));
      else {
        const gradient = gradientOf(layer);
        if (gradient) fills.push(gradient);
        else warnOnce(ctx.warnings, 'Some CSS backgrounds (conic gradients, image-set…) were left out.');
      }
    }
  }
  return fills;
}

function bordersOf(style: Record<string, string>): LayerPatch {
  const sides = ['top', 'right', 'bottom', 'left'].map((side) => ({ width: style[`border-${side}-style`] === 'none' ? 0 : px(style[`border-${side}-width`]), color: parseCssColor(style[`border-${side}-color`]), style: style[`border-${side}-style`] }));
  const visible = sides.filter((s) => s.width > 0 && s.color && s.color.alpha > 0);
  if (visible.length === 0) return {};
  const first = visible[0] as (typeof sides)[number];
  const props: LayerPatch = { strokes: [solid(first.color!.color, first.color!.alpha)], strokeAlign: 'INSIDE', strokeWeight: first.width };
  if (!sides.every((s) => s.width === first.width)) {
    props.strokeSides = { top: sides[0]?.width ?? 0, right: sides[1]?.width ?? 0, bottom: sides[2]?.width ?? 0, left: sides[3]?.width ?? 0 };
    props.strokeWeight = Math.max(...sides.map((s) => s.width));
  }
  if (first.style === 'dashed') props.dashPattern = [first.width * 3, first.width * 2];
  if (first.style === 'dotted') props.dashPattern = [first.width, first.width];
  return props;
}

function radiiOf(style: Record<string, string>, rect: HtmlRect): LayerPatch {
  const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((c) => {
    const raw = style[`border-${c}-radius`] ?? '0';
    const value = raw.endsWith('%') ? (parseFloat(raw) / 100) * Math.min(rect.width, rect.height) : px(raw.split(' ')[0]);
    return Math.min(value, Math.min(rect.width, rect.height) / 2);
  }) as [number, number, number, number];
  if (corners.every((c) => c === 0)) return {};
  return corners.every((c) => c === corners[0]) ? { cornerRadius: corners[0] } : { cornerRadius: corners[0], cornerRadii: corners };
}

const rotationOf = (transform: string | undefined): number => {
  if (!transform || transform === 'none') return 0;
  const m = /matrix\(([^)]*)\)/.exec(transform);
  if (!m) return 0;
  const [a = 1, b = 0] = (m[1] as string).split(',').map(Number);
  return (Math.atan2(b, a) * 180) / Math.PI;
};

function fontProps(style: Record<string, string>): LayerPatch {
  const family = (style['font-family'] ?? 'Inter').split(',')[0]?.replace(/["']/g, '').trim() || 'Inter';
  const size = px(style['font-size'], 16);
  const lh = style['line-height'];
  const color = parseCssColor(style.color) ?? { color: { r: 0, g: 0, b: 0 }, alpha: 1 };
  const transform = style['text-transform'];
  const decoration = style['text-decoration-line'] ?? style['text-decoration'] ?? '';
  const align = style['text-align'];
  // Framer names its own font families like "Inter Display" in a variable; the first family is used.
  return {
    fontFamily: family.replace(/^"(.*)"$/, '$1'),
    fontSize: size,
    fontWeight: Math.min(900, Math.max(100, Math.round(px(style['font-weight'], 400) / 100) * 100)),
    italic: style['font-style'] === 'italic' || style['font-style'] === 'oblique',
    lineHeight: lh && lh !== 'normal' ? px(lh, size * 1.2) : null,
    letterSpacing: style['letter-spacing'] && style['letter-spacing'] !== 'normal' ? px(style['letter-spacing']) : 0,
    textAlign: (align === 'center' ? 'CENTER' : align === 'right' || align === 'end' ? 'RIGHT' : align === 'justify' ? 'JUSTIFIED' : 'LEFT') as TextAlign,
    textCase: transform === 'uppercase' ? 'UPPER' : transform === 'lowercase' ? 'LOWER' : transform === 'capitalize' ? 'TITLE' : 'ORIGINAL',
    textDecoration: /underline/.test(decoration) ? 'UNDERLINE' : /line-through/.test(decoration) ? 'STRIKETHROUGH' : 'NONE',
    fills: [solid(color.color, color.alpha)],
  } as LayerPatch;
}

function textLayer(node: HtmlSnapshotNode, origin: { x: number; y: number }): ImportedNode | null {
  const text = node.text;
  if (!text || !text.content.trim()) return null;
  const props = fontProps(node.style);
  const ranges: TextStyleRange[] = [];
  for (const run of text.runs) {
    const own = fontProps(run.style);
    const range: TextStyleRange = { start: run.start, end: run.end };
    if (own.fontFamily !== props.fontFamily) range.fontFamily = own.fontFamily;
    if (own.fontSize !== props.fontSize) range.fontSize = own.fontSize;
    if (own.fontWeight !== props.fontWeight) range.fontWeight = own.fontWeight;
    if (own.italic !== props.italic) range.italic = own.italic;
    if (own.textDecoration !== props.textDecoration) range.textDecoration = own.textDecoration;
    const a = own.fills?.[0];
    const b = props.fills?.[0];
    if (a && b && a.type === 'SOLID' && b.type === 'SOLID' && (a.color.r !== b.color.r || a.color.g !== b.color.g || a.color.b !== b.color.b)) range.color = a.color;
    if (run.href && /^(https?:|mailto:|tel:)/.test(run.href)) range.hyperlink = run.href;
    if (range.end > range.start && Object.keys(range).length > 2) ranges.push(range);
  }
  const lines = Math.max(1, Math.round(text.rect.height / ((props.lineHeight as number | null) ?? (props.fontSize as number) * 1.2)));
  return {
    type: 'TEXT',
    props: {
      ...props,
      name: node.name ?? text.content.slice(0, 40),
      x: text.rect.x - origin.x,
      y: text.rect.y - origin.y,
      // A little room, as fonts here may be wider than the browser's.
      width: Math.ceil(text.rect.width + 1),
      height: Math.max(1, text.rect.height),
      characters: text.content,
      textAutoResize: lines > 1 ? 'HEIGHT' : 'WIDTH_AND_HEIGHT',
      styleRanges: ranges,
    } as LayerPatch,
    children: [],
  };
}

const JUSTIFY: Record<string, PrimaryAxisAlign> = { 'flex-start': 'MIN', start: 'MIN', normal: 'MIN', left: 'MIN', center: 'CENTER', 'flex-end': 'MAX', end: 'MAX', right: 'MAX', 'space-between': 'SPACE_BETWEEN', 'space-around': 'SPACE_AROUND', 'space-evenly': 'SPACE_EVENLY' };
const ALIGN: Record<string, CounterAxisAlign> = { 'flex-start': 'MIN', start: 'MIN', normal: 'STRETCH', stretch: 'STRETCH', center: 'CENTER', 'flex-end': 'MAX', end: 'MAX', baseline: 'BASELINE' };

function fromSvg(layers: ImportedLayer[]): ImportedNode[] {
  return layers.map((layer) => ({ type: layer.type, props: layer.props, children: fromSvg(layer.children) }));
}

async function readElement(ctx: Ctx, node: HtmlSnapshotNode, origin: { x: number; y: number }, inFlex: boolean): Promise<ImportedNode[]> {
  ctx.count++;
  if (ctx.count > 30_000) {
    warnOnce(ctx.warnings, 'Only the first 30,000 elements of the page were brought in.');
    return [];
  }
  const style = node.style;
  if (style.display === 'none' || style.visibility === 'hidden' || node.rect.width < 0 || node.rect.height < 0) return [];
  const rect = node.rect;
  const name = node.name ?? node.tag.toLowerCase();
  const opacity = clamp01(px(style.opacity, 1));
  const absolute = inFlex && (style.position === 'absolute' || style.position === 'fixed');
  if (style.position === 'fixed') warnOnce(ctx.warnings, 'Fixed-position elements were placed where they are at the top of the page.');

  if (node.svg) {
    try {
      const drawing = readSvg(node.svg);
      const scaleX = drawing.width > 0 ? rect.width / drawing.width : 1;
      const scaleY = drawing.height > 0 ? rect.height / drawing.height : 1;
      if (Math.abs(scaleX - 1) > 0.01 || Math.abs(scaleY - 1) > 0.01) warnOnce(ctx.warnings, 'Inline SVG drawn at another size than its own was brought in at its own size inside a frame of the page’s size.');
      return [{ type: 'FRAME', props: { name, x: rect.x - origin.x, y: rect.y - origin.y, width: Math.max(1, rect.width), height: Math.max(1, rect.height), fills: [], clipsContent: false, opacity, layoutPositioning: absolute ? 'ABSOLUTE' : undefined }, children: fromSvg(drawing.layers) }];
    } catch (error) {
      if (!(error instanceof SvgImportError)) throw error;
      warnOnce(ctx.warnings, 'Some inline SVG could not be read and was left out.');
      return [];
    }
  }
  if (node.image !== undefined) {
    const fills = [await imagePaint(ctx, node.image, style['object-fit'])];
    return [{ type: 'RECTANGLE', props: { name, x: rect.x - origin.x, y: rect.y - origin.y, width: Math.max(1, rect.width), height: Math.max(1, rect.height), fills, opacity, ...radiiOf(style, rect), ...bordersOf(style), effects: shadowsOf(style['box-shadow']), layoutPositioning: absolute ? 'ABSOLUTE' : undefined }, children: [] }];
  }

  const fills = await backgroundOf(ctx, style);
  const borders = bordersOf(style);
  const effects = shadowsOf(style['box-shadow']);
  const clips = /hidden|clip|auto|scroll/.test(`${style['overflow-x'] ?? ''} ${style['overflow-y'] ?? ''} ${style.overflow ?? ''}`);
  const flex = /flex/.test(style.display ?? '');
  const grid = /grid/.test(style.display ?? '');
  const blur = /blur\(([\d.]+)px\)/.exec(style['backdrop-filter'] ?? style['-webkit-backdrop-filter'] ?? '');
  if (blur) effects.push({ type: 'BACKGROUND_BLUR', radius: parseFloat(blur[1] as string), blurType: 'NORMAL', visible: true } as Effect);
  const layerBlur = /blur\(([\d.]+)px\)/.exec(style.filter ?? '');
  if (layerBlur) effects.push({ type: 'LAYER_BLUR', radius: parseFloat(layerBlur[1] as string), blurType: 'NORMAL', visible: true } as Effect);
  // A flex item keeps its box, or the layout would place what is in it instead.
  const isBox = inFlex || fills.length > 0 || borders.strokes !== undefined || effects.length > 0 || (clips && node.children.length > 0) || flex || node.tag === 'BODY';
  const rotation = rotationOf(style.transform);
  if (rotation !== 0) warnOnce(ctx.warnings, 'Turned elements were brought in upright at the size of the box they cover.');
  if (grid) warnOnce(ctx.warnings, 'CSS grid containers were brought in with their children where the browser put them.');

  const inner = isBox ? { x: rect.x, y: rect.y } : origin;
  const children: ImportedNode[] = [];
  const text = textLayer(node, inner);
  if (text) children.push(text);
  // Children in paint order: positioned ones with a higher z-index last.
  const ordered = [...node.children].sort((a, b) => px(a.style['z-index'], 0) - px(b.style['z-index'], 0));
  for (const child of ordered) children.push(...(await readElement(ctx, child, inner, isBox && flex)));
  if (!isBox) {
    if (opacity < 1) for (const child of children) child.props.opacity = (child.props.opacity ?? 1) * opacity;
    if (absolute) for (const child of children) child.props.layoutPositioning = 'ABSOLUTE';
    return children;
  }
  const props: LayerPatch = {
    name,
    x: rect.x - origin.x,
    y: rect.y - origin.y,
    width: Math.max(1, rect.width),
    height: Math.max(1, rect.height),
    fills,
    ...borders,
    ...radiiOf(style, rect),
    effects,
    opacity,
    clipsContent: clips,
    layoutPositioning: absolute ? 'ABSOLUTE' : undefined,
  } as LayerPatch;
  if (flex && children.length > 0 && !text) {
    const column = /column/.test(style['flex-direction'] ?? '');
    Object.assign(props, {
      layoutMode: column ? 'VERTICAL' : 'HORIZONTAL',
      itemsReversed: /reverse/.test(style['flex-direction'] ?? ''),
      layoutWrap: /^wrap/.test(style['flex-wrap'] ?? '') ? 'WRAP' : 'NO_WRAP',
      itemSpacing: px(column ? style['row-gap'] : style['column-gap'], 0),
      counterAxisSpacing: px(column ? style['column-gap'] : style['row-gap'], 0),
      paddingTop: px(style['padding-top']),
      paddingRight: px(style['padding-right']),
      paddingBottom: px(style['padding-bottom']),
      paddingLeft: px(style['padding-left']),
      primaryAxisAlignItems: JUSTIFY[style['justify-content'] ?? 'normal'] ?? 'MIN',
      counterAxisAlignItems: (ALIGN[style['align-items'] ?? 'normal'] ?? 'MIN') === 'STRETCH' ? 'MIN' : ALIGN[style['align-items'] ?? 'normal'] ?? 'MIN',
    });
  }
  return [{ type: 'FRAME', props, children }];
}

/** Turns a page snapshot into one frame of the page's size. */
export async function readHtmlDesign(snapshot: HtmlSnapshot, options: HtmlReadOptions): Promise<ImportedDesign> {
  const ctx: Ctx = { bin: new ImageBin(options.hash), warnings: [], files: options.files ?? (() => null), count: 0, missingImages: 0 };
  const root = snapshot.root;
  const fills = await backgroundOf(ctx, root.style);
  const children: ImportedNode[] = [];
  const text = textLayer(root, { x: 0, y: 0 });
  if (text) children.push(text);
  for (const child of root.children) children.push(...(await readElement(ctx, child, { x: 0, y: 0 }, false)));
  if (ctx.missingImages > 0) warnOnce(ctx.warnings, `${ctx.missingImages === 1 ? 'One picture is' : `${ctx.missingImages} pictures are`} not inside the file (it is on the web) and was brought in as a grey fill. To bring pictures, save the page with your browser's "Save Page As… (complete)", put the page and its folder in a ZIP file, and import that.`);
  warnOnce(ctx.warnings, 'Text is set in the fonts installed here: where a site’s own fonts are missing, lines may be a little longer or shorter.');
  const name = options.name ?? (snapshot.title || 'Web page');
  return {
    format: 'Web page (HTML)',
    pages: [{ name, boards: [{ name, width: Math.max(1, Math.round(snapshot.width)), height: Math.max(1, Math.round(snapshot.height)), fills: fills.length > 0 ? fills : [solid({ r: 1, g: 1, b: 1 })], clipsContent: true, layers: children }] }],
    images: ctx.bin.images,
    warnings: ctx.warnings,
  };
}
