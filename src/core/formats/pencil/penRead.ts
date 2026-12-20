import { gradientHandles } from '../../document/factory';
import type { CounterAxisAlign, Effect, LayerPatch, LayoutSizing, Paint, PrimaryAxisAlign, TextAlign } from '../../document/schema';
import { parsePathData, transformSubpaths } from '../../import/pathData';
import { clamp01, decodeDataUrl, finite, FormatImportError, ImageBin, imageFill, parseHexColor, solid, vectorFromSubpaths, warnOnce, type ImportedBoard, type ImportedDesign, type ImportedDesignPage, type ImportedNode } from '../common';

/**
 * Pencil (pencil.dev) design files (.pen): JSON with pages of frames,
 * groups, rectangles, ellipses, polygons, paths, text, notes, icons and
 * component instances ("ref"), styled with fills (colours, gradients,
 * images), strokes, effects and flex-like layout. Frames with a layout become
 * Auto Layout frames (direction, gap, padding, alignment, fit and fill
 * sizing); variables ("$name") are resolved to their default values;
 * component instances become copies of their component with the overrides
 * laid over. Older files (format 2.x before pages) keep their nodes at the top
 * level and are read too.
 */

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

export function isPenJson(value: unknown): value is Json {
  return isObj(value) && typeof value.version === 'string' && Array.isArray(value.children);
}

interface Ctx {
  variables: Map<string, unknown>;
  byId: Map<string, Json>;
  bin: ImageBin;
  warnings: string[];
  files: (path: string) => Uint8Array | null;
  count: number;
  depth: number;
}

/** A value, with a variable ("$name") resolved to its value (the one for no theme, else the first). */
function resolve(ctx: Ctx, value: unknown): unknown {
  for (let step = 0; step < 8 && typeof value === 'string' && value.startsWith('$'); step++) {
    const found = ctx.variables.get(value.slice(1));
    if (found === undefined) {
      warnOnce(ctx.warnings, `The variable “${value}” is not defined in the file; its value was left out.`);
      return undefined;
    }
    value = found;
  }
  return value;
}

const numberOf = (ctx: Ctx, value: unknown, fallback: number): number => finite(resolve(ctx, value), fallback);

function colorPaint(ctx: Ctx, value: unknown): Paint | null {
  const parsed = parseHexColor(resolve(ctx, value));
  return parsed ? solid(parsed.color, parsed.alpha) : null;
}

async function paintOf(ctx: Ctx, raw: unknown): Promise<Paint | null> {
  const value = resolve(ctx, raw);
  if (typeof value === 'string') return colorPaint(ctx, value);
  if (!isObj(value)) return null;
  const enabled = resolve(ctx, value.enabled) !== false;
  let paint: Paint | null = null;
  switch (value.type) {
    case 'color':
      paint = colorPaint(ctx, value.color);
      break;
    case 'gradient':
    case 'linear_gradient':
    case 'radial_gradient':
    case 'angular_gradient': {
      const kind = value.type === 'gradient' ? String(value.gradientType ?? 'linear') : String(value.type).replace('_gradient', '');
      const stops = list(value.colors ?? value.stops)
        .filter(isObj)
        .map((stop) => {
          const c = parseHexColor(resolve(ctx, stop.color));
          return c ? { position: clamp01(numberOf(ctx, stop.position, 0)), color: c.color, opacity: c.alpha } : null;
        })
        .filter((s): s is NonNullable<typeof s> => s !== null)
        .sort((a, b) => a.position - b.position);
      if (stops.length === 0) break;
      if (stops.length === 1) stops.push({ ...(stops[0] as (typeof stops)[number]), position: 1 });
      const type = kind === 'radial' ? 'GRADIENT_RADIAL' : kind === 'angular' ? 'GRADIENT_ANGULAR' : 'GRADIENT_LINEAR';
      // Pencil turns gradients counter-clockwise from pointing up; Evora's angle runs clockwise from pointing right.
      const rotation = numberOf(ctx, value.rotation, 0);
      const handles = type === 'GRADIENT_LINEAR' ? gradientHandles(90 - rotation) : (() => {
        const centre = isObj(value.center) ? { x: finite(value.center.x, 0.5), y: finite(value.center.y, 0.5) } : { x: 0.5, y: 0.5 };
        const size = isObj(value.size) ? numberOf(ctx, value.size.width, 1) : 1;
        return { from: centre, to: { x: centre.x + size / 2, y: centre.y } };
      })();
      paint = { type, stops, ...handles, opacity: clamp01(numberOf(ctx, value.opacity, 1)), visible: true };
      break;
    }
    case 'image': {
      const url = typeof value.url === 'string' ? value.url : '';
      let bytes: Uint8Array | null = null;
      let mime: string | undefined;
      if (url.startsWith('data:')) {
        const decoded = decodeDataUrl(url);
        bytes = decoded?.bytes ?? null;
        mime = decoded?.mimeType;
      } else if (url) bytes = ctx.files(url);
      if (!bytes) {
        warnOnce(ctx.warnings, `Pictures that are not inside the file (${url || 'no address'}) were brought in as grey fills.`);
        paint = solid({ r: 0.8, g: 0.8, b: 0.8 });
        break;
      }
      const { hash } = await ctx.bin.add(bytes, url.replace(/^.*\//, '') || 'image', mime);
      const mode = value.mode === 'contain' ? 'FIT' : 'FILL';
      if (value.mode === 'stretch') warnOnce(ctx.warnings, 'Stretched pictures were brought in as filling their layer.');
      paint = imageFill(hash, mode, numberOf(ctx, value.opacity, 1));
      break;
    }
    case 'mesh_gradient':
    case 'shader':
      warnOnce(ctx.warnings, `${value.type === 'shader' ? 'Shader' : 'Mesh gradient'} fills were brought in as their first colour.`);
      paint = colorPaint(ctx, list(value.colors)[0] ?? '#cccccc');
      break;
    default:
      return null;
  }
  if (paint && !enabled) paint = { ...paint, visible: false };
  return paint;
}

async function paintsOf(ctx: Ctx, raw: unknown): Promise<Paint[]> {
  const out: Paint[] = [];
  for (const item of list(resolve(ctx, raw))) {
    const paint = await paintOf(ctx, item);
    if (paint) out.push(paint);
  }
  return out;
}

function effectsOf(ctx: Ctx, raw: unknown): Effect[] {
  const out: Effect[] = [];
  for (const item of list(resolve(ctx, raw))) {
    if (!isObj(item)) continue;
    const visible = resolve(ctx, item.enabled) !== false;
    if (item.type === 'shadow') {
      const c = parseHexColor(resolve(ctx, item.color)) ?? { color: { r: 0, g: 0, b: 0 }, alpha: 0.25 };
      const offset = isObj(item.offset) ? item.offset : {};
      out.push({ type: item.shadowType === 'inner' ? 'INNER_SHADOW' : 'DROP_SHADOW', color: c.color, opacity: c.alpha, offsetX: numberOf(ctx, offset.x, 0), offsetY: numberOf(ctx, offset.y, 0), blur: numberOf(ctx, item.blur, 0), spread: numberOf(ctx, item.spread, 0), visible });
    } else if (item.type === 'blur' || item.type === 'background_blur') {
      out.push({ type: item.type === 'blur' ? 'LAYER_BLUR' : 'BACKGROUND_BLUR', radius: numberOf(ctx, item.radius, 4), blurType: 'NORMAL', visible } as Effect);
    } else if (item.type === 'glass') {
      out.push({ type: 'BACKGROUND_BLUR', radius: numberOf(ctx, item.blur, 8), blurType: 'NORMAL', visible } as Effect);
      warnOnce(ctx.warnings, 'Glass effects were brought in as background blurs.');
    } else if (typeof item.type === 'string') warnOnce(ctx.warnings, `“${item.type}” effects were left out.`);
  }
  return out;
}

/** A size: a number, or fit_content / fill_container (with a fallback number in brackets). */
function sizeOf(ctx: Ctx, raw: unknown, fallback: number): { size: number; sizing: LayoutSizing } {
  const value = resolve(ctx, raw);
  if (typeof value === 'number' && Number.isFinite(value)) return { size: value, sizing: 'FIXED' };
  if (typeof value === 'string') {
    const match = /^(fit_content|fill_container)(?:\(([\d.]+)\))?$/.exec(value.trim());
    if (match) return { size: match[2] ? parseFloat(match[2]) : fallback, sizing: match[1] === 'fill_container' ? 'FILL' : 'HUG' };
  }
  return { size: fallback, sizing: 'FIXED' };
}

const JUSTIFY: Record<string, PrimaryAxisAlign> = { start: 'MIN', center: 'CENTER', end: 'MAX', space_between: 'SPACE_BETWEEN', space_around: 'SPACE_AROUND', space_evenly: 'SPACE_EVENLY' };
const ALIGN: Record<string, CounterAxisAlign> = { start: 'MIN', center: 'CENTER', end: 'MAX', stretch: 'STRETCH' };
const TEXT_ALIGN: Record<string, TextAlign> = { left: 'LEFT', center: 'CENTER', right: 'RIGHT', justify: 'JUSTIFIED' };
const WEIGHTS: Record<string, number> = { thin: 100, extralight: 200, light: 300, normal: 400, regular: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 };

async function strokeProps(ctx: Ctx, node: Json): Promise<LayerPatch> {
  const props: LayerPatch = {};
  const raw = node.stroke;
  // Older files: one object with its paint, thickness and alignment.
  const legacy = isObj(raw) && !('type' in raw) && ('thickness' in raw || 'fill' in raw || 'align' in raw);
  const source: Json = legacy ? (raw as Json) : node;
  const paints = await paintsOf(ctx, legacy ? (raw as Json).fill : raw);
  if (paints.length === 0) return props;
  props.strokes = paints;
  const width = resolve(ctx, legacy ? source.thickness : node.strokeWidth);
  if (isObj(width)) {
    const side = (k: string): number => numberOf(ctx, width[k], 0);
    props.strokeSides = { top: side('top'), right: side('right'), bottom: side('bottom'), left: side('left') };
    props.strokeWeight = Math.max(side('top'), side('right'), side('bottom'), side('left'));
  } else props.strokeWeight = finite(width, 1);
  const align = String(resolve(ctx, legacy ? source.align : node.strokeAlignment) ?? 'center');
  props.strokeAlign = align === 'inner' || align === 'inside' ? 'INSIDE' : align === 'outer' || align === 'outside' ? 'OUTSIDE' : 'CENTER';
  const cap = String(resolve(ctx, legacy ? source.cap : node.strokeLinecap) ?? 'butt');
  props.strokeCap = cap === 'round' ? 'ROUND' : cap === 'square' ? 'SQUARE' : 'NONE';
  const join = String(resolve(ctx, legacy ? source.join : node.strokeLinejoin) ?? 'miter');
  props.strokeJoin = join === 'round' ? 'ROUND' : join === 'bevel' ? 'BEVEL' : 'MITER';
  const dash = resolve(ctx, legacy ? source.dash : node.strokeDash);
  if (Array.isArray(dash)) props.dashPattern = dash.map((d) => finite(d, 0));
  return props;
}

/** Overrides of a component instance laid over a copy of the component. */
function applyOverrides(target: Json, overrides: Json): Json {
  const copy = JSON.parse(JSON.stringify(target)) as Json;
  const byPath = (node: Json, path: string[]): Json | null => {
    if (path.length === 0) return node;
    const [head, ...rest] = path;
    const child = list(node.children).filter(isObj).find((c) => c.id === head);
    return child ? byPath(child, rest) : null;
  };
  for (const [path, change] of Object.entries(overrides)) {
    if (!isObj(change)) continue;
    const found = byPath(copy, path.split('/'));
    if (!found) continue;
    // A replacement has a type of its own; otherwise properties are laid over.
    if (typeof change.type === 'string' && change.type !== found.type) {
      for (const key of Object.keys(found)) if (key !== 'id') delete found[key];
    }
    Object.assign(found, change);
  }
  return copy;
}

async function readNode(ctx: Ctx, raw: unknown, parentLayout: boolean): Promise<ImportedNode | null> {
  if (!isObj(raw)) return null;
  ctx.count++;
  if (ctx.count > 50_000 || ctx.depth > 100) {
    warnOnce(ctx.warnings, 'Only the first 50,000 layers were brought in.');
    return null;
  }
  let node = raw;
  if (node.type === 'ref') {
    const target = typeof node.ref === 'string' ? ctx.byId.get(node.ref) : undefined;
    if (!target) {
      warnOnce(ctx.warnings, 'Component instances whose component is not in the file were left out.');
      return null;
    }
    warnOnce(ctx.warnings, 'Component instances were brought in as copies of their component (not linked to it).');
    const { type: _t, ref: _r, descendants, id: _i, ...own } = node;
    node = { ...applyOverrides(target, isObj(descendants) ? descendants : {}), ...own, reusable: false };
    if (node.variant) warnOnce(ctx.warnings, 'Variant choices of instances were left out.');
  }
  ctx.depth++;
  try {
    const props: LayerPatch = { name: typeof node.name === 'string' ? node.name : String(node.type ?? 'Layer') };
    props.x = numberOf(ctx, node.x, 0);
    props.y = numberOf(ctx, node.y, 0);
    props.rotation = -numberOf(ctx, node.rotation, 0);
    props.opacity = clamp01(numberOf(ctx, node.opacity, 1));
    if (resolve(ctx, node.enabled) === false || node.visible === false) props.visible = false;
    if (parentLayout && (node.position === 'absolute' || node.layoutPositioning === 'absolute')) props.layoutPositioning = 'ABSOLUTE';
    const w = sizeOf(ctx, node.width, 100);
    const h = sizeOf(ctx, node.height, 100);
    props.width = Math.max(0.01, w.size);
    props.height = Math.max(0.01, h.size);
    if (w.sizing !== 'FIXED') props.layoutSizingHorizontal = w.sizing;
    if (h.sizing !== 'FIXED') props.layoutSizingVertical = h.sizing;
    if (node.effect !== undefined) props.effects = effectsOf(ctx, node.effect);
    const radius = resolve(ctx, node.cornerRadius);
    if (Array.isArray(radius)) {
      const r = radius.map((v) => numberOf(ctx, v, 0)) as [number, number, number, number];
      props.cornerRadius = r[0] ?? 0;
      if (!r.every((v) => v === r[0])) props.cornerRadii = r;
    } else if (radius !== undefined) props.cornerRadius = finite(radius, 0);

    switch (node.type) {
      case 'frame':
      case 'variants': {
        props.fills = await paintsOf(ctx, node.fill);
        Object.assign(props, await strokeProps(ctx, node));
        props.clipsContent = resolve(ctx, node.clip) === true;
        const children = list(node.children);
        const layout = resolve(ctx, node.layout);
        // Pencil frames lay out their children in a row unless told otherwise; a frame whose children are placed by x and y is read as free.
        const placed = children.filter(isObj).some((c) => c.x !== undefined || c.y !== undefined);
        const mode = layout === 'vertical' ? 'VERTICAL' : layout === 'horizontal' || (layout === undefined && !placed && children.length > 0) ? 'HORIZONTAL' : 'NONE';
        if (mode !== 'NONE') {
          props.layoutMode = mode;
          props.itemSpacing = numberOf(ctx, node.gap, 0);
          const padding = resolve(ctx, node.padding);
          if (Array.isArray(padding)) {
            const p = padding.map((v) => numberOf(ctx, v, 0));
            const [top = 0, right = top, bottom = top, left = right] = p.length === 2 ? [p[0], p[1], p[0], p[1]] : p;
            Object.assign(props, { paddingTop: top, paddingRight: right, paddingBottom: bottom, paddingLeft: left });
          } else if (isObj(padding)) {
            Object.assign(props, { paddingTop: numberOf(ctx, padding.top, 0), paddingRight: numberOf(ctx, padding.right, 0), paddingBottom: numberOf(ctx, padding.bottom, 0), paddingLeft: numberOf(ctx, padding.left, 0) });
          } else if (padding !== undefined) {
            const p = finite(padding, 0);
            Object.assign(props, { paddingTop: p, paddingRight: p, paddingBottom: p, paddingLeft: p });
          }
          props.primaryAxisAlignItems = JUSTIFY[String(resolve(ctx, node.justifyContent) ?? 'start')] ?? 'MIN';
          props.counterAxisAlignItems = ALIGN[String(resolve(ctx, node.alignItems) ?? 'start')] ?? 'MIN';
          if (resolve(ctx, node.wrap) === true) props.layoutWrap = 'WRAP';
        }
        const kids: ImportedNode[] = [];
        for (const child of children) {
          const made = await readNode(ctx, child, mode !== 'NONE');
          if (made) kids.push(made);
        }
        return { type: 'FRAME', props, children: kids };
      }
      case 'group': {
        const kids: ImportedNode[] = [];
        for (const child of list(node.children)) {
          const made = await readNode(ctx, child, false);
          if (made) kids.push(made);
        }
        // Group children are placed from the group's corner.
        for (const kid of kids) shift(kid, props.x ?? 0, props.y ?? 0);
        const { x: _x, y: _y, width: _w, height: _h, ...rest } = props;
        return kids.length > 0 ? { type: 'GROUP', props: rest, children: kids } : null;
      }
      case 'rectangle':
        props.fills = await paintsOf(ctx, node.fill);
        Object.assign(props, await strokeProps(ctx, node));
        return { type: 'RECTANGLE', props, children: [] };
      case 'ellipse': {
        props.fills = await paintsOf(ctx, node.fill);
        Object.assign(props, await strokeProps(ctx, node));
        const start = numberOf(ctx, node.startAngle, 0);
        const sweep = numberOf(ctx, node.sweepAngle, 360);
        if (Math.abs(sweep) < 360) {
          Object.assign(props, { arcStart: (((-(start + Math.max(0, sweep))) % 360) + 360) % 360, arcSweep: Math.min(360, Math.max(1, Math.abs(sweep))) });
        }
        const inner = numberOf(ctx, node.innerRadius, 0);
        if (inner > 0) Object.assign(props, { arcRatio: Math.min(0.99, inner) });
        return { type: 'ELLIPSE', props, children: [] };
      }
      case 'line':
        Object.assign(props, await strokeProps(ctx, node));
        props.fills = [];
        return { type: 'LINE', props, children: [] };
      case 'polygon':
        props.fills = await paintsOf(ctx, node.fill);
        Object.assign(props, await strokeProps(ctx, node), { pointCount: Math.max(3, Math.round(numberOf(ctx, node.polygonCount, 3))) });
        return { type: 'POLYGON', props, children: [] };
      case 'path': {
        props.fills = await paintsOf(ctx, node.fill);
        Object.assign(props, await strokeProps(ctx, node));
        const geometry = resolve(ctx, node.geometry);
        if (typeof geometry !== 'string') return null;
        let subpaths = parsePathData(geometry);
        const box = Array.isArray(node.viewBox) ? node.viewBox.map((v) => finite(v, 0)) : null;
        if (box && (box[2] ?? 0) > 0 && (box[3] ?? 0) > 0) {
          const sx = (props.width ?? 1) / (box[2] as number);
          const sy = (props.height ?? 1) / (box[3] as number);
          subpaths = transformSubpaths(subpaths, [sx, 0, 0, sy, -(box[0] as number) * sx, -(box[1] as number) * sy]);
        }
        const made = vectorFromSubpaths(subpaths, node.fillRule === 'evenodd' ? 'EVENODD' : 'NONZERO');
        if (!made) return null;
        // The path is in the node's own space: placed from its corner.
        made.props.x = (made.props.x ?? 0) + (props.x ?? 0);
        made.props.y = (made.props.y ?? 0) + (props.y ?? 0);
        const { width: _w, height: _h, x: _x, y: _y, ...rest } = props;
        return { type: 'VECTOR', props: { ...rest, ...made.props }, children: [] };
      }
      case 'text': {
        const fill = await paintsOf(ctx, node.fill);
        const size = numberOf(ctx, node.fontSize, 14);
        const weightRaw = resolve(ctx, node.fontWeight);
        const weight = typeof weightRaw === 'number' ? weightRaw : WEIGHTS[String(weightRaw ?? 'normal').toLowerCase().replace(/[\s_-]/g, '')] ?? (parseInt(String(weightRaw), 10) || 400);
        const lineHeight = resolve(ctx, node.lineHeight);
        const growth = String(resolve(ctx, node.textGrowth) ?? 'auto');
        Object.assign(props, {
          characters: String(resolve(ctx, node.content) ?? ''),
          fontFamily: String(resolve(ctx, node.fontFamily) ?? 'Inter'),
          fontSize: size,
          fontWeight: Math.min(900, Math.max(100, Math.round(weight / 100) * 100)),
          italic: resolve(ctx, node.fontStyle) === 'italic',
          letterSpacing: numberOf(ctx, node.letterSpacing, 0),
          lineHeight: typeof lineHeight === 'number' ? (lineHeight <= 5 ? lineHeight * size : lineHeight) : null,
          textAlign: TEXT_ALIGN[String(resolve(ctx, node.textAlign) ?? 'left')] ?? 'LEFT',
          verticalAlign: node.textAlignVertical === 'middle' ? 'MIDDLE' : node.textAlignVertical === 'bottom' ? 'BOTTOM' : 'TOP',
          textAutoResize: growth === 'fixed-width-height' ? 'NONE' : growth === 'fixed-width' ? 'HEIGHT' : 'WIDTH_AND_HEIGHT',
          textDecoration: resolve(ctx, node.underline) === true ? 'UNDERLINE' : resolve(ctx, node.strikethrough) === true ? 'STRIKETHROUGH' : 'NONE',
          fills: fill.length > 0 ? fill : [solid({ r: 0, g: 0, b: 0 })],
        });
        if (typeof node.href === 'string') (props as LayerPatch & { styleRanges?: unknown }).styleRanges = [{ start: 0, end: String(props.characters ?? '').length, hyperlink: node.href }];
        if (w.sizing === 'FIXED' && node.width === undefined) props.textAutoResize = 'WIDTH_AND_HEIGHT';
        return { type: 'TEXT', props, children: [] };
      }
      case 'note': {
        const c = parseHexColor(resolve(ctx, node.color) ?? '#FEE484') ?? { color: { r: 0.996, g: 0.894, b: 0.518 }, alpha: 1 };
        return {
          type: 'FRAME',
          props: { ...props, fills: [solid(c.color, c.alpha)], cornerRadius: 4, layoutMode: 'VERTICAL', paddingTop: 12, paddingBottom: 12, paddingLeft: 12, paddingRight: 12 },
          children: [{ type: 'TEXT', props: { name: 'Note', characters: String(resolve(ctx, node.content) ?? ''), fontSize: 14, textAutoResize: 'HEIGHT', layoutSizingHorizontal: 'FILL', fills: [solid({ r: 0.1, g: 0.1, b: 0.1 })] }, children: [] }],
        };
      }
      case 'icon':
      case 'icon_font': {
        warnOnce(ctx.warnings, 'Icons from icon libraries (Lucide, Material, Phosphor…) were brought in as named placeholders.');
        const fill = await paintsOf(ctx, node.fill);
        return { type: 'RECTANGLE', props: { ...props, name: `${String(node.library ?? node.iconFontFamily ?? 'icon')}: ${String(node.icon ?? node.iconFontName ?? props.name)}`, fills: fill.length > 0 ? fill.map((p) => ({ ...p, opacity: p.opacity * 0.3 })) : [solid({ r: 0.5, g: 0.5, b: 0.5 }, 0.3)], cornerRadius: 2 }, children: [] };
      }
      default:
        warnOnce(ctx.warnings, `“${String(node.type)}” layers were left out.`);
        return null;
    }
  } finally {
    ctx.depth--;
  }
}

function shift(node: ImportedNode, dx: number, dy: number): void {
  if (node.type === 'GROUP') {
    for (const child of node.children) shift(child, dx, dy);
    return;
  }
  node.props.x = (node.props.x ?? 0) + dx;
  node.props.y = (node.props.y ?? 0) + dy;
}

function collectIds(nodes: unknown[], into: Map<string, Json>, depth = 0): void {
  if (depth > 100) return;
  for (const node of nodes) {
    if (!isObj(node)) continue;
    if (typeof node.id === 'string') into.set(node.id, node);
    collectIds(list(node.children), into, depth + 1);
  }
}

export interface PenReadOptions {
  hash: (bytes: Uint8Array) => Promise<string>;
  files?: (path: string) => Uint8Array | null;
  name?: string;
}

/** Reads a .pen document (parsed JSON). */
export async function readPenDesign(json: unknown, options: PenReadOptions): Promise<ImportedDesign> {
  if (!isPenJson(json)) throw new FormatImportError('This is not a Pencil (.pen) file: it has no version and children.');
  const ctx: Ctx = { variables: new Map(), byId: new Map(), bin: new ImageBin(options.hash), warnings: [], files: options.files ?? (() => null), count: 0, depth: 0 };
  const variables = json.variables;
  const entries = Array.isArray(variables) ? variables.filter(isObj).map((v) => [String(v.name ?? v.id ?? ''), v] as const) : isObj(variables) ? Object.entries(variables) : [];
  for (const [name, definition] of entries) {
    if (!name) continue;
    const value = isObj(definition) && 'value' in definition ? definition.value : definition;
    const chosen = Array.isArray(value) ? (value.filter(isObj).find((v) => v.theme === undefined || (isObj(v.theme) && Object.keys(v.theme).length === 0)) ?? value.filter(isObj)[0])?.value : value;
    ctx.variables.set(name.replace(/^\$/, ''), chosen);
  }
  if (isObj(json.themes) && Object.keys(json.themes).length > 0) warnOnce(ctx.warnings, 'Themes were left out; variables take their default values.');
  if (isObj(json.imports) && Object.keys(json.imports).length > 0) warnOnce(ctx.warnings, 'Other .pen files this one imports were not read.');
  const topLevel = json.children as unknown[];
  collectIds(topLevel, ctx.byId);
  const topPages = topLevel.filter(isObj);
  const pageNodes = topPages.some((c) => c.type === 'page') ? topPages.filter((c) => c.type === 'page') : [{ type: 'page', name: options.name ?? 'Page 1', children: topPages }];
  const pages: ImportedDesignPage[] = [];
  for (const page of pageNodes) {
    const boards: ImportedBoard[] = [];
    const loose: ImportedNode[] = [];
    for (const child of list(page.children)) {
      const made = await readNode(ctx, child, false);
      if (!made) continue;
      if (made.type === 'FRAME') {
        const { x, y, width, height, fills, clipsContent, name, ...rest } = made.props;
        boards.push({ name: name ?? 'Frame', width: width ?? 100, height: height ?? 100, x: x ?? 0, y: y ?? 0, fills: fills ?? [], clipsContent: clipsContent ?? false, props: rest, layers: made.children });
      } else loose.push(made);
    }
    if (loose.length > 0) {
      boards.push({ name: 'Layers outside frames', width: 1, height: 1, x: 0, y: 0, fills: [], clipsContent: false, layers: loose });
      warnOnce(ctx.warnings, 'Layers that were not inside a frame were put in a frame of their own that does not clip.');
    }
    pages.push({ name: typeof page.name === 'string' ? page.name : `Page ${pages.length + 1}`, boards });
  }
  return { format: 'Pencil', pages, images: ctx.bin.images, warnings: ctx.warnings };
}
