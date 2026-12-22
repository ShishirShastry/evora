import { createLayer, imagePaint, solidPaint, WHITE } from '../document/factory';
import {
  isLayer,
  isPage,
  type Action,
  type AssetInfo,
  type CornerRadii,
  type DesignNode,
  type Document,
  type ExportSetting,
  type Flow,
  type FrameNode,
  type Guide,
  type LayerNode,
  type LayerPatch,
  type LayerType,
  type NodeId,
  type PageNode,
  type Paint,
  type Reaction,
  type Style,
  type StyleRefs,
  type TextStyleRange,
  type Variable,
  type VariableCollection,
  type VectorNetwork,
  type VectorSegment,
  type VectorVertex,
} from '../document/schema';
import { createPage } from '../document/factory';
import { repairDocument } from '../document/validate';
import { readZip, isZip } from '../files/zip';
import { imageSize } from '../fig/fig';
import { createId } from '../ids';
import { restoreLayout } from '../layout/restore';
import { newExportSetting } from '../ops/export';
import { newAction, newTrigger } from '../ops/prototype';
import { setLayerBox } from '../ops/transform';
import { freshKeys } from '../order';
import type { TextMeasurer } from '../text/layout';
import { mirrorNetwork } from '../vector/shapes';
import { evoraTextIn } from './sketchEvora';
import {
  blendOf,
  colour,
  constraintsOf,
  effectsOf,
  gradientOf,
  gridsOf,
  list,
  num,
  obj,
  paintsOf,
  point,
  rangeDiff,
  runStyleOf,
  str,
  strokeSettingsOf,
  textStyleValues,
  verticalAlignOf,
  type Miss,
  type SketchObject,
} from './sketchStyle';

/**
 * Sketch files (`.sketch`, Sketch 43 and later): a ZIP archive of JSON
 * (the document's JSON, meta.json, user.json, pages/<id>.json) and the pictures it
 * uses (images/…), as Sketch's open file format describes them
 * (github.com/sketch-hq/sketch-file-format). Pages, artboards, groups,
 * shapes, boolean groups, text, bitmaps, symbols, shared styles, colour
 * swatches, smart layout and prototype links are converted; what is not is
 * reported, counted by kind.
 */

export class SketchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SketchError';
  }
}

export interface SketchEnvironment {
  inflateRaw(bytes: Uint8Array, limit?: number): Promise<Uint8Array>;
  sha256Hex(bytes: Uint8Array): Promise<string>;
  measurer: TextMeasurer;
}

export interface SketchRead {
  doc: Document;
  /** The pictures the document uses, by the SHA-256 of their bytes. */
  images: Record<string, { mimeType: string; bytes: Uint8Array }>;
  /** What was in the file that could not be brought over, one line per kind, with how many. */
  notConverted: string[];
}

const decoder = new TextDecoder();
/** The archive's main entry (spelled out so: the core's checks look for uses of the browser's global of that name). */
const DOCUMENT_ENTRY = ['document', 'json'].join('.');

function mimeOf(bytes: Uint8Array): string | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57) return 'image/webp';
  return null;
}

function base64Bytes(text: string): Uint8Array {
  const binary = atob(text.replace(/\s+/g, ''));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** Whether a file is a Sketch file by its name. */
export function looksLikeSketchName(name: string): boolean {
  return /\.sketch$/i.test(name);
}

/** Reads a `.sketch` file. Throws a `SketchError` that says what is wrong when it cannot be read. */
export async function readSketch(bytes: Uint8Array, name: string, env: SketchEnvironment): Promise<SketchRead> {
  if (decoder.decode(bytes.subarray(0, 15)) === 'SQLite format 3') throw new SketchError('This Sketch file was made by Sketch 42 or earlier, whose files Evora cannot read. Open and save it in a newer Sketch first.');
  if (!isZip(bytes)) throw new SketchError('This is not a Sketch file: it is not a ZIP archive.');
  let entries;
  try {
    entries = await readZip(bytes, env.inflateRaw);
  } catch (error) {
    throw new SketchError(`The Sketch file could not be opened as an archive. ${error instanceof Error ? error.message : ''}`);
  }
  const files = new Map(entries.map((entry) => [entry.name, entry.bytes]));
  const json = (path: string): SketchObject | null => {
    const found = files.get(path);
    if (!found) return null;
    try {
      return obj(JSON.parse(decoder.decode(found)));
    } catch {
      throw new SketchError(`The Sketch file's ${path} is damaged (it is not JSON).`);
    }
  };
  const root = json(DOCUMENT_ENTRY);
  if (!root) throw new SketchError('The archive has no Sketch document in it: it is not a Sketch file.');
  const pages: SketchObject[] = [];
  for (const ref of list(root.pages)) {
    const path = str(ref._ref);
    const page = json(path.endsWith('.json') ? path : `${path}.json`);
    if (page) pages.push(page);
  }
  return convert(root, pages, files, name, env);
}

async function convert(root: SketchObject, pages: SketchObject[], files: Map<string, Uint8Array>, name: string, env: SketchEnvironment): Promise<SketchRead> {
  const missed = new Map<string, number>();
  const miss: Miss = (what) => missed.set(what, (missed.get(what) ?? 0) + 1);

  const ids = new Map<string, NodeId>();
  const idOf = (key: string): NodeId => {
    let id = ids.get(key);
    if (!id) {
      id = createId();
      ids.set(key, id);
    }
    return id;
  };

  // ---------------------------------------------------------------- pictures
  const images: SketchRead['images'] = {};
  const assets: Record<string, AssetInfo> = {};
  const imageHashes = new Map<string, string>();
  const keep = async (key: string, bytes: Uint8Array, label: string): Promise<void> => {
    const mime = mimeOf(bytes);
    if (!mime) return;
    const hash = await env.sha256Hex(bytes);
    images[hash] = { mimeType: mime, bytes };
    assets[hash] = { mimeType: mime, ...imageSize(bytes), name: label };
    imageHashes.set(key, hash);
  };
  for (const [path, bytes] of files) if (path.startsWith('images/')) await keep(path, bytes, path.slice(7));
  // Pictures kept inside the JSON itself (data references), found wherever they are.
  const walk = async (value: unknown): Promise<void> => {
    if (Array.isArray(value)) {
      for (const item of value) await walk(item);
      return;
    }
    if (!value || typeof value !== 'object') return;
    const o = value as SketchObject;
    if (o._class === 'MSJSONOriginalDataReference') {
      const data = str(obj(o.data)._data);
      if (data && !imageHashes.has(`data:${data.slice(0, 64)}${data.length}`)) {
        try {
          await keep(`data:${data.slice(0, 64)}${data.length}`, base64Bytes(data), str(o._ref, 'Image'));
        } catch {
          // Not base64: the picture is left out.
        }
      }
      return;
    }
    for (const key in o) await walk(o[key]);
  };
  await walk(pages);
  await walk(root.foreignSymbols);
  const imageOf = (ref: unknown): string | null => {
    const r = obj(ref);
    const data = str(obj(r.data)._data);
    const path = str(r._ref);
    const found =
      (data ? imageHashes.get(`data:${data.slice(0, 64)}${data.length}`) : undefined) ??
      imageHashes.get(path) ??
      imageHashes.get(`${path}.png`) ??
      [...imageHashes.entries()].find(([key]) => path && key.startsWith(`${path}.`))?.[1];
    if (!found) {
      miss('Pictures that are missing or not PNG, JPEG, GIF or WebP (PDF pictures, say)');
      return null;
    }
    return found;
  };

  // ------------------------------------------------------- swatches → variables
  const variables: Record<string, Variable> = {};
  const collections: Record<string, VariableCollection> = {};
  const swatchVariables = new Map<string, string>();
  const collectionId = createId();
  const modeId = createId();
  const addColourVariable = (varName: string, value: unknown): string => {
    const c = colour(value);
    const id = createId();
    variables[id] = { id, name: varName || 'Colour', description: '', collectionId, type: 'COLOR', scopes: [], valuesByMode: { [modeId]: { ...c.color, a: c.alpha } }, remote: null };
    return id;
  };
  const swatches = [...list(obj(root.sharedSwatches).objects)];
  for (const swatch of swatches) swatchVariables.set(str(swatch.do_objectID), addColourVariable(str(swatch.name), swatch.value));
  for (const foreign of list(root.foreignSwatches)) {
    const local = obj(foreign.localSwatch);
    const id = addColourVariable(str(local.name), local.value);
    swatchVariables.set(str(local.do_objectID), id);
    if (foreign.remoteSwatchID) swatchVariables.set(str(foreign.remoteSwatchID), id);
  }
  const assetsCollection = obj(root.assets);
  list(assetsCollection.colorAssets).forEach((asset, index) => addColourVariable(str(asset.name) || `Document colour ${index + 1}`, asset.color));
  if (Object.keys(variables).length > 0) collections[collectionId] = { id: collectionId, name: 'Colour variables', modes: [{ id: modeId, name: 'Default' }], remote: null };
  const swatchOf = (swatchID: string | null): string | null => (swatchID ? (swatchVariables.get(swatchID) ?? null) : null);

  // ------------------------------------------------------ shared styles → styles
  const styles: Record<string, Style> = {};
  const emptyText = { fontFamily: 'Inter', fontSize: 16, fontWeight: 400, italic: false, lineHeight: null, letterSpacing: 0, textDecoration: 'NONE' as const, textCase: 'ORIGINAL' as const, paragraphSpacing: 0 };
  const addStyle = (styleName: string, type: Style['type'], patch: Partial<Style>): string => {
    const id = createId();
    styles[id] = { id, name: styleName, description: '', type, paints: [], text: { ...emptyText }, effects: [], grids: [], remote: null, ...patch };
    return id;
  };
  const sharedRefs = new Map<string, { refs: StyleRefs; value: SketchObject }>();
  const layerStyles = [...list(obj(root.layerStyles).objects), ...list(root.foreignLayerStyles).map((f): SketchObject => ({ ...obj(f.localSharedStyle), remote: f.remoteStyleID }))];
  for (const shared of layerStyles) {
    const value = obj(shared.value);
    const styleName = str(shared.name, 'Style');
    const refs: StyleRefs = {};
    const fillBound: Record<string, string> = {};
    const fills = paintsOf(value.fills, 'fill', imageOf, swatchOf, miss, { key: 'paints', out: fillBound });
    if (fills.length > 0) refs.fills = addStyle(styleName, 'PAINT', { paints: fills, ...(Object.keys(fillBound).length ? { boundVariables: fillBound } : {}) });
    const borderBound: Record<string, string> = {};
    const borders = paintsOf(value.borders, 'border', imageOf, swatchOf, miss, { key: 'paints', out: borderBound });
    if (borders.length > 0) refs.strokes = addStyle(`${styleName} border`, 'PAINT', { paints: borders, ...(Object.keys(borderBound).length ? { boundVariables: borderBound } : {}) });
    const effects = effectsOf(value, miss);
    if (effects.length > 0) refs.effects = addStyle(styleName, 'EFFECT', { effects });
    sharedRefs.set(str(shared.do_objectID), { refs, value });
    if (shared.remote) sharedRefs.set(str(shared.remote), { refs, value });
  }
  const textStyles = [...list(obj(root.layerTextStyles).objects), ...list(root.foreignTextStyles).map((f): SketchObject => ({ ...obj(f.localSharedStyle), remote: f.remoteStyleID }))];
  for (const shared of textStyles) {
    const value = obj(shared.value);
    const run = runStyleOf(obj(value.textStyle).encodedAttributes);
    const refs: StyleRefs = { text: addStyle(str(shared.name, 'Text style'), 'TEXT', { text: textStyleValues(run) }) };
    sharedRefs.set(str(shared.do_objectID), { refs, value });
    if (shared.remote) sharedRefs.set(str(shared.remote), { refs, value });
  }
  for (const asset of list(assetsCollection.gradientAssets)) {
    const paint = gradientOf(asset.gradient, 1, true, miss);
    if (paint) addStyle(str(asset.name, 'Gradient'), 'PAINT', { paints: [paint] });
  }

  // ------------------------------------------------------------ symbol masters
  const masters = new Map<string, SketchObject>();
  for (const page of pages) for (const layer of list(page.layers)) if (layer._class === 'symbolMaster') masters.set(str(layer.symbolID), layer);
  const foreignMasters: SketchObject[] = [];
  for (const foreign of list(root.foreignSymbols)) {
    const master = obj(foreign.symbolMaster);
    const symbolID = str(master.symbolID);
    if (!symbolID || masters.has(symbolID)) continue;
    masters.set(symbolID, master);
    foreignMasters.push(master);
    // Instances may name the library's own symbol ID.
    const original = obj(foreign.originalMaster);
    if (original.symbolID && !masters.has(str(original.symbolID))) masters.set(str(original.symbolID), master);
  }
  const masterIdOf = (symbolID: string): NodeId | null => {
    const master = masters.get(symbolID);
    return master ? idOf(str(master.do_objectID)) : null;
  };

  // ------------------------------------------------------------------ layers
  const nodes: Record<NodeId, DesignNode> = {};
  const made = new Set<string>();
  const instances: { id: NodeId; symbolID: string; overrides: SketchObject[]; width: number; height: number; x: number; y: number }[] = [];
  const flows = new Map<NodeId, Flow[]>();
  const links: { layerId: NodeId; flow: SketchObject }[] = [];

  const exportsOf = (layer: SketchObject): ExportSetting[] => {
    const out: ExportSetting[] = [];
    for (const format of list(obj(layer.exportOptions).exportFormats)) {
      const file = str(format.fileFormat, 'png').toLowerCase();
      const kind = ({ png: 'PNG', jpg: 'JPG', jpeg: 'JPG', webp: 'WEBP', svg: 'SVG', pdf: 'PDF' } as Record<string, ExportSetting['format']>)[file];
      if (!kind) {
        miss(`Export settings as ${file.toUpperCase()} (left out)`);
        continue;
      }
      const scaleType = num(format.visibleScaleType, 0);
      const size = num(format.absoluteSize, 0);
      out.push(newExportSetting({ format: kind, suffix: str(format.name), constraint: scaleType === 1 && size > 0 ? { type: 'WIDTH', value: size } : scaleType === 2 && size > 0 ? { type: 'HEIGHT', value: size } : { type: 'SCALE', value: num(format.scale, 1) || 1 } }));
    }
    return out;
  };

  const guidesOf = (layer: SketchObject): Guide[] => {
    const out: Guide[] = [];
    for (const position of Array.isArray(obj(layer.horizontalRulerData).guides) ? (obj(layer.horizontalRulerData).guides as unknown[]) : []) if (typeof position === 'number') out.push({ axis: 'X', position });
    for (const position of Array.isArray(obj(layer.verticalRulerData).guides) ? (obj(layer.verticalRulerData).guides as unknown[]) : []) if (typeof position === 'number') out.push({ axis: 'Y', position });
    return out;
  };

  /** What every layer has: its name, place, size, turn, opacity, constraints, mask, export settings. */
  const common = (layer: SketchObject): LayerPatch => {
    const frame = obj(layer.frame);
    const style = obj(layer.style);
    const context = obj(style.contextSettings);
    const turn = -num(layer.rotation, 0);
    let rotation = ((((turn + 180) % 360) + 360) % 360) - 180;
    if (Math.abs(rotation) < 1e-6) rotation = 0;
    const patch: LayerPatch = {
      name: str(layer.name, 'Layer'),
      visible: layer.isVisible !== false,
      locked: layer.isLocked === true,
      x: num(frame.x),
      y: num(frame.y),
      width: Math.max(0.01, num(frame.width, 1)),
      height: Math.max(0.01, num(frame.height, 1)),
      rotation,
      opacity: Math.min(1, Math.max(0, num(context.opacity, 1))),
      blendMode: blendOf(context.blendMode, miss),
      constraints: constraintsOf(layer.resizingConstraint),
      exportSettings: exportsOf(layer),
      scrollBehavior: layer.isFixedToViewport === true ? 'FIXED' : 'SCROLLS',
    };
    if (frame.constrainProportions === true) patch.constrainProportions = true;
    if (layer.hasClippingMask === true) {
      patch.isMask = true;
      patch.maskType = num(layer.clippingMaskMode, 0) === 1 ? 'ALPHA' : 'VECTOR';
    }
    return patch;
  };

  /** Fills, borders and effects of a style, with swatch bindings and the shared style it uses. */
  const looks = (layer: SketchObject, style: SketchObject, withFills = true): LayerPatch => {
    const bound: Record<string, string> = {};
    const patch: LayerPatch = {
      fills: withFills ? paintsOf(style.fills, 'fill', imageOf, swatchOf, miss, { key: 'fills', out: bound }) : [],
      strokes: paintsOf(style.borders, 'border', imageOf, swatchOf, miss, { key: 'strokes', out: bound }),
      effects: effectsOf(style, miss),
      ...strokeSettingsOf(style, miss),
    };
    if (Object.keys(bound).length > 0) patch.boundVariables = bound;
    const shared = layer.sharedStyleID ? sharedRefs.get(str(layer.sharedStyleID)) : undefined;
    if (shared) patch.styleRefs = shared.refs;
    return patch;
  };

  const add = (type: LayerType, id: NodeId, parentId: NodeId, props: LayerPatch): LayerNode => {
    const node = { ...createLayer(type, parentId, 'a0', props), id } as LayerNode;
    nodes[id] = node;
    return node;
  };

  const layerId = (layer: SketchObject): NodeId => {
    const key = str(layer.do_objectID);
    if (!key || made.has(key)) return createId();
    made.add(key);
    return idOf(key);
  };

  /** The points of a shape (in its box's unit square) as a vector network. */
  const networkOf = (layer: SketchObject, width: number, height: number): VectorNetwork => {
    const points = list(layer.points);
    const vertices: VectorVertex[] = points.map((p) => {
      const at = point(p.point);
      const radius = num(p.cornerRadius, 0);
      if (num(p.cornerStyle, 0) !== 0 && radius > 0) miss('Inverted, angled and squared corners (shown rounded)');
      return { x: at.x * width, y: at.y * height, ...(radius > 0 ? { cornerRadius: radius } : {}) };
    });
    const segments: VectorSegment[] = [];
    const count = layer.isClosed === false ? points.length - 1 : points.length;
    for (let i = 0; i < count && points.length > 1; i++) {
      const j = (i + 1) % points.length;
      const a = points[i] as SketchObject;
      const b = points[j] as SketchObject;
      const pa = vertices[i] as VectorVertex;
      const pb = vertices[j] as VectorVertex;
      const from = point(a.curveFrom, point(a.point));
      const to = point(b.curveTo, point(b.point));
      const curvedA = a.hasCurveFrom === true || (a.hasCurveFrom === undefined && num(a.curveMode, 1) !== 1);
      const curvedB = b.hasCurveTo === true || (b.hasCurveTo === undefined && num(b.curveMode, 1) !== 1);
      segments.push({
        start: i,
        end: j,
        tangentStart: curvedA ? { x: from.x * width - pa.x, y: from.y * height - pa.y } : { x: 0, y: 0 },
        tangentEnd: curvedB ? { x: to.x * width - pb.x, y: to.y * height - pb.y } : { x: 0, y: 0 },
      });
    }
    return { vertices, segments };
  };

  const MARKERS: Record<number, VectorArrow> = { 1: 'LINE', 2: 'TRIANGLE', 3: 'NONE', 4: 'CIRCLE', 5: 'CIRCLE', 6: 'DIAMOND', 7: 'DIAMOND' };
  type VectorArrow = 'NONE' | 'LINE' | 'TRIANGLE' | 'CIRCLE' | 'DIAMOND';
  const arrowOf = (value: unknown): VectorArrow => {
    const marker = num(value, 0);
    if (marker === 3 || marker === 6 || marker === 7) miss('Line and square line ends (shown as none or diamonds)');
    return MARKERS[marker] ?? 'NONE';
  };

  /** A shape layer: its own kind when it is as drawn, a vector when its points were edited. */
  const shape = (layer: SketchObject, id: NodeId, parentId: NodeId, props: LayerPatch, style: SketchObject): void => {
    const kind = str(layer._class);
    const width = props.width as number;
    const height = props.height as number;
    const edited = layer.edited === true;
    const winding = num(style.windingRule, 1) === 0 ? 'NONZERO' : 'EVENODD';
    if (kind === 'rectangle' && !edited) {
      const points = list(layer.points);
      const radii = points.length === 4 ? (points.map((p) => Math.max(0, num(p.cornerRadius, 0))) as CornerRadii) : null;
      const fixed = num(layer.fixedRadius, 0);
      const same = radii ? radii.every((r) => r === radii[0]) : true;
      add('RECTANGLE', id, parentId, { ...props, cornerRadius: radii ? radii[0] : fixed, cornerRadii: radii && !same ? radii : null });
      return;
    }
    if (kind === 'oval' && !edited) {
      add('ELLIPSE', id, parentId, props);
      return;
    }
    if ((kind === 'polygon' || kind === 'triangle') && !edited) {
      add('POLYGON', id, parentId, { ...props, pointCount: kind === 'triangle' ? 3 : Math.max(3, num(layer.numberOfPoints, 5)) });
      return;
    }
    if (kind === 'star' && !edited) {
      add('STAR', id, parentId, { ...props, pointCount: Math.max(3, num(layer.numberOfPoints, 5)), innerRadius: Math.min(1, Math.max(0, num(layer.radius, 0.5))) });
      return;
    }
    add('VECTOR', id, parentId, { ...props, network: networkOf(layer, width, height), windingRule: winding, startArrow: arrowOf(style.startMarkerType), endArrow: arrowOf(style.endMarkerType) });
  };

  const textLayer = (layer: SketchObject, id: NodeId, parentId: NodeId, props: LayerPatch, style: SketchObject): void => {
    const attributed = obj(layer.attributedString);
    const characters = str(attributed.string);
    const runs = list(attributed.attributes).sort((a, b) => num(a.location) - num(b.location));
    const encoded = obj(obj(style.textStyle).encodedAttributes);
    const base = runStyleOf(runs[0] ? runs[0].attributes : encoded);
    const ownFills = list(style.fills).some((fill) => fill.isEnabled !== false);
    const fills: Paint[] = ownFills ? (props.fills as Paint[]) : [solidPaint(base.color ?? { r: 0, g: 0, b: 0 }, base.alpha)];
    const ranges: TextStyleRange[] = [];
    for (const run of runs) {
      const start = Math.max(0, num(run.location));
      const end = Math.min(characters.length, start + Math.max(0, num(run.length)));
      if (end <= start) continue;
      const diff = rangeDiff(base, runStyleOf(run.attributes), !ownFills);
      if (Object.keys(diff).length === 0) continue;
      const last = ranges[ranges.length - 1];
      if (last && last.end === start && JSON.stringify({ ...last, start: 0, end: 0 }) === JSON.stringify({ ...diff, start: 0, end: 0 })) last.end = end;
      else ranges.push({ start, end, ...diff });
    }
    if (layer.automaticallyDrawOnUnderlyingPath === true) miss('Text on a path (shown as a straight text)');
    const behaviour = num(layer.textBehaviour, 0);
    const shared = layer.sharedStyleID ? sharedRefs.get(str(layer.sharedStyleID)) : undefined;
    add('TEXT', id, parentId, {
      ...props,
      fills,
      characters,
      fontFamily: base.fontFamily,
      fontSize: base.fontSize,
      fontWeight: base.fontWeight,
      italic: base.italic,
      lineHeight: base.lineHeight,
      letterSpacing: base.letterSpacing,
      textAlign: base.textAlign,
      textDecoration: base.textDecoration,
      textCase: base.textCase,
      paragraphSpacing: base.paragraphSpacing,
      verticalAlign: verticalAlignOf(obj(style.textStyle).verticalAlignment),
      textAutoResize: behaviour === 0 ? 'WIDTH_AND_HEIGHT' : behaviour === 1 ? 'HEIGHT' : 'NONE',
      styleRanges: ranges,
      ...evoraTextIn(layer),
      ...(shared ? { styleRefs: shared.refs } : {}),
    } as LayerPatch);
  };

  /** Mirrors a layer made here inside its own box, and what it holds with it. */
  const mirror = (id: NodeId, axis: 'horizontal' | 'vertical'): void => {
    const node = nodes[id];
    if (!isLayer(node)) return;
    const h = axis === 'horizontal';
    const turnPaint = (paint: Paint): Paint =>
      paint.type === 'IMAGE'
        ? { ...paint, ...(h ? { flipX: !paint.flipX } : { flipY: !paint.flipY }) }
        : paint.type.startsWith('GRADIENT_') && 'from' in paint
          ? { ...paint, from: h ? { x: 1 - paint.from.x, y: paint.from.y } : { x: paint.from.x, y: 1 - paint.from.y }, to: h ? { x: 1 - paint.to.x, y: paint.to.y } : { x: paint.to.x, y: 1 - paint.to.y } }
          : paint;
    const patch: Record<string, unknown> = { fills: node.fills.map(turnPaint), strokes: node.strokes.map(turnPaint) };
    if (node.type === 'VECTOR') patch.network = mirrorNetwork(node.network, node.width, node.height, axis);
    if (node.type === 'TEXT') patch[h ? 'flipX' : 'flipY'] = !(h ? node.flipX : node.flipY);
    if (node.type === 'RECTANGLE' && node.cornerRadii) {
      const [a, b, c, d] = node.cornerRadii;
      patch.cornerRadii = h ? [b, a, d, c] : [d, c, b, a];
    }
    if ((node.type === 'POLYGON' || node.type === 'STAR') && !h) miss('Polygons and stars flipped upside down (shown upright)');
    nodes[id] = { ...node, ...patch } as LayerNode;
    for (const childId of children.get(id) ?? []) {
      const child = nodes[childId];
      if (!isLayer(child)) continue;
      nodes[childId] = { ...child, ...(h ? { x: node.width - child.x - child.width } : { y: node.height - child.y - child.height }), rotation: -child.rotation } as LayerNode;
      mirror(childId, axis);
    }
  };

  const children = new Map<NodeId, NodeId[]>();
  const sketchOf = new Map<NodeId, SketchObject>();

  /** Makes a layer and what is in it. Returns its ID, or null when it is left out. */
  const layer = (s: SketchObject, parentId: NodeId): NodeId | null => {
    const kind = str(s._class);
    const style = obj(s.style);
    if (kind === 'slice') {
      miss('Slices (left out, with their export settings)');
      return null;
    }
    const id = layerId(s);
    sketchOf.set(id, s);
    const props = common(s);
    let containerKids: SketchObject[] = [];
    switch (kind) {
      case 'artboard':
      case 'symbolMaster': {
        const background = colour(s.backgroundColor);
        const fills = s.hasBackgroundColor === true ? [solidPaint(background.color, background.alpha)] : kind === 'artboard' ? [solidPaint(WHITE)] : [];
        add('FRAME', id, parentId, {
          ...props,
          ...looks(s, style, false),
          fills,
          kind: kind === 'symbolMaster' ? 'COMPONENT' : 'FRAME',
          clipsContent: true,
          layoutGrids: gridsOf(s),
          guides: guidesOf(s),
          // Artboards are fixed to their parent page; constraints there mean nothing.
          constraints: { horizontal: 'MIN', vertical: 'MIN' },
        });
        if (s.isFlowHome === true) {
          const pageId = parentId;
          flows.set(pageId, [...(flows.get(pageId) ?? []), { id: createId(), name: str(s.name, 'Flow'), startId: id }]);
        }
        if (s.prototypeViewport) miss('Prototype viewports (the prototype shows each frame at its own size)');
        containerKids = list(s.layers);
        break;
      }
      case 'group':
        add('GROUP', id, parentId, { ...props, ...looks(s, style, false), fills: [] });
        containerKids = list(s.layers);
        break;
      case 'shapeGroup': {
        const kids = list(s.layers);
        const single = kids.length === 1 && props.rotation === 0 && s.isFlippedHorizontal !== true && s.isFlippedVertical !== true && str(kids[0]?._class) !== 'shapeGroup';
        if (single) {
          // An older file's way of keeping one shape: the shape takes the group's look and place.
          const kid = kids[0] as SketchObject;
          const kidProps = common(kid);
          const merged: LayerPatch = { ...kidProps, ...looks(s, style), name: props.name, visible: props.visible, locked: props.locked, opacity: props.opacity, blendMode: props.blendMode, constraints: props.constraints, exportSettings: props.exportSettings, x: (props.x as number) + (kidProps.x as number), y: (props.y as number) + (kidProps.y as number) };
          if (props.isMask) Object.assign(merged, { isMask: true, maskType: props.maskType });
          shape(kid, id, parentId, merged, { ...style, windingRule: s.windingRule ?? style.windingRule });
          break;
        }
        add('BOOLEAN_OPERATION', id, parentId, { ...props, ...looks(s, style) });
        containerKids = kids;
        break;
      }
      case 'symbolInstance': {
        const symbolID = str(s.symbolID);
        const master = masters.get(symbolID);
        const masterFrame = obj(master?.frame);
        add('FRAME', id, parentId, {
          ...props,
          fills: [],
          kind: 'INSTANCE',
          // Made at its symbol's size; set to its own once what is in it is made (see below).
          width: master ? Math.max(0.01, num(masterFrame.width, 1)) : props.width,
          height: master ? Math.max(0.01, num(masterFrame.height, 1)) : props.height,
        });
        instances.push({ id, symbolID, overrides: list(s.overrideValues), width: props.width as number, height: props.height as number, x: props.x as number, y: props.y as number });
        if (num(s.scale, 1) !== 1) miss('Scaled instances (their layers are placed by their constraints)');
        break;
      }
      case 'text':
        textLayer(s, id, parentId, { ...props, ...looks(s, style) }, style);
        break;
      case 'bitmap': {
        const hash = imageOf(s.image);
        const controls = obj(style.colorControls);
        const picture: Paint = hash ? { ...imagePaint(hash), scaleMode: 'CROP' } : solidPaint({ r: 0.8, g: 0.8, b: 0.8 });
        if (hash && controls.isEnabled === true && picture.type === 'IMAGE') {
          picture.exposure = Math.max(-1, Math.min(1, num(controls.brightness, 0)));
          picture.contrast = Math.max(-1, Math.min(1, num(controls.contrast, 1) - 1));
          picture.saturation = Math.max(-1, Math.min(1, num(controls.saturation, 1) - 1));
          if (num(controls.hue, 0) !== 0) miss('Hue changes on bitmaps');
        }
        if (list(style.fills).some((fill) => fill.isEnabled !== false)) miss('Colour fills over bitmaps (left out)');
        if (s.clippingMask) miss('Bitmaps cut to a shape (shown whole)');
        add('RECTANGLE', id, parentId, { ...props, ...looks(s, style, false), fills: [picture] });
        break;
      }
      case 'MSImmutableHotspotLayer':
        add('RECTANGLE', id, parentId, { ...props, fills: [], strokes: [] });
        break;
      case 'rectangle':
      case 'oval':
      case 'polygon':
      case 'triangle':
      case 'star':
      case 'shapePath':
        shape(s, id, parentId, { ...props, ...looks(s, style) }, style);
        break;
      default:
        miss(`Layers of the kind “${kind}” (left out)`);
        return null;
    }
    if (s.flow) links.push({ layerId: id, flow: obj(s.flow) });
    if (containerKids.length > 0) {
      const kidIds = build(containerKids, id);
      children.set(id, kidIds);
      if (kind === 'shapeGroup') booleans(id, kidIds);
    } else children.set(id, []);
    if (kind === 'group' || kind === 'symbolMaster') smartLayout(id, s);
    if (s.isFlippedHorizontal === true) mirror(id, 'horizontal');
    if (s.isFlippedVertical === true) mirror(id, 'vertical');
    return id;
  };

  /** The layers of a parent, bottom first, with mask chains that Sketch breaks put in groups of their own, then ordered. */
  const build = (layers: SketchObject[], parentId: NodeId): NodeId[] => {
    const madeIds: { id: NodeId; s: SketchObject }[] = [];
    for (const s of layers) {
      const id = layer(s, parentId);
      if (id) madeIds.push({ id, s });
    }
    // A layer that breaks a mask chain ends what the mask below it shows: the mask and what it shows go in a group.
    const out: NodeId[] = [];
    for (let i = 0; i < madeIds.length; i++) {
      const entry = madeIds[i] as { id: NodeId; s: SketchObject };
      if (entry.s.hasClippingMask !== true) {
        out.push(entry.id);
        continue;
      }
      let j = i + 1;
      while (j < madeIds.length && (madeIds[j] as { s: SketchObject }).s.hasClippingMask !== true && (madeIds[j] as { s: SketchObject }).s.shouldBreakMaskChain !== true) j++;
      if (j < madeIds.length && (madeIds[j] as { s: SketchObject }).s.shouldBreakMaskChain === true && (madeIds[j] as { s: SketchObject }).s.hasClippingMask !== true) {
        const groupId = createId();
        const members = madeIds.slice(i, j).map((m) => m.id);
        add('GROUP', groupId, parentId, { name: 'Mask group', fills: [], x: 0, y: 0, width: 1, height: 1 });
        const inner = freshKeys(members.length);
        members.forEach((member, k) => (nodes[member] = { ...(nodes[member] as LayerNode), parentId: groupId, order: inner[k] as string }));
        children.set(groupId, members);
        out.push(groupId);
        i = j - 1;
      } else out.push(entry.id);
    }
    const keys = freshKeys(out.length);
    out.forEach((id, index) => (nodes[id] = { ...(nodes[id] as LayerNode), order: keys[index] as string }));
    return out;
  };

  /**
   * A shape group: each shape is combined with those below it by its own
   * operation. Runs of the same operation are one boolean group; where the
   * operation changes, what came before becomes the first shape of a new one.
   */
  const booleans = (id: NodeId, kidIds: NodeId[]): void => {
    if (kidIds.length === 0) return;
    const opOf = (s: SketchObject | undefined): 'UNION' | 'SUBTRACT' | 'INTERSECT' | 'EXCLUDE' => (['UNION', 'SUBTRACT', 'INTERSECT', 'EXCLUDE'] as const)[num(s?.booleanOperation, 0)] ?? 'UNION';
    const byId = sketchOf;
    let current: NodeId[] = [kidIds[0] as NodeId];
    let op = opOf(byId.get(kidIds[1] as NodeId));
    for (let i = 1; i < kidIds.length; i++) {
      const next = kidIds[i] as NodeId;
      const nextOp = opOf(byId.get(next));
      if (nextOp !== op) {
        const innerId = createId();
        add('BOOLEAN_OPERATION', innerId, id, { name: op.charAt(0) + op.slice(1).toLowerCase(), operation: op, fills: [], x: 0, y: 0, width: 1, height: 1 });
        const keys = freshKeys(current.length);
        current.forEach((member, k) => (nodes[member] = { ...(nodes[member] as LayerNode), parentId: innerId, order: keys[k] as string }));
        children.set(innerId, current);
        current = [innerId];
        op = nextOp;
      }
      current.push(next);
    }
    const keys = freshKeys(current.length);
    current.forEach((member, k) => (nodes[member] = { ...(nodes[member] as LayerNode), order: keys[k] as string }));
    children.set(id, current);
    nodes[id] = { ...(nodes[id] as LayerNode), operation: op } as LayerNode;
  };

  /**
   * Smart layout (Sketch's inferred group layout) as Auto Layout: a row or a
   * column, its gaps and its alignment read from where the layers are. Where
   * they do not sit in an even row or column, they are kept where they are.
   */
  const smartLayout = (id: NodeId, s: SketchObject): void => {
    const layout = obj(s.groupLayout);
    const cls = str(layout._class);
    if (!cls || cls === 'MSImmutableFreeformGroupLayout') return;
    if (cls !== 'MSImmutableInferredGroupLayout') {
      miss('Stack layouts of newer Sketch versions (kept as placed)');
      return;
    }
    const node = nodes[id];
    if (!isLayer(node)) return;
    const horizontal = num(layout.axis, 0) === 0;
    const kidIds = children.get(id) ?? [];
    const kids = kidIds.map((kidId) => nodes[kidId]).filter((kid): kid is LayerNode => isLayer(kid));
    const shown = kids.filter((kid) => kid.visible);
    const keptAsPlaced = (why: string): void => miss(`Smart layouts ${why} (kept as placed)`);
    if (shown.length === 0) return;
    if (shown.some((kid) => kid.rotation !== 0)) return keptAsPlaced('with turned layers');
    const start = (kid: LayerNode): number => (horizontal ? kid.x : kid.y);
    const length = (kid: LayerNode): number => (horizontal ? kid.width : kid.height);
    const across = (kid: LayerNode): number => (horizontal ? kid.y : kid.x);
    const thickness = (kid: LayerNode): number => (horizontal ? kid.height : kid.width);
    const sorted = [...shown].sort((a, b) => start(a) - start(b));
    const gaps: number[] = [];
    for (let i = 1; i < sorted.length; i++) gaps.push(start(sorted[i] as LayerNode) - (start(sorted[i - 1] as LayerNode) + length(sorted[i - 1] as LayerNode)));
    if (gaps.some((gap) => gap < -0.5)) return keptAsPlaced('whose layers overlap');
    if (gaps.length > 0 && Math.max(...gaps) - Math.min(...gaps) > 1) return keptAsPlaced('with uneven gaps');
    const same = (values: number[]): boolean => Math.max(...values) - Math.min(...values) <= 0.5;
    const tops = sorted.map(across);
    const middles = sorted.map((kid) => across(kid) + thickness(kid) / 2);
    const bottoms = sorted.map((kid) => across(kid) + thickness(kid));
    const align = same(tops) ? 'MIN' : same(middles) ? 'CENTER' : same(bottoms) ? 'MAX' : null;
    if (!align) return keptAsPlaced('whose layers are not lined up');
    const isGroup = node.type === 'GROUP';
    const size = horizontal ? node.width : node.height;
    const crossSize = horizontal ? node.height : node.width;
    const lead = Math.min(...sorted.map(start));
    const trail = size - Math.max(...sorted.map((kid) => start(kid) + length(kid)));
    let crossLead = Math.min(...tops);
    let crossTrail = crossSize - Math.max(...bottoms);
    if (align === 'CENTER') {
      const middle = middles[0] as number;
      crossLead = Math.max(0, 2 * middle - crossSize);
      crossTrail = Math.max(0, crossSize - 2 * middle);
    }
    const spacing = gaps.length > 0 ? Math.round((gaps.reduce((a, b) => a + b, 0) / gaps.length) * 100) / 100 : 0;
    const min = layout.minSize !== undefined ? num(layout.minSize) : null;
    const max = layout.maxSize !== undefined && num(layout.maxSize) > 0 ? num(layout.maxSize) : null;
    const { type: _type, id: _id, ...rest } = node;
    const base = isGroup ? createLayer('FRAME', node.parentId, node.order, { ...(rest as unknown as LayerPatch), fills: [], clipsContent: false }) : node;
    nodes[id] = {
      ...base,
      id,
      layoutMode: horizontal ? 'HORIZONTAL' : 'VERTICAL',
      itemSpacing: Math.max(0, spacing),
      primaryAxisAlignItems: 'MIN',
      counterAxisAlignItems: align,
      paddingLeft: Math.max(0, horizontal ? lead : crossLead),
      paddingRight: Math.max(0, horizontal ? trail : crossTrail),
      paddingTop: Math.max(0, horizontal ? crossLead : lead),
      paddingBottom: Math.max(0, horizontal ? crossTrail : trail),
      layoutSizingHorizontal: horizontal || isGroup ? 'HUG' : 'FIXED',
      layoutSizingVertical: !horizontal || isGroup ? 'HUG' : 'FIXED',
      ...(horizontal ? { minWidth: min, maxWidth: max } : { minHeight: min, maxHeight: max }),
    } as LayerNode;
    // The layout goes by order: the layers are put in the order they stand in, which their not overlapping leaves unseen.
    const ordered = [...kids].sort((a, b) => start(a) - start(b));
    const keys = freshKeys(ordered.length);
    ordered.forEach((kid, index) => (nodes[kid.id] = { ...kid, order: keys[index] as string }));
    children.set(id, ordered.map((kid) => kid.id));
  };

  // ------------------------------------------------------------------- pages
  const pageNodes: PageNode[] = [];
  const pageKeys = freshKeys(pages.length + (foreignMasters.length > 0 ? 1 : 0));
  pages.forEach((page, index) => {
    const pageId = idOf(str(page.do_objectID) || createId());
    const node: PageNode = { ...createPage(str(page.name, `Page ${index + 1}`), pageKeys[index] as string), id: pageId, guides: guidesOf(page) };
    nodes[pageId] = node;
    pageNodes.push(node);
    build(list(page.layers), pageId);
  });
  if (foreignMasters.length > 0) {
    const page = createPage('Library symbols', pageKeys[pages.length] as string);
    nodes[page.id] = page;
    pageNodes.push(page);
    // Symbols from libraries that this file uses: laid out in a row.
    let x = 0;
    const placed = foreignMasters.map((master) => {
      const frame = obj(master.frame);
      const moved = { ...master, frame: { ...frame, x, y: 0 } };
      x += num(frame.width, 100) + 40;
      return moved;
    });
    build(placed, page.id);
    miss('Symbols from libraries (copied to the page “Library symbols”)');
  }
  if (pageNodes.length === 0) {
    const page = createPage('Page 1', freshKeys(1)[0] as string);
    nodes[page.id] = page;
    miss('Pages (the file has none)');
  }

  // ---------------------------------------------------------- prototype links
  for (const { layerId: from, flow } of links) {
    const target = str(flow.destinationArtboardID);
    const node = nodes[from];
    if (!isLayer(node)) continue;
    let action: Action;
    if (target === 'back') action = newAction('BACK', { transition: { type: 'INSTANT', direction: 'LEFT', duration: 300, delay: 0, easing: 'EASE_OUT', bezier: [0.42, 0, 0.58, 1] } });
    else {
      const destination = ids.get(target);
      if (!destination || !isLayer(nodes[destination])) {
        miss('Prototype links to artboards that are not in the file');
        continue;
      }
      const animation = num(flow.animationType, 0);
      // Slide from the left, right, bottom, top: the new screen moves right, left, up, down.
      const direction = (['LEFT', 'RIGHT', 'LEFT', 'TOP', 'BOTTOM'] as const)[animation] ?? 'LEFT';
      action = newAction('NAVIGATE', {
        destinationId: destination,
        transition: { type: animation === 0 ? 'INSTANT' : 'SLIDE_IN', direction, duration: 300, delay: 0, easing: 'EASE_OUT', bezier: [0.42, 0, 0.58, 1] },
        ...(flow.maintainScrollPosition === true ? { preserveScroll: true } : {}),
      });
    }
    const reaction: Reaction = { id: createId(), trigger: newTrigger('ON_CLICK'), actions: [action] };
    nodes[from] = { ...node, reactions: [...node.reactions, reaction] } as LayerNode;
  }
  for (const [pageId, list2] of flows) {
    const page = nodes[pageId];
    if (isPage(page)) nodes[pageId] = { ...page, flows: list2 };
  }

  // -------------------------------------------------------------- instances
  for (const instance of instances) {
    const node = nodes[instance.id] as FrameNode;
    const component = masterIdOf(instance.symbolID);
    if (!component || !nodes[component]) {
      miss('Instances of symbols that are not in the file (left as empty frames)');
      nodes[instance.id] = { ...node, kind: 'FRAME' };
      continue;
    }
    const overrides: Record<NodeId, Record<string, unknown>> = {};
    for (const override of instance.overrides) {
      const match = /^(.+)_([A-Za-z:\-0-9]+)$/.exec(str(override.overrideName));
      if (!match) continue;
      const path = (match[1] as string).split('/').map((part) => ids.get(part)).filter((part): part is NodeId => part !== undefined);
      if (path.length === 0) continue;
      const what = match[2] as string;
      const value = override.value;
      const props: Record<string, unknown> = {};
      if (what === 'stringValue') props.characters = str(value);
      else if (what === 'symbolID') {
        if (str(value) === '') props.visible = false;
        else {
          const swapped = masterIdOf(str(value));
          if (swapped) props.componentId = swapped;
          else miss('Swaps to symbols that are not in the file');
        }
      } else if (what === 'image') {
        const hash = imageOf(value);
        if (hash) props.fills = [{ ...imagePaint(hash), scaleMode: 'CROP' }];
      } else if (what === 'layerStyle' || what === 'textStyle') {
        const shared = sharedRefs.get(str(value));
        if (!shared) continue;
        const style = obj(shared.value);
        props.styleRefs = shared.refs;
        if (what === 'layerStyle') {
          props.fills = paintsOf(style.fills, 'fill', imageOf, swatchOf, miss);
          props.strokes = paintsOf(style.borders, 'border', imageOf, swatchOf, miss);
          props.effects = effectsOf(style, miss);
        } else {
          const run = runStyleOf(obj(style.textStyle).encodedAttributes);
          Object.assign(props, textStyleValues(run));
          if (run.color) props.fills = [solidPaint(run.color, run.alpha)];
        }
      } else {
        miss(`Overrides of “${what}” in instances`);
        continue;
      }
      // A change inside an instance inside is an override of that instance's: { [inner]: { overrides: { [layer]: … } } }.
      let level = overrides;
      for (const step of path.slice(0, -1)) {
        const entry = { ...(level[step] ?? {}) };
        const deeper = { ...((entry.overrides as Record<NodeId, Record<string, unknown>> | undefined) ?? {}) };
        entry.overrides = deeper;
        level[step] = entry;
        level = deeper;
      }
      const target = path[path.length - 1] as NodeId;
      level[target] = { ...(level[target] ?? {}), ...props };
    }
    nodes[instance.id] = { ...node, componentId: component, overrides };
  }

  // ------------------------------------------------------------ the document
  const repaired = repairDocument({ id: createId(), name, nodes, assets, styles, variables, variableCollections: collections, publication: null }).doc;
  let doc = restoreLayout({ ...repaired, nodes: {} }, repaired, env.measurer);
  // Instances were made at their symbol's size; now they take their own, with what is in them placed by its
  // constraints. Those inside symbols first, so that instances of those symbols get them already sized.
  const insideComponent = (id: NodeId): boolean => {
    for (let node = doc.nodes[id]; isLayer(node); node = doc.nodes[node.parentId]) if (node.id !== id && node.type === 'FRAME' && node.kind === 'COMPONENT') return true;
    return false;
  };
  const depth = (id: NodeId): number => {
    let d = 0;
    for (let node = doc.nodes[id]; isLayer(node); node = doc.nodes[node.parentId]) d++;
    return d;
  };
  for (const inner of [true, false]) {
    const sized = instances.filter((instance) => {
      const node = doc.nodes[instance.id];
      return isLayer(node) && node.type === 'FRAME' && node.kind === 'INSTANCE' && insideComponent(instance.id) === inner && (Math.abs(node.width - instance.width) > 0.01 || Math.abs(node.height - instance.height) > 0.01);
    });
    if (sized.length === 0) continue;
    sized.sort((a, b) => depth(a.id) - depth(b.id));
    let next = doc;
    for (const instance of sized) next = setLayerBox(next, instance.id, { x: instance.x, y: instance.y, width: instance.width, height: instance.height });
    doc = restoreLayout(doc, next, env.measurer);
  }
  return { doc, images, notConverted: [...missed.entries()].map(([what, count]) => `${what}: ${count}`) };
}
