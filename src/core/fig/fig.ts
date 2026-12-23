import { figRangeTokensIn, figRangeTokensOut } from './figRangeTokens';
import { figLayoutChildOut, figLayoutFrameOut, figTextOut } from './figLayout';
import { evoraData, evoraEntry } from './figEvoraData';
import { figExtrasIn, figExtrasOut, figExtrasSchema, figMeasurementsPlaced, figVariableValue } from './figExtras';
import { figStrokeOut, figVectorIn, figVectorOut, figVectorsSchema } from './figVectors';
import { figGridChildIn, figGridChildOut, figGridFrameIn, figGridFrameOut } from './figGrid';
import { figDeviceIn, figDeviceOut } from './figDevice';
import { figDirectionIn, figFeaturesIn, figFontName, figHyperlinkIn, figLanguageIn, figLanguageOut, figListsIn, figPercentsIn, figRangeDetailsIn, figTextDetailsOut, figVariationsIn, withoutStyleAxes } from './figText';
import { figCornersOut, figOverridesOut } from './figOverridesOut';
import { figTextPlacesIn, figTextPlacesOut, holdsFor } from './figTextPlaces';
import { figGridsOut, figInnerVariables, figLayerTokensOut, figPaintVariable, figStopVariables, figTokenNodes } from './figTokens';
import { normalizeRanges } from '../text/ranges';
import { cleanProfile } from '../vector/widthProfile';
import { figVideoFor, figVideoPlayback } from './figVideo';
import { FIG_LIBRARY, isSoftDeleted, keptComponents, linkAssetRefs } from './figInternal';
import { mirrorId } from '../components/instances';
import { FIG_ICON_SKIP, figDrawnTexts, FigIcons, FigIconsOut, isIconFamily, type FigIconFont } from './figIcons';
import { slotMirror } from '../components/slots';
import { applyConstraints, setLayerBox } from '../ops/transform';
import { patchNodes, setNodes } from '../document/mutate';
import { pageKindProps } from '../document/pageKind';
import { isJamKind, jamConnectors, jamNote, type JamConnector } from './figJam';
import { mapNetwork, networkBounds, scaleNetwork, translateNetwork } from '../vector/network';
import { FIGMA_SCOPES } from '../tokens/tokens';
import { createLayer, createPage } from '../document/factory';
import {
  isLayer,
  isPage,
  isBlur,
  isGradient,
  isShadow,
  type AssetInfo,
  type BlendMode,
  type DesignNode,
  type Document,
  type Effect,
  type GradientPaint,
  type FrameNode,
  type LayerNode,
  type LayerPatch,
  type LayerType,
  type NodeId,
  type Paint,
  type RGB,
  type VectorNetwork,
  type VideoActionType,
  type Action,
  type ActionType,
  type ComponentProp,
  type Constraints,
  type Flow,
  type PropRefs,
  type Reaction,
  type Style,
  type StyleRefs,
  type TextCase,
  type TextNode,
  type TextDecoration,
  type TextRangeStyle,
  type TextStyleRange,
  type Transition,
  type TriggerType,
  type Variable,
  type VariableCollection,
  type VariableValue,
  type LayoutGrid,
  type ExportSetting,
  type OverlayPosition,
  POINTER_DELAY_TRIGGERS,
} from '../document/schema';
import { networkFromSubpaths, type Subpath } from '../import/pathData';
import { mirrorNetwork, shapeNetwork } from '../vector/shapes';
import { repairDocument } from '../document/validate';
import { readZip, writeZip, isZip } from '../files/zip';
import { createId } from '../ids';
import { restoreLayout } from '../layout/restore';
import { applyToPoint, invert, multiply, type Matrix } from '../math/matrix';
import { freshKeys } from '../order';
import { getChildIds, getLibraryPages, getPages, sortByPaintOrder } from '../scene/tree';
import type { TextMeasurer } from '../text/layout';
import { compileSchema, decodeBinarySchema, encodeBinarySchema, KiwiError, parseSchemaText, type KiwiObject, type KiwiValue } from './kiwi';
import { figMotionIn, figMotionNotes, figMotionOut, figMotionSchema, figMotionStylesIn } from './figMotion';
import { figBindingsIn, figConsumption, figInnerBindingsIn, figPropRefsIn } from './figBindings';
import { boundLayers, figAssignmentsIn, figAssignmentsOut, figPropAliases, figPropDefsOut, figPropExtras, figPropRefsOut } from './figComponentProps';
import { isNoGuid, NO_GUID } from './figFields';
import { variableNamed } from './figExpression';
import { figArcIn, figArcOut, figHugsKept, figTurnedFills, figTurnedSizes } from './figInside';
import { FigOverrideReader, FigTree } from './figOverridesIn';
import { placeSlotFrame, slotFramesIn } from './figSlots';
import { figPrototypeWriter, figReactionsOut, keyOf, MEDIA_ACTIONS } from './figPrototype';
import { FIG_SCHEMA } from './figSchema';
import { sha1, toHex } from './sha1';
import { figImageCrop, figImageFilters, figPaintFilter } from './imagePaint';
import { figExportSettingsOut, figPaintBlendIn } from './figSlice';
import { isZstd, zstdDecompress, ZstdError } from './zstd';

/**
 * Figma's `.fig` files, read into a document and written from one.
 *
 * What is known of the format comes from the files themselves, not from a
 * published specification, and Figma changes it without notice. A `.fig`
 * file is a ZIP archive holding `canvas.fig` (and `images/`, `meta.json`,
 * a thumbnail), or that `canvas.fig` on its own. `canvas.fig` begins with
 * "fig-kiwi", a version number, and then chunks, each its length and its
 * bytes, compressed with deflate or Zstandard: first the schema of the data,
 * in Kiwi's binary form, then the data, a message whose `nodeChanges` are
 * every node of the file. Since the schema travels with the data, the data
 * is read by the names of its fields, whatever their numbers are.
 *
 * Reading converts what this application has a place for and lists the
 * rest; nothing is dropped without being named.
 */


export { keyOf } from './figPrototype';
export { figIconTexts } from './figIcons';
export type { FigIcon, FigIconCommand, FigIconFont } from './figIcons';

export class FigError extends Error {}

export interface FigEnvironment {
  /** Undoes raw deflate (for ZIP entries and older chunks), giving no more than `limit` bytes when one is given (it throws beyond). */
  inflateRaw(bytes: Uint8Array, limit?: number): Promise<Uint8Array>;
  /** Compresses with raw deflate, for writing. */
  deflateRaw(bytes: Uint8Array): Promise<Uint8Array>;
  /** The SHA-256 of bytes, as hex: how this application names its images. */
  sha256Hex(bytes: Uint8Array): Promise<string>;
  /** Lays text out as the editor does, for converting text and instances. */
  measurer: TextMeasurer;
  /** Gets the fonts of a document that is about to be laid out, and gives the font files to keep with it. */
  prepareText?(doc: Document): Promise<Document['assets']>;
}

export interface FigRead {
  doc: Document;
  /** The bytes of each image the document uses, by this application's hash. */
  images: Record<string, { mimeType: string; bytes: Uint8Array }>;
  /** The icons of the icon fonts it uses, as Figma drew them: for a font to show them with where the real one is not installed. */
  iconFonts: FigIconFont[];
  /** What the file has that was not converted, each said once, with how many. */
  notConverted: string[];
  /** The version number the file says it is. */
  version: number;
}

const MAGIC = 'fig-kiwi';
/** The version written in files made here: one Figma writes today. It takes the animation out of files of old versions (48 was one). */
const WRITE_VERSION = 101;

export { FIG_SCHEMA } from './figSchema';

// ------------------------------------------------------------------ reading

/** The chunks of a `canvas.fig`, after its header. */
function chunks(bytes: Uint8Array): { version: number; parts: Uint8Array[]; jam: boolean } {
  const header = String.fromCharCode(...bytes.subarray(0, 8));
  // FigJam files say "fig-jam." in the same place, and are laid out the same way.
  if (header !== MAGIC && header !== 'fig-jam.') throw new FigError('This is not a Figma file: it does not begin as one does.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint32(8, true);
  const parts: Uint8Array[] = [];
  let at = 12;
  while (at + 4 <= bytes.length) {
    const size = view.getUint32(at, true);
    at += 4;
    if (at + size > bytes.length) throw new FigError('The Figma file ends in the middle of its data: it is damaged or cut short.');
    parts.push(bytes.subarray(at, at + size));
    at += size;
  }
  if (parts.length < 2) throw new FigError('The Figma file has no data in it.');
  return { version, parts, jam: header !== MAGIC };
}

async function unpack(part: Uint8Array, env: FigEnvironment): Promise<Uint8Array> {
  if (isZstd(part)) return zstdDecompress(part);
  try {
    return await env.inflateRaw(part);
  } catch {
    throw new FigError('Part of the Figma file is compressed in a way that cannot be read.');
  }
}

function mimeOf(bytes: Uint8Array): string | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57) return 'image/webp';
  return null;
}

/** The size of a picture, read from its header. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const mime = mimeOf(bytes);
  try {
    if (mime === 'image/png') return { width: view.getUint32(16), height: view.getUint32(20) };
    if (mime === 'image/gif') return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
    if (mime === 'image/jpeg') {
      for (let at = 2; at + 9 < bytes.length; ) {
        const marker = bytes[at + 1] as number;
        const length = view.getUint16(at + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
        at += 2 + length;
      }
    }
    if (mime === 'image/webp' && bytes[15] === 0x58) return { width: 1 + (bytes[24] as number) + ((bytes[25] as number) << 8) + ((bytes[26] as number) << 16), height: 1 + (bytes[27] as number) + ((bytes[28] as number) << 8) + ((bytes[29] as number) << 16) };
  } catch {
    // A header too short to read: the size is not known.
  }
  return { width: 1, height: 1 };
}

const obj = (value: KiwiValue | undefined): KiwiObject => (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array) ? (value as KiwiObject) : {});
const list = (value: KiwiValue | undefined): KiwiValue[] => (Array.isArray(value) ? value : []);
const num = (value: KiwiValue | undefined, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const str = (value: KiwiValue | undefined, fallback = ''): string => (typeof value === 'string' ? value : fallback);
const guidKey = (value: KiwiValue | undefined): string => `${num(obj(value).sessionID)}:${num(obj(value).localID)}`;
const colour = (value: KiwiValue | undefined): { color: RGB; a: number } => {
  const c = obj(value);
  return { color: { r: num(c.r), g: num(c.g), b: num(c.b) }, a: num(c.a, 1) };
};
/** A Figma matrix (m00 m01 m02 / m10 m11 m12) as this application's [a b c d e f]. */
const matrixOf = (value: KiwiValue | undefined): Matrix => {
  const m = obj(value);
  return [num(m.m00, 1), num(m.m10), num(m.m01), num(m.m11, 1), num(m.m02), num(m.m12)];
};

const BLENDS: Record<string, BlendMode> = { NORMAL: 'NORMAL', PASS_THROUGH: 'NORMAL', DARKEN: 'DARKEN', MULTIPLY: 'MULTIPLY', COLOR_BURN: 'COLOR_BURN', LIGHTEN: 'LIGHTEN', SCREEN: 'SCREEN', COLOR_DODGE: 'COLOR_DODGE', OVERLAY: 'OVERLAY', SOFT_LIGHT: 'SOFT_LIGHT', HARD_LIGHT: 'HARD_LIGHT', DIFFERENCE: 'DIFFERENCE', EXCLUSION: 'EXCLUSION', HUE: 'HUE', SATURATION: 'SATURATION', COLOR: 'COLOR', LUMINOSITY: 'LUMINOSITY' };

/** A vector network as Figma stores it in a blob: its points, its curves and its filled regions, scaled from `normalizedSize`. */
export function readVectorBlob(bytes: Uint8Array, scaleX: number, scaleY: number): VectorNetwork {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vertexCount = view.getUint32(0, true);
  const segmentCount = view.getUint32(4, true);
  if (12 + vertexCount * 12 + segmentCount * 28 > bytes.length) throw new FigError('A vector of the Figma file is damaged.');
  let at = 12;
  const vertices = [];
  for (let i = 0; i < vertexCount; i++, at += 12) vertices.push({ x: view.getFloat32(at + 4, true) * scaleX, y: view.getFloat32(at + 8, true) * scaleY });
  const segments = [];
  for (let i = 0; i < segmentCount; i++, at += 28) {
    const start = view.getUint32(at + 4, true);
    const end = view.getUint32(at + 16, true);
    if (start >= vertexCount || end >= vertexCount) throw new FigError('A vector of the Figma file is damaged.');
    segments.push({ start, end, tangentStart: { x: view.getFloat32(at + 8, true) * scaleX, y: view.getFloat32(at + 12, true) * scaleY }, tangentEnd: { x: view.getFloat32(at + 20, true) * scaleX, y: view.getFloat32(at + 24, true) * scaleY } });
  }
  return { vertices, segments };
}

/** The points of a line that has them (its ends may differ), or null when they can't be read. Only which is which matters. */
function lineNetwork(blob: Uint8Array): VectorNetwork | null {
  try {
    return readVectorBlob(blob, 1, 1);
  } catch {
    return null;
  }
}

/** A vector network as a Figma blob, with no regions (a region is worked out from the curves when there is none). */
export function writeVectorBlob(network: VectorNetwork): Uint8Array {
  const out = new Uint8Array(12 + network.vertices.length * 12 + network.segments.length * 28);
  const view = new DataView(out.buffer);
  view.setUint32(0, network.vertices.length, true);
  view.setUint32(4, network.segments.length, true);
  view.setUint32(8, 0, true);
  let at = 12;
  for (const vertex of network.vertices) {
    view.setFloat32(at + 4, vertex.x, true);
    view.setFloat32(at + 8, vertex.y, true);
    at += 12;
  }
  for (const segment of network.segments) {
    view.setUint32(at + 4, segment.start, true);
    view.setFloat32(at + 8, segment.tangentStart.x, true);
    view.setFloat32(at + 12, segment.tangentStart.y, true);
    view.setUint32(at + 16, segment.end, true);
    view.setFloat32(at + 20, segment.tangentEnd.x, true);
    view.setFloat32(at + 24, segment.tangentEnd.y, true);
    at += 28;
  }
  return out;
}

/** Where a gradient goes, from a Figma paint's transform (which maps the layer's box onto the gradient's own space). */
function gradientEnds(transform: Matrix, radial: boolean): { from: { x: number; y: number }; to: { x: number; y: number } } {
  const back = invert(transform);
  return radial ? { from: applyToPoint(back, { x: 0.5, y: 0.5 }), to: applyToPoint(back, { x: 1, y: 0.5 }) } : { from: applyToPoint(back, { x: 0, y: 0.5 }), to: applyToPoint(back, { x: 1, y: 0.5 }) };
}

/** The Figma transform of a gradient from where it goes. */
function gradientTransform(paint: GradientPaint): Matrix {
  const radial = paint.type !== 'GRADIENT_LINEAR';
  const d = { x: paint.to.x - paint.from.x, y: paint.to.y - paint.from.y };
  const n = { x: -d.y, y: d.x };
  // The matrix that takes the gradient's space to the layer's box; Figma keeps its inverse.
  const forward: Matrix = radial ? [2 * d.x, 2 * d.y, 2 * n.x, 2 * n.y, paint.from.x - d.x - n.x, paint.from.y - d.y - n.y] : [d.x, d.y, n.x, n.y, paint.from.x - 0.5 * n.x, paint.from.y - 0.5 * n.y];
  return invert(forward);
}

/**
 * In Figma a group or boolean has no constraints of its own: what is in it
 * follows those it has itself, against the frame around the group. Here the
 * group has them, so it takes what its layers agree on. Where they differ it
 * keeps what the file says for it.
 */
function constrainGroups(nodes: Record<NodeId, DesignNode>): void {
  const inside = new Map<NodeId, LayerNode[]>();
  for (const node of Object.values(nodes)) {
    const parent = isLayer(node) ? nodes[node.parentId] : undefined;
    if (!isLayer(node) || (parent?.type !== 'GROUP' && parent?.type !== 'BOOLEAN_OPERATION')) continue;
    const list = inside.get(parent.id);
    if (list) list.push(node);
    else inside.set(parent.id, [node]);
  }
  const done = new Map<NodeId, Constraints>();
  const settle = (node: LayerNode): Constraints => {
    const layers = inside.get(node.id);
    if (!layers) return node.constraints;
    const known = done.get(node.id);
    if (known) return known;
    const theirs = layers.map(settle);
    const agreed = <K extends keyof Constraints>(axis: K): Constraints[K] => (theirs.every((c) => c[axis] === theirs[0]?.[axis]) ? (theirs[0] as Constraints)[axis] : node.constraints[axis]);
    const constraints = { horizontal: agreed('horizontal'), vertical: agreed('vertical') };
    done.set(node.id, constraints);
    return constraints;
  };
  for (const id of inside.keys()) {
    const node = nodes[id] as LayerNode;
    nodes[id] = { ...node, constraints: settle(node) } as DesignNode;
  }
}

/**
 * The constraints a layer is written with: those of the outermost group or
 * boolean it is in, which it follows here. Where the group has none (top left)
 * and the layers in it differ, each keeps its own, as Figma goes by those.
 */
function constraintsOut(doc: Document): (node: LayerNode) => Constraints {
  const grouping = (node: DesignNode | undefined): LayerNode | null => (node?.type === 'GROUP' || node?.type === 'BOOLEAN_OPERATION' ? node : null);
  const differ = new Map<NodeId, { horizontal: boolean; vertical: boolean }>();
  return (node) => {
    let group = node;
    for (let around = grouping(doc.nodes[node.parentId]); around; around = grouping(doc.nodes[around.parentId])) group = around;
    if (group === node) return node.constraints;
    let found = differ.get(group.id);
    if (!found) {
      const across = new Set<string>();
      const down = new Set<string>();
      const look = (id: NodeId): void => {
        for (const childId of getChildIds(doc, id)) {
          const child = doc.nodes[childId];
          if (grouping(child)) look(childId);
          else if (isLayer(child)) {
            across.add(child.constraints.horizontal);
            down.add(child.constraints.vertical);
          }
        }
      };
      look(group.id);
      found = { horizontal: group.constraints.horizontal === 'MIN' && across.size > 1, vertical: group.constraints.vertical === 'MIN' && down.size > 1 };
      differ.set(group.id, found);
    }
    return { horizontal: (found.horizontal ? node : group).constraints.horizontal, vertical: (found.vertical ? node : group).constraints.vertical };
  };
}

/** Whether a file was saved by Evora: Figma gives the time a file was exported at, which Evora leaves empty. */
function writtenByEvora(zipped: ReadonlyMap<string, Uint8Array>): boolean {
  const meta = zipped.get('meta.json');
  if (!meta) return false;
  try {
    return (JSON.parse(new TextDecoder().decode(meta)) as { exported_at?: unknown }).exported_at === '';
  } catch {
    return false;
  }
}

/**
 * Reads a `.fig` file: a ZIP archive or a bare `canvas.fig`. Throws a
 * `FigError` that says what is wrong when it cannot be read.
 */
export async function readFig(bytes: Uint8Array, name: string, env: FigEnvironment): Promise<FigRead> {
  let canvas = bytes;
  const zipped = new Map<string, Uint8Array>();
  if (isZip(bytes)) {
    let entries;
    try {
      entries = await readZip(bytes, env.inflateRaw);
    } catch (error) {
      throw new FigError(`The Figma file could not be opened as an archive. ${error instanceof Error ? error.message : ''}`);
    }
    for (const entry of entries) zipped.set(entry.name, entry.bytes);
    const found = zipped.get('canvas.fig') ?? [...zipped.entries()].find(([entry]) => /\.(fig|jam)$/.test(entry))?.[1];
    if (!found) throw new FigError('The archive has no canvas.fig in it: it is not a Figma file.');
    canvas = found;
  }
  const { version, parts, jam } = chunks(canvas);
  let message: KiwiObject;
  let drawn: (() => KiwiObject[]) | undefined;
  try {
    const schema = decodeBinarySchema(await unpack(parts[0] as Uint8Array, env));
    // Figma's own caches (laid-out glyphs, sizes worked out for instances, frozen frames) and its edit history are
    // most of a large file and are worked out again here, so they are moved past without being built.
    const skip = new Set(['derivedTextData', 'derivedSymbolData', 'derivedImmutableFrameData', 'editInfo', 'localUndoStack', 'localRedoStack', 'thumbHash', 'thumbHashBase64', 'fontMetaData', 'glyphs', 'baselines', 'logicalIndexToCharacterOffsetMap', 'derivedLines']);
const codec = compileSchema(schema);
    const data = await unpack(parts[1] as Uint8Array, env);
    message = codec.decode('Message', data, skip);
    // (Only some files are read a second time: for the shapes of icon fonts, and the sizes of turned layers that fill.)
    drawn = () => list(codec.decode('Message', data, FIG_ICON_SKIP).nodeChanges).map(obj);
  } catch (error) {
    if (error instanceof KiwiError || error instanceof ZstdError) throw new FigError(`The Figma file's data could not be read: ${error.message}`);
    throw error;
  }
  return convert(message, zipped, name, version, env, drawn, jam);
}

/** A shape as Figma shows it under a transform that skews it: a vector of its outline, moved point by point. */
function skewedShape(node: LayerNode, m: Matrix): LayerNode {
  const outline = shapeNetwork(node);
  const network = outline && mapNetwork(outline, (p) => applyToPoint(m, p));
  const box = network && networkBounds(network);
  if (!network || !box) return node;
  const { fills, strokes, strokeWeight, strokeAlign, strokeCap, strokeJoin, dashPattern, effects, name, visible, locked, opacity, blendMode, isMask, constraints, scrollBehavior, reactions, styleRefs, boundVariables } = node;
  const look = { fills, strokes, strokeWeight, strokeAlign, strokeCap, strokeJoin, dashPattern, effects, name, visible, locked, opacity, blendMode, isMask, constraints, scrollBehavior, reactions, styleRefs, boundVariables };
  const made = createLayer('VECTOR', node.parentId, node.order, { ...look, x: box.x, y: box.y, width: Math.max(0.01, box.width), height: Math.max(0.01, box.height), network: translateNetwork(network, -box.x, -box.y), ...(node.type === 'VECTOR' ? { windingRule: node.windingRule } : {}) } as LayerPatch);
  return { ...made, id: node.id } as LayerNode;
}

async function convert(message: KiwiObject, zipped: Map<string, Uint8Array>, name: string, version: number, env: FigEnvironment, drawn?: () => KiwiObject[], jam = false): Promise<FigRead> {
  const missed = new Map<string, number>();
  const miss = (what: string): void => {
    missed.set(what, (missed.get(what) ?? 0) + 1);
  };
  const blobs = list(message.blobs).map((blob) => obj(blob).bytes).map((bytes) => (bytes instanceof Uint8Array ? bytes : new Uint8Array(0)));
  const changes = list(message.nodeChanges).map(obj).filter((change) => str(change.phase, 'CREATED') !== 'REMOVED');
  // Library styles and variables are referred to by their key: linked to their nodes, where the file has them.
  linkAssetRefs(changes);
  const children = new Map<string, KiwiObject[]>();
  for (const change of changes) {
    const parent = obj(change.parentIndex);
    if (!parent.guid) continue;
    const key = guidKey(parent.guid);
    // Added in place: copying the list for each child made a parent with 100,000 children take billions of steps.
    const siblings = children.get(key);
    if (siblings) siblings.push(change);
    else children.set(key, [change]);
  }
  for (const list of children.values()) list.sort((a, b) => (str(obj(a.parentIndex).position) < str(obj(b.parentIndex).position) ? -1 : str(obj(a.parentIndex).position) > str(obj(b.parentIndex).position) ? 1 : 0));

  // What is animated, taken off the nodes: the rest is read as it is at rest (figMotion.ts).
  const motion = figMotionNotes(changes, children, miss);

  const ids = new Map<string, NodeId>();
  const idOf = (key: string): NodeId => {
    let id = ids.get(key);
    if (!id) {
      id = createId();
      ids.set(key, id);
    }
    return id;
  };

  // Images: named in the archive by the SHA-1 of their bytes, kept here by their SHA-256.
  const images: FigRead['images'] = {};
  const assets: Record<string, AssetInfo> = {};
  const imageHashes = new Map<string, string>();
  const imageFor = async (paint: KiwiObject): Promise<string | null> => {
    const hash = obj(paint.image).hash;
    const key = hash instanceof Uint8Array ? toHex(hash) : '';
    if (imageHashes.has(key)) return imageHashes.get(key) as string;
    const blob = num(obj(paint.image).dataBlob, -1);
    const bytes = zipped.get(`images/${key}`) ?? (blob >= 0 ? blobs[blob] : undefined);
    const mime = bytes ? mimeOf(bytes) : null;
    if (!bytes || !mime) {
      miss('Image fills whose pictures are not in the file (a bare canvas.fig keeps none)');
      return null;
    }
    const ours = await env.sha256Hex(bytes);
    images[ours] = { mimeType: mime, bytes };
    assets[ours] = { mimeType: mime, ...imageSize(bytes), name: str(obj(paint.image).name, 'Image') };
    imageHashes.set(key, ours);
    return ours;
  };

  /** The variable a value stands for, when it is an alias to one: `{ value: { alias: { guid } } }`. */
  const aliasOf = (value: KiwiValue | undefined): NodeId | null => {
    const alias = obj(obj(obj(value).value).alias);
    return alias.guid ? idOf(guidKey(alias.guid)) : null;
  };

  /**
   * The paints of a layer. With `bind`, a solid paint whose colour is a
   * variable is bound to it, as `fills.N` or `strokes.N`.
   */
  const paints = async (values: KiwiValue | undefined, bind?: { key: string; out: Record<string, string> }): Promise<Paint[]> => {
    const out: Paint[] = [];
    for (const value of list(values)) {
      const before = out.length;
      try {
      const paint = obj(value);
      const type = str(paint.type, 'SOLID');
      const visible = paint.visible !== false;
      const opacity = num(paint.opacity, 1);
      if (type === 'SOLID') {
        const c = colour(paint.color);
        const variable = aliasOf(paint.colorVar);
        if (bind && variable) bind.out[`${bind.key}.${out.length}`] = variable;
        out.push({ type: 'SOLID', color: c.color, opacity: opacity * c.a, visible });
      } else if (type.startsWith('GRADIENT_')) {
        const stops = list(paint.stops).map((stop) => {
          const c = colour(obj(stop).color);
          return { position: Math.min(1, Math.max(0, num(obj(stop).position))), color: c.color, opacity: c.a };
        });
        if (stops.length < 2) continue;
        // The stops again, with the variables their colours are linked to.
        if (bind) list(paint.stopsVar).forEach((stop, index) => {
          const variable = index < stops.length ? aliasOf(obj(stop).colorVar) : null;
          if (variable) bind.out[`${bind.key}.${out.length}.stops.${index}`] = variable;
        });
        out.push({ type: type as GradientPaint['type'], stops, ...gradientEnds(paint.transform ? matrixOf(paint.transform) : [1, 0, 0, 1, 0, 0], type !== 'GRADIENT_LINEAR'), opacity, visible });
      } else if (type === 'IMAGE') {
        const hash = await imageFor(paint);
        if (!hash) continue;
        const mode = str(paint.imageScaleMode, 'FILL');
        const crop = mode === 'STRETCH' ? figImageCrop(paint.transform) : { x: 0, y: 0, width: 1, height: 1 };
        if (!crop) miss('Turned or skewed crops of image fills (shown whole)');
        const filters = figImageFilters(obj(paint.paintFilter ?? paint.filters));
        if (filters.unsupported) miss('Image adjustments other than exposure, contrast, saturation, temperature, tint, highlights and shadows');
        // Figma keeps turns past a whole one (450 in files made by it): kept here within one turn.
        const turn = num(paint.rotation, 0) % 360;
        out.push({
          type: 'IMAGE',
          imageHash: hash,
          scaleMode: mode === 'FIT' ? 'FIT' : mode === 'TILE' ? 'TILE' : mode === 'STRETCH' ? 'CROP' : 'FILL',
          crop: crop ?? { x: 0, y: 0, width: 1, height: 1 },
          tileScale: num(paint.scale, 1),
          ...filters.values,
          flipX: false,
          flipY: false,
          ...(turn % 360 !== 0 ? { rotation: turn } : {}),
          opacity,
          visible,
        });
      } else if (type === 'VIDEO' && paint.imageThumbnail) {
        // A video is shown by its still: this application has no moving pictures.
        const hash = await imageFor({ ...paint, image: paint.imageThumbnail });
        const video = hash ? await figVideoFor(paint, zipped, blobs, env.sha256Hex) : null;
        if (hash && video) {
          images[video.hash] = { mimeType: video.mimeType, bytes: video.bytes };
          assets[video.hash] = { ...(assets[hash] as AssetInfo), mimeType: video.mimeType, name: str(obj(paint.video).name, 'Video') };
        }
        if (hash) out.push({ type: 'IMAGE', imageHash: hash, scaleMode: 'FILL', crop: { x: 0, y: 0, width: 1, height: 1 }, tileScale: 1, exposure: 0, contrast: 0, saturation: 0, flipX: false, flipY: false, ...(video ? { video: { hash: video.hash, ...figVideoPlayback(paint) } } : {}), opacity, visible });
        if (!video) miss('Video fills whose videos are not in the file (shown as their first frame)');
      } else if (type === 'PATTERN' && (paint.sourceNodeId || paint.sourceNodeID)) {
        // Names as Figma's own pattern paint has them; the source is a layer of the file.
        const source = paint.sourceNodeId ?? paint.sourceNodeID;
        const spacing = obj(paint.spacing);
        const tile = str(paint.tileType, 'RECTANGULAR');
        out.push({
          type: 'PATTERN',
          sourceNodeId: typeof source === 'string' ? idOf(source) : idOf(guidKey(source)),
          tileType: tile === 'HORIZONTAL_HEXAGONAL' || tile === 'VERTICAL_HEXAGONAL' ? tile : 'RECTANGULAR',
          scalingFactor: num(paint.scalingFactor, 1),
          spacing: { x: num(spacing.x), y: num(spacing.y) },
          horizontalAlignment: str(paint.horizontalAlignment) === 'CENTER' ? 'CENTER' : str(paint.horizontalAlignment) === 'END' ? 'END' : 'START',
          opacity,
          visible,
        });
      } else miss(`Paints of the kind “${type}”`);
      } finally {
        // The paint's own blend mode (LINEAR_BURN and LINEAR_DODGE become their nearest).
        figPaintBlendIn(out, before, str(obj(value).blendMode, 'NORMAL'));
      }
    }
    return out;
  };

  /** Figma's stored outline of a shape (its fill or stroke geometry): commands in a blob, 1 move, 2 line, 3 quadratic, 4 cubic, 0 close. */
  const geometryOf = (values: KiwiValue | undefined): Subpath[] => {
    const out: Subpath[] = [];
    for (const value of list(values)) {
      const bytes = blobs[num(obj(value).commandsBlob, -1)];
      if (!bytes) continue;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let at = 0;
      let current: Subpath | null = null;
      let point = { x: 0, y: 0 };
      const f = (): number => {
        const v = view.getFloat32(at, true);
        at += 4;
        return v;
      };
      try {
        while (at < bytes.length) {
          const command = bytes[at++] as number;
          if (command === 0) {
            if (current && current.curves.length > 0) {
              const first = current.start;
              if (point.x !== first.x || point.y !== first.y) current.curves.push({ p0: point, p1: point, p2: first, p3: first });
              current.closed = true;
              point = first;
            }
            current = null;
          } else if (command === 1) {
            point = { x: f(), y: f() };
            current = { curves: [], closed: false, start: point };
            out.push(current);
          } else if (command === 2 || command === 3 || command === 4) {
            if (!current) {
              current = { curves: [], closed: false, start: point };
              out.push(current);
            }
            if (command === 2) {
              const to = { x: f(), y: f() };
              current.curves.push({ p0: point, p1: point, p2: to, p3: to });
              point = to;
            } else if (command === 3) {
              const c = { x: f(), y: f() };
              const to = { x: f(), y: f() };
              current.curves.push({ p0: point, p1: { x: point.x + (2 / 3) * (c.x - point.x), y: point.y + (2 / 3) * (c.y - point.y) }, p2: { x: to.x + (2 / 3) * (c.x - to.x), y: to.y + (2 / 3) * (c.y - to.y) }, p3: to });
              point = to;
            } else {
              const p1 = { x: f(), y: f() };
              const p2 = { x: f(), y: f() };
              const to = { x: f(), y: f() };
              current.curves.push({ p0: point, p1, p2, p3: to });
              point = to;
            }
          } else break;
        }
      } catch {
        // A blob that ends early keeps what was read of it.
      }
    }
    return out.filter((path) => path.curves.length > 0);
  };

  const effects = (values: KiwiValue | undefined, bound?: Record<string, string>): Effect[] => {
    let index = 0;
    return list(values).flatMap((value) => {
      const effect = effectsOf(value);
      // Links to variables, by the place of the effect among those kept.
      if (bound && effect.length > 0) figInnerBindingsIn('effects', index, obj(value), aliasOf, bound);
      index += effect.length;
      return effect;
    });
  };
  const effectsOf = (value: KiwiValue): Effect[] => {
      const effect = obj(value);
      const type = str(effect.type);
      const visible = effect.visible !== false;
      if (type === 'DROP_SHADOW' || type === 'INNER_SHADOW') {
        const c = colour(effect.color);
        return [{ type, color: c.color, opacity: c.a, offsetX: num(obj(effect.offset).x), offsetY: num(obj(effect.offset).y), blur: num(effect.radius), spread: num(effect.spread), visible }];
      }
      if (type === 'FOREGROUND_BLUR' || type === 'BACKGROUND_BLUR' || type === 'LAYER_BLUR') {
        // A progressive blur is read with the names Figma's own effects have; an older file has none of them.
        const progressive = str(effect.blurType) === 'PROGRESSIVE' || str(effect.blurOpType) === 'PROGRESSIVE';
        const point = (value: KiwiValue | undefined, fallback: { x: number; y: number }): { x: number; y: number } =>
          value ? { x: num(obj(value).x, fallback.x), y: num(obj(value).y, fallback.y) } : fallback;
        return [
          {
            type: type === 'BACKGROUND_BLUR' ? 'BACKGROUND_BLUR' : 'LAYER_BLUR',
            radius: num(effect.radius),
            blurType: progressive ? 'PROGRESSIVE' : 'NORMAL',
            startRadius: num(effect.startRadius),
            startOffset: point(effect.startOffset, { x: 0.5, y: 0 }),
            endOffset: point(effect.endOffset, { x: 0.5, y: 1 }),
            visible,
          },
        ];
      }
      if (type === 'NOISE') {
        const c = colour(effect.color);
        const second = colour(effect.secondaryColor ?? { r: 1, g: 1, b: 1, a: 0.25 });
        const kind = str(effect.noiseType, 'MONOTONE');
        return [
          {
            type: 'NOISE',
            noiseType: kind === 'DUOTONE' || kind === 'MULTITONE' ? kind : 'MONOTONE',
            color: c.color,
            opacity: kind === 'MULTITONE' ? num(effect.opacity, c.a) : c.a,
            secondaryColor: second.color,
            secondaryOpacity: second.a,
            noiseSize: num(effect.noiseSize, 1),
            density: num(effect.density, 0.5),
            blendMode: 'NORMAL',
            visible,
          },
        ];
      }
      if (type === 'TEXTURE') return [{ type: 'TEXTURE', noiseSize: num(effect.noiseSize, 2), radius: num(effect.radius, 4), clipToShape: effect.clipToShape !== false, visible }];
      if (type === 'GLASS') {
        return [
          {
            type: 'GLASS',
            lightIntensity: num(effect.lightIntensity, 0.5),
            lightAngle: num(effect.lightAngle, -45),
            refraction: num(effect.refraction, 0.5),
            depth: Math.max(1, num(effect.depth, 20)),
            dispersion: num(effect.dispersion, 0.2),
            radius: num(effect.radius, 4),
            visible,
          },
        ];
      }
      miss(`Effects of the kind “${type}”`);
      return [];
  };

  /** A font's weight and slant from the name of its style ("Semi Bold Italic"). */
  const fontStyle = (value: KiwiValue | undefined): { fontFamily: string; fontWeight: number; italic: boolean } => {
    const font = obj(value);
    const style = str(font.style, 'Regular').toLowerCase();
    const weights: [string, number][] = [['solid', 900], ['thin', 100], ['hairline', 100], ['extralight', 200], ['extra light', 200], ['ultralight', 200], ['light', 300], ['medium', 500], ['semibold', 600], ['semi bold', 600], ['demibold', 600], ['extrabold', 800], ['extra bold', 800], ['ultrabold', 800], ['black', 900], ['heavy', 900], ['bold', 700]];
    return { fontFamily: str(font.family, 'Inter'), fontWeight: weights.find(([word]) => style.includes(word))?.[1] ?? 400, italic: style.includes('italic') || style.includes('oblique') };
  };

  /** The type settings of a text node, or of a text style, which Figma keeps as a text node. */
  const typeSettings = (change: KiwiObject) => {
    const fontSize = num(change.fontSize, 12);
    const spacing = obj(change.letterSpacing);
    const leading = obj(change.lineHeight);
    return {
      ...fontStyle(change.fontName),
      fontSize,
      letterSpacing: str(spacing.units) === 'PERCENT' ? (num(spacing.value) / 100) * fontSize : num(spacing.value),
      lineHeight: change.lineHeight === undefined || (str(leading.units) === 'PERCENT' && num(leading.value) === 100) ? null : str(leading.units) === 'PERCENT' ? (num(leading.value) / 100) * fontSize : str(leading.units) === 'RAW' ? num(leading.value) * fontSize : num(leading.value),
      textDecoration: (['UNDERLINE', 'STRIKETHROUGH'].includes(str(change.textDecoration)) ? str(change.textDecoration) : 'NONE') as TextDecoration,
      textCase: (['UPPER', 'LOWER', 'TITLE'].includes(str(change.textCase)) ? str(change.textCase) : 'ORIGINAL') as TextCase,
      paragraphSpacing: Math.max(0, num(change.paragraphSpacing)),
    };
  };

  const nodes: Record<NodeId, DesignNode> = {};
  const pages: NodeId[] = [];
  /** The nodes made into layers so far, by their key in the file. */
  const madeLayers = new Set<string>();
  const root = changes.find((change) => str(change.type) === 'DOCUMENT');
  const documentKey = root ? guidKey(root.guid) : '0:0';
  const canvases = (children.get(documentKey) ?? []).filter((change) => str(change.type) === 'CANVAS');
  const pageKeys = freshKeys(Math.max(1, canvases.length));
  let pageIndex = 0;
  /** What is brought over from Figma's hidden page, by the page's key. */
  const hiddenComponents = new Map<string, KiwiObject[]>();
  for (const canvasNode of canvases) {
    // Figma keeps a page of its own that is never shown, for shared styles, variables and the components of other files.
    // Its components (of libraries, and deleted ones instances still show) go on a library page, never shown, as
    // components added from a library do here, so the instances that use them show them.
    if (canvasNode.internalOnly === true) {
      const kept = keptComponents(changes, children, guidKey(canvasNode.guid));
      if (kept.roots.length === 0) continue;
      hiddenComponents.set(guidKey(canvasNode.guid), kept.roots);
      // Of a set of variants, only the variants shown are brought over.
      for (const [key, variants] of kept.variants) children.set(key, variants);
      const page = { ...createPage(FIG_LIBRARY.name, pageKeys[pageIndex++] as string), id: idOf(guidKey(canvasNode.guid)), library: { ...FIG_LIBRARY } };
      nodes[page.id] = page;
      continue;
    }
    const page = { ...createPage(str(canvasNode.name, 'Page'), pageKeys[pageIndex++] as string), id: idOf(guidKey(canvasNode.guid)) };
    // The pages of a FigJam board, which say so themselves in newer files.
    if (str(canvasNode.pageType, jam ? 'WHITEBOARD' : '') === 'WHITEBOARD') Object.assign(page, pageKindProps('WHITEBOARD'));
    if (canvasNode.backgroundColor) page.backgroundColor = colour(canvasNode.backgroundColor).color;
    // The device a page's prototype is shown on: the nearest of the phone, tablet and desktop in one word (as older
    // files here kept it), and the device itself, its turn and the background in the prototype settings.
    const device = obj(canvasNode.prototypeDevice);
    const deviceType = str(device.type, 'NONE');
    if (deviceType !== 'NONE') {
      const width = Math.min(num(obj(device.size).x), num(obj(device.size).y)) || 0;
      page.prototypeDevice = deviceType === 'PRESENTATION' || width >= 1000 ? 'DESKTOP' : width >= 600 ? 'TABLET' : 'PHONE';
    }
    const settings = figDeviceIn(canvasNode);
    if (settings) page.prototypeSettings = settings;
    nodes[page.id] = page;
    pages.push(page.id);
  }

  // Deleted styles, variables and collections are kept by Figma, marked, until the deletion cannot be undone.
  const softDeleted = new Set(changes.filter(isSoftDeleted).map((change) => guidKey(change.guid)));
  // Variables and their collections: Figma keeps them as nodes too.
  const collections: Record<string, VariableCollection> = {};
  const variables: Record<string, Variable> = {};
  for (const change of changes) {
    if (str(change.type) !== 'VARIABLE_SET' || isSoftDeleted(change)) continue;
    const id = idOf(guidKey(change.guid));
    const modes = list(change.variableSetModes).map((mode) => ({ id: idOf(`mode:${guidKey(obj(mode).id)}`), name: str(obj(mode).name, 'Mode') }));
    collections[id] = { id, name: str(change.name, 'Collection'), modes: modes.length > 0 ? modes : [{ id: createId(), name: 'Mode 1' }], remote: null };
  }
  for (const change of changes) {
    if (str(change.type) !== 'VARIABLE' || isSoftDeleted(change)) continue;
    const setKey = guidKey(obj(change.variableSetID).guid);
    const collection = collections[idOf(setKey)];
    // A variable of a deleted collection is deleted with it.
    if (!collection && softDeleted.has(setKey)) continue;
    const resolved = str(change.variableResolvedType);
    const type = ({ COLOR: 'COLOR', FLOAT: 'FLOAT', STRING: 'STRING', BOOLEAN: 'BOOLEAN', EASING: 'EASING', TIMING: 'TIMING' } as Record<string, Variable['type']>)[resolved];
    if (!collection || !type) {
      miss(collection ? `Variables of the kind “${resolved}”` : 'Variables from other files');
      continue;
    }
    const id = idOf(guidKey(change.guid));
    const valuesByMode: Record<string, VariableValue> = {};
    for (const entry of list(obj(change.variableDataValues).entries)) {
      const modeId = idOf(`mode:${guidKey(obj(entry).modeID)}`);
      const data = obj(obj(entry).variableData);
      const value = obj(data.value);
      const alias = aliasOf(data);
      if (alias) valuesByMode[modeId] = { alias };
      else if (type === 'COLOR') {
        // With its alpha, when it has one.
        const { color, a } = colour(value.colorValue);
        valuesByMode[modeId] = a < 1 ? { ...color, a } : color;
      }
      else if (type === 'FLOAT') valuesByMode[modeId] = num(value.floatValue);
      else if (type === 'STRING') valuesByMode[modeId] = str(value.textValue);
      else valuesByMode[modeId] = figVariableValue(data, type, idOf);
    }
    // Figma's own scopes are kept as they are: Evora matches them exactly.
    const scopes = [...new Set(list(change.variableScopes).map((scope) => str(scope)).filter((scope) => scope !== 'ALL_SCOPES' && (FIGMA_SCOPES as readonly string[]).includes(scope)))];
    variables[id] = { id, name: str(change.name, 'Variable'), description: str(change.description), collectionId: collection.id, type, scopes: list(change.variableScopes).some((scope) => str(scope) === 'ALL_SCOPES') ? [] : scopes, valuesByMode, remote: null };
  }

  /** Layout grids, as Figma keeps them on a frame or in a grid style. */
  const gridsOf = (values: KiwiValue | undefined, bound?: Record<string, string>): LayoutGrid[] => {
    const grids: LayoutGrid[] = [];
    for (const value of list(values)) {
      const grid = obj(value);
      if (bound) figInnerBindingsIn('layoutGrids', grids.length, grid, aliasOf, bound);
      const c = colour(grid.color);
      const align = str(grid.type, 'STRETCH');
      const pattern = str(grid.pattern) === 'GRID' ? 'GRID' : str(grid.axis) === 'Y' ? 'ROWS' : 'COLUMNS';
      grids.push({ pattern, size: num(grid.sectionSize, 10), count: Math.max(1, Math.round(num(grid.numSections, 1))), gutter: num(grid.gutterSize), offset: num(grid.offset), alignment: (['MIN', 'CENTER', 'MAX', 'STRETCH'].includes(align) ? align : 'STRETCH') as LayoutGrid['alignment'], sectionSize: num(grid.sectionSize, 10), color: c.color, opacity: c.a, visible: grid.visible !== false });
    }
    return grids;
  };

  // Shared styles: also nodes, each with a `styleType`.
  const styles: Record<string, Style> = {};
  for (const change of changes) {
    const styleType = str(change.styleType);
    if (!styleType || styleType === 'NONE' || isSoftDeleted(change)) continue;
    const id = idOf(guidKey(change.guid));
    const base = { id, name: str(change.name, 'Style'), description: str(change.styleDescription, str(change.description)), paints: [] as Paint[], text: { fontFamily: 'Inter', fontSize: 16, fontWeight: 400, italic: false, lineHeight: null as number | null, letterSpacing: 0, textDecoration: 'NONE' as TextDecoration, textCase: 'ORIGINAL' as TextCase }, effects: [] as Effect[], grids: [], remote: null };
    if (styleType === 'TEXT') styles[id] = { ...base, type: 'TEXT', text: typeSettings(change) };
    else if (styleType === 'FILL') styles[id] = { ...base, type: 'PAINT', paints: await paints(change.fillPaints) };
    else if (styleType === 'EFFECT') styles[id] = { ...base, type: 'EFFECT', effects: effects(change.effects) };
    else if (styleType === 'GRID') styles[id] = { ...base, type: 'GRID', grids: gridsOf(change.layoutGrids) };
    else miss(`Shared styles of the kind “${styleType}”`);
  }
  const motionStyles = figMotionStylesIn(motion, idOf, (id) => variables[id] !== undefined);
  for (const style of motionStyles.values()) styles[style.id] = style;
  const styleRef = (value: KiwiValue | undefined): string | undefined => {
    const reference = obj(value);
    // A style taken off is written as a reference to none.
    if (!reference.guid || isNoGuid(reference.guid)) return undefined;
    const id = idOf(guidKey(reference.guid));
    if (styles[id]) return id;
    // A deleted style: the layer keeps the look it gave, as in Figma.
    if (softDeleted.has(guidKey(reference.guid))) return undefined;
    miss('Links to shared styles of other files (layers keep the look the styles gave them)');
    return undefined;
  };

  const TYPES: Record<string, LayerType> = { FRAME: 'FRAME', SECTION: 'FRAME', SYMBOL: 'FRAME', INSTANCE: 'FRAME', GROUP: 'GROUP', RECTANGLE: 'RECTANGLE', ROUNDED_RECTANGLE: 'RECTANGLE', ELLIPSE: 'ELLIPSE', LINE: 'LINE', REGULAR_POLYGON: 'POLYGON', STAR: 'STAR', TEXT: 'TEXT', VECTOR: 'VECTOR', BOOLEAN_OPERATION: 'BOOLEAN_OPERATION', SLICE: 'SLICE' };
  const CONSTRAINTS: Record<string, Constraints['horizontal']> = { MIN: 'MIN', FIXED_MIN: 'MIN', CENTER: 'CENTER', MAX: 'MAX', FIXED_MAX: 'MAX', STRETCH: 'STRETCH', SCALE: 'SCALE' };
  const instances: { id: NodeId; key: string; change: KiwiObject }[] = [];
  const propOf = figPropAliases(changes);
  const resized: { chain: NodeId[]; width: number; height: number }[] = [];
  const flows = new Map<NodeId, Flow[]>();
  const flowOrder = new Map<string, string>();
  const pageOfLayer = new Map<NodeId, NodeId>();
  /** The slots instances hold content of their own in, by instance. */
  const filledSlots = new Map<NodeId, Record<string, true>>();

  /** A time in seconds, without the noise of the 32-bit number files keep it in. */
  const seconds = (value: KiwiValue | undefined, fallback = 0): number => Math.max(0, Math.round(num(value, fallback) * 1000) / 1000);

  /** What happens in a prototype: Figma's interactions as this application's. */
  const reactionsOf = (values: KiwiValue | undefined): Reaction[] => {
    const out: Reaction[] = [];
    for (const value of list(values)) {
      const interaction = obj(value);
      if (interaction.isDeleted === true) continue;
      const event = obj(interaction.event);
      const kind = str(event.interactionType, 'ON_CLICK');
      const trigger = ({ ON_CLICK: 'ON_CLICK', ON_HOVER: 'MOUSE_ENTER', MOUSE_ENTER: 'MOUSE_ENTER_ONCE', ON_PRESS: 'ON_PRESS', MOUSE_DOWN: 'MOUSE_DOWN', AFTER_TIMEOUT: 'AFTER_DELAY', DRAG: 'ON_DRAG', ON_KEY_DOWN: 'ON_KEY', MOUSE_LEAVE: 'MOUSE_LEAVE', MOUSE_OUT: 'MOUSE_LEAVE', MOUSE_UP: 'MOUSE_UP', ON_MEDIA_END: 'AFTER_VIDEO_ENDS', ON_MEDIA_HIT: 'VIDEO_HITS_TIME' } as Record<string, TriggerType>)[kind];
      const key = keyOf(list(obj(event.keyTrigger).keyCodes).map((code) => num(code)));
      if (!trigger) {
        miss(`Prototype triggers of the kind “${kind}”`);
        continue;
      }
      const actions = actionsOf(interaction.actions, 0);
      if (actions.length === 0) continue;
      // The one-way pointer triggers wait as long as Figma's delay says.
      const wait = POINTER_DELAY_TRIGGERS.includes(trigger) && kind !== 'MOUSE_OUT' ? Math.round(num(event.transitionTimeout, 0) * 1000) : 0;
      out.push({ id: createId(), trigger: { type: trigger, delay: Math.round(num(event.transitionTimeout, 0.8) * 1000), key, ...(wait > 0 ? { wait } : {}), ...(trigger === 'VIDEO_HITS_TIME' ? { videoTime: seconds(event.mediaHitTime) } : {}) }, actions });
    }
    return out;
  };

  /** A variable's value or an expression of Figma's, as this application's expressions write it. Null when it has none of the parts this one has. */
  const expressionOf = (value: KiwiValue | undefined, depth = 0): string | null => {
    const data = obj(value);
    const v = obj(data.value);
    if (depth > 12) return null;
    const alias = obj(v.alias).guid ? variables[idOf(guidKey(obj(v.alias).guid))] : undefined;
    if (obj(v.alias).guid) {
      if (!alias) return null;
      // Two variables may have one name: the one an expression means by it is the first, any other is named with its collection.
      const named = { variables, variableCollections: collections } as unknown as Document;
      return `{${variableNamed(named, alias.name)?.id === alias.id ? alias.name : `${collections[alias.collectionId]?.name ?? ''}/${alias.name}`}}`;
    }
    if (v.boolValue !== undefined) return v.boolValue === true ? 'true' : 'false';
    if (v.floatValue !== undefined) return String(Number(num(v.floatValue).toPrecision(7)));
    if (v.textValue !== undefined) {
      // In quotes the expressions here read as they are: double ones, or single ones round a text that has double ones.
      const text = str(v.textValue);
      return !text.includes('"') ? `"${text}"` : !text.includes("'") ? `'${text}'` : null;
    }
    if (v.colorValue) {
      const c = colour(v.colorValue).color;
      const part = (n: number): string => Math.round(n * 255).toString(16).padStart(2, '0');
      return `#${part(c.r)}${part(c.g)}${part(c.b)}`;
    }
    const expression = obj(v.expressionValue);
    if (!expression.expressionFunction) return null;
    const args = list(expression.expressionArguments).map((argument) => expressionOf(argument, depth + 1));
    if (args.some((argument) => argument === null)) return null;
    const [a, b] = args as string[];
    const binary: Record<string, string> = { ADDITION: '+', SUBTRACTION: '-', MULTIPLY: '*', DIVIDE: '/', EQUALS: '==', NOT_EQUAL: '!=', LESS_THAN: '<', LESS_THAN_OR_EQUAL: '<=', GREATER_THAN: '>', GREATER_THAN_OR_EQUAL: '>=', AND: 'and', OR: 'or' };
    const fn = str(expression.expressionFunction);
    if (binary[fn] && args.length === 2) return depth === 0 ? `${a} ${binary[fn]} ${b}` : `(${a} ${binary[fn]} ${b})`;
    if (fn === 'NOT' && args.length === 1) return `not (${a})`;
    if (fn === 'NEGATE' && args.length === 1) return `-(${a})`;
    if (fn === 'IS_TRUTHY' && args.length === 1) return a as string;
    if (fn === 'STRINGIFY' && args.length === 1) return depth === 0 ? `"" + ${a}` : `("" + ${a})`;
    return null;
  };

  /** The actions of an interaction, or of one side of a condition. */
  const actionsOf = (values: KiwiValue | undefined, depth: number): Action[] => {
    const actions: Action[] = [];
    for (const item of list(values)) {
        const action = obj(item);
        const connection = str(action.connectionType, 'NONE');
        const blank = { destinationId: null, transition: { type: 'INSTANT' as const, direction: 'LEFT' as const, duration: 0, delay: 0, easing: 'LINEAR' as const, bezier: [0.42, 0, 0.58, 1] as [number, number, number, number] }, variableId: null, expression: '', then: [], otherwise: [] };
        if (connection === 'URL') {
          actions.push({ ...blank, type: 'OPEN_LINK', expression: str(action.connectionURL), ...(action.openUrlInNewTab === false ? { newTab: false } : {}) });
          continue;
        }
        if (connection === 'UPDATE_MEDIA_RUNTIME') {
          const what = str(action.mediaAction, 'PLAY');
          const videoAction = (Object.keys(MEDIA_ACTIONS) as VideoActionType[]).find((name) => MEDIA_ACTIONS[name] === what);
          if (!videoAction) {
            miss(`Prototype video actions of the kind “${what}”`);
            continue;
          }
          const videoTime = videoAction === 'JUMP_TO' ? seconds(action.mediaSkipToTime) : videoAction === 'JUMP_FORWARD' || videoAction === 'JUMP_BACKWARD' ? seconds(action.mediaSkipByAmount, 5) : undefined;
          actions.push({ ...blank, type: 'VIDEO', destinationId: action.transitionNodeID && !isNoGuid(action.transitionNodeID) ? idOf(guidKey(action.transitionNodeID)) : null, videoAction, ...(videoTime !== undefined ? { videoTime } : {}) });
          continue;
        }
        if (connection === 'SET_VARIABLE') {
          const target = obj(obj(action.targetVariable).id).guid ?? action.targetVariableID;
          const variableId = target ? idOf(guidKey(target)) : null;
          const expression = expressionOf(action.targetVariableData);
          if (!variableId || !variables[variableId] || expression === null) {
            miss('Prototype “set variable” actions with values that cannot be written as an expression here');
            continue;
          }
          actions.push({ ...blank, type: 'SET_VARIABLE', variableId, expression });
          continue;
        }
        if (connection === 'SET_VARIABLE_MODE') {
          // A collection switched to a mode, by the IDs Figma gives them (best effort: older files name them otherwise).
          const set = obj(action.targetVariableSetID).guid ?? action.targetVariableSetID;
          const mode = obj(action.targetVariableModeID).guid ?? action.targetVariableModeID;
          const collectionId = set ? idOf(guidKey(set)) : null;
          const modeId = mode ? idOf(`mode:${guidKey(mode)}`) : null;
          if (!collectionId || !collections[collectionId]) {
            miss('Prototype “set variable mode” actions');
            continue;
          }
          actions.push({ ...blank, type: 'SET_VARIABLE_MODE', collectionId, ...(modeId && collections[collectionId]?.modes.some((entry) => entry.id === modeId) ? { modeId } : {}) });
          continue;
        }
        if (connection === 'CONDITIONAL') {
          // "If … else if … else": each block a condition and its actions, the last without a condition.
          const blocks = list(action.conditionalActions).map(obj);
          let chain: Action[] = [];
          for (let i = blocks.length - 1; i >= 0; i--) {
            const block = blocks[i] as KiwiObject;
            const then = depth < 4 ? actionsOf(block.actions, depth + 1) : [];
            const condition = block.condition ? expressionOf(block.condition) : null;
            if (block.condition && condition === null) {
              miss('Prototype conditions that cannot be written as an expression here');
              chain = [];
              break;
            }
            chain = condition === null ? then : [{ ...blank, type: 'CONDITIONAL', expression: condition, then, otherwise: chain }];
          }
          actions.push(...chain);
          continue;
        }
        const navigation = str(action.navigationType, 'NAVIGATE');
        const type: ActionType | undefined =
          connection === 'BACK' ? 'BACK' : connection === 'CLOSE' ? 'CLOSE_OVERLAY' : connection === 'INTERNAL_NODE' ? ({ NAVIGATE: 'NAVIGATE', OVERLAY: 'OPEN_OVERLAY', SWAP: 'SWAP_OVERLAY', SCROLL_TO: 'SCROLL_TO', SWAP_STATE: 'CHANGE_TO' } as Record<string, ActionType>)[navigation] : undefined;
        if (!type) {
          if (connection !== 'NONE') miss(`Prototype actions of the kind “${connection === 'INTERNAL_NODE' ? navigation : connection}”`);
          continue;
        }
        const relative = obj(action.overlayRelativePosition);
        const kind = str(action.transitionType, 'INSTANT_TRANSITION');
        const way = /(LEFT|RIGHT|TOP|BOTTOM)$/.exec(kind)?.[1] as 'LEFT' | 'RIGHT' | 'TOP' | 'BOTTOM' | undefined;
        // "From the left" moves things to the right; "out to the left" moves them to the left.
        const opposite = { LEFT: 'RIGHT', RIGHT: 'LEFT', TOP: 'BOTTOM', BOTTOM: 'TOP' } as const;
        const direction = way ? (kind.includes('_FROM_') ? opposite[way] : way) : 'LEFT';
        const directional = /^(SLIDE_FROM|SLIDE_OUT|PUSH|MOVE_FROM|MOVE_OUT)/.test(kind);
        const transitionType: Transition['type'] = kind.startsWith('SLIDE_FROM') ? 'SLIDE_IN' : kind.startsWith('SLIDE_OUT') ? 'SLIDE_OUT' : kind.startsWith('PUSH') ? 'PUSH' : kind.startsWith('MOVE_FROM') ? 'MOVE_IN' : kind.startsWith('MOVE_OUT') ? 'MOVE_OUT' : kind === 'SMART_ANIMATE' || kind === 'MAGIC_MOVE' || (!directional && action.transitionShouldSmartAnimate === true) ? 'SMART_ANIMATE' : kind === 'DISSOLVE' || kind === 'FADE' ? 'DISSOLVE' : 'INSTANT';
        const easingType = str(action.easingType, 'OUT_CUBIC');
        const curve = list(action.easingFunction).map((part) => num(part));
        const named: Record<string, Transition['easing']> = {
          LINEAR: 'LINEAR',
          IN_CUBIC: 'EASE_IN',
          EASE_IN: 'EASE_IN',
          INOUT_CUBIC: 'EASE_IN_OUT',
          IN_BACK_CUBIC: 'EASE_IN_BACK',
          OUT_BACK_CUBIC: 'EASE_OUT_BACK',
          INOUT_BACK_CUBIC: 'EASE_IN_OUT_BACK',
          GENTLE_SPRING: 'GENTLE',
          SPRING_PRESET_ONE: 'QUICK',
          SPRING_PRESET_TWO: 'BOUNCY',
          SPRING_PRESET_THREE: 'SLOW',
          CUSTOM_SPRING: 'CUSTOM_SPRING',
          // As the plugin API names them.
          EASE_IN_BACK: 'EASE_IN_BACK',
          EASE_OUT_BACK: 'EASE_OUT_BACK',
          EASE_IN_AND_OUT_BACK: 'EASE_IN_OUT_BACK',
          GENTLE: 'GENTLE',
          QUICK: 'QUICK',
          BOUNCY: 'BOUNCY',
          SLOW: 'SLOW',
        };
        const easing: Transition['easing'] = easingType === 'CUSTOM_CUBIC' && curve.length === 4 ? 'CUSTOM' : (named[easingType] ?? 'EASE_OUT');
        if (easing === 'EASE_OUT' && (easingType.includes('SPRING') || easingType.includes('BACK'))) miss('Spring and overshooting easings (shown as ease out)');
        // A custom spring: Figma keeps mass, stiffness and damping as the curve's first three numbers.
        const spring = easing === 'CUSTOM_SPRING' && curve.length >= 3 ? { spring: { mass: curve[0] as number, stiffness: curve[1] as number, damping: curve[2] as number } } : {};
        actions.push({
          type,
          destinationId: action.transitionNodeID ? idOf(guidKey(action.transitionNodeID)) : null,
          transition: {
            type: transitionType,
            direction,
            duration: Math.round(num(action.transitionDuration, 0.3) * 1000),
            delay: 0,
            easing,
            bezier: easing === 'CUSTOM' && curve.length === 4 ? (curve as [number, number, number, number]) : [0.42, 0, 0.58, 1],
            ...spring,
            ...(directional && action.transitionShouldSmartAnimate === true ? { matchLayers: true } : {}),
          },
          variableId: null,
          expression: '',
          then: [],
          otherwise: [],
          ...(navigation === 'OVERLAY' && (relative.x !== undefined || relative.y !== undefined) ? { overlayOffset: { x: num(relative.x, 0), y: num(relative.y, 0) } } : {}),
          ...(type === 'NAVIGATE' && (action.transitionPreserveScroll === true || action.transitionResetScrollPosition === false) ? { preserveScroll: true } : {}),
          ...(type === 'NAVIGATE' && action.transitionResetInteractiveComponents === true ? { resetComponents: true } : {}),
        });
    }
    return actions;
  };

  /** What a text has in parts styled apart from the rest, as this application's styled ranges. */
  const styleRangesOf = async (change: KiwiObject, characters: string): Promise<TextStyleRange[]> => {
    const data = obj(change.textData);
    const perCharacter = list(data.characterStyleIDs).map((value) => num(value));
    if (!perCharacter.some((value) => value !== 0)) return [];
    const table = new Map<number, KiwiObject>();
    const layerFeatures = figFeaturesIn(change);
    const layerVariations = figVariationsIn(change.fontVariations, fontStyle(change.fontName));
    for (const entry of list(data.styleOverrideTable)) table.set(num(obj(entry).styleID), obj(entry));
    const styleOf = async (styleId: number): Promise<TextRangeStyle> => {
      const entry = table.get(styleId);
      if (!entry) return {};
      const out: TextRangeStyle = {};
      if (entry.fontName) Object.assign(out, fontStyle(entry.fontName));
      if (entry.fontSize !== undefined) out.fontSize = num(entry.fontSize, 12);
      if (entry.textDecoration !== undefined) out.textDecoration = (['UNDERLINE', 'STRIKETHROUGH'].includes(str(entry.textDecoration)) ? str(entry.textDecoration) : 'NONE') as TextDecoration;
      const fill = (await paints(entry.fillPaints))[0];
      if (fill?.type === 'SOLID') out.color = fill.color;
      // Spacing and leading, links, OpenType features and variable axes of the part.
      Object.assign(out, figRangeDetailsIn(entry, num(entry.fontSize, num(change.fontSize, 12)), (guid) => idOf(guidKey(guid))));
      // The part's text style and variables (style IDs and variables are read before the layers).
      Object.assign(out, figRangeTokensIn(entry, { styleRef, aliasOf, typeOf: (variableId) => variables[variableId]?.type, miss }));
      // Figma's part replaces the layer's features and axes; here a part's are laid over the layer's, so only those that differ are kept.
      const own = (key: 'fontFeatures' | 'fontVariations', layerMap: Record<string, number> | undefined): void => {
        const map = out[key];
        if (!map) return;
        const kept = Object.fromEntries(Object.entries(map).filter(([tag, value]) => layerMap?.[tag] !== value));
        if (Object.keys(kept).length > 0) out[key] = kept;
        else delete out[key];
      };
      own('fontFeatures', layerFeatures);
      if (out.fontVariations) {
        const layerFont = fontStyle(change.fontName);
        const all = out.fontVariations;
        const axes = withoutStyleAxes(all, { fontWeight: out.fontWeight ?? layerFont.fontWeight, italic: out.italic ?? layerFont.italic }) ?? {};
        // An axis the layer sets apart from its style stays where the part has its own value for it.
        for (const tag in layerVariations ?? {}) if (all[tag] !== undefined) axes[tag] = all[tag] as number;
        if (Object.keys(axes).length > 0) out.fontVariations = axes;
        else delete out.fontVariations;
      }
      own('fontVariations', layerVariations);
      return out;
    };
    // Figma counts in code points; this application counts as strings do. The two differ only past the basic plane.
    const units: number[] = [];
    let at = 0;
    for (const char of characters) {
      units.push(at);
      at += char.length;
    }
    units.push(at);
    const out: TextStyleRange[] = [];
    let start = 0;
    while (start < perCharacter.length) {
      let end = start;
      while (end < perCharacter.length && perCharacter[end] === perCharacter[start]) end++;
      const styleId = perCharacter[start] as number;
      if (styleId !== 0) {
        const style = await styleOf(styleId);
        if (Object.keys(style).length > 0) out.push({ start: units[start] ?? at, end: units[Math.min(end, units.length - 1)] ?? at, ...style });
      }
      start = end;
    }
    return out;
  };

  /** The mode of each collection a node chooses. */
  const modesOf = (change: KiwiObject): Record<string, string> => {
    const modes: Record<string, string> = {};
    for (const entry of list(obj(change.variableModeBySetMap).entries)) {
      const set = obj(obj(entry).variableSetID).guid;
      if (set && obj(entry).variableModeID) modes[idOf(guidKey(set))] = idOf(`mode:${guidKey(obj(entry).variableModeID)}`);
    }
    return modes;
  };

  // `pre` is laid over a layer's own transform: what a flipped frame or group passes to what is in it, as it is kept unflipped itself.
  // In a frame that is turned over its top is Figma's bottom, so what keeps to the one keeps to the other here.
  const TURNED: Partial<Record<Constraints['vertical'], Constraints['vertical']>> = { MIN: 'MAX', MAX: 'MIN' };
  const connectors: JamConnector[] = [];
  const layer = async (change: KiwiObject, parentId: NodeId, order: string, parentChange: KiwiObject | null, pageId: NodeId, pre: Matrix | null = null): Promise<void> => {
    // A layer is made once: a file that lists a node twice, or a node inside itself (a cycle of parents), would otherwise be walked for ever.
    const guidOfLayer = guidKey(change.guid);
    if (madeLayers.has(guidOfLayer)) {
      miss('Layers listed more than once, or inside themselves (each was kept once)');
      return;
    }
    madeLayers.add(guidOfLayer);
    const kind = str(change.type);
    // A frame that fits round what is in it is how Figma keeps a group. Its fills and clipping, where the file has any, are not the group's.
    const isGroup = kind === 'GROUP' || (kind === 'FRAME' && change.resizeToFit === true && !change.stackMode);
    const inside0 = children.get(guidKey(change.guid)) ?? [];
    // Kinds this application has no layer of its own for (FigJam's tables, stamps and code
    // blocks, slices, and kinds Figma adds later) are kept as the nearest thing: what holds layers is a frame, what
    // has an outline is a vector of it, anything else is a box; the text they carry is kept as a text layer in them.
    let type: LayerType | undefined = isGroup ? 'GROUP' : TYPES[kind];
    let approximated = false;
    // A connector whose ends the file does not give is kept as it is drawn.
    const jamKind = isJamKind(kind) && (kind !== 'CONNECTOR' || change.connectorStart !== undefined || change.connectorEnd !== undefined) ? kind : null;
    if (!type) {
      approximated = true;
      const outline = geometryOf(change.fillGeometry).length > 0 || geometryOf(change.strokeGeometry).length > 0;
      type = jamKind ? (jamKind === 'CONNECTOR' ? 'VECTOR' : 'FRAME') : inside0.length > 0 || change.textData ? 'FRAME' : outline || change.vectorData ? 'VECTOR' : 'RECTANGLE';
      if (!jamKind) miss(`Layers of the kind “${kind}” (kept as ${type === 'FRAME' ? 'frames' : type === 'VECTOR' ? 'vectors of their outline' : 'boxes'})`);
    }
    const id = idOf(guidKey(change.guid));
    pageOfLayer.set(id, pageId);
    const width = Math.max(0.01, num(obj(change.size).x, 1));
    const height = Math.max(0.01, num(obj(change.size).y, 1));
    const own = change.transform ? matrixOf(change.transform) : ([1, 0, 0, 1, 0, 0] as Matrix);
    const m = pre ? multiply(pre, own) : own;
    // The layer's box turns about its centre here; Figma places its corner. The centre is the same in both.
    const centre = applyToPoint(m, { x: width / 2, y: height / 2 });
    // A flipped layer: turned, and mirrored top to bottom. What is drawn by points is mirrored exactly; text and pictures
    // have a flip of their own; what a frame or group holds is turned over inside it. A component or an instance cannot
    // be: what is in an instance is its component's, drawn the same in every instance. Those are shown unflipped, turned
    // as a mirror left to right would leave them (the flip designers make most), and listed.
    const reversed = m[0] * m[3] - m[1] * m[2] < 0;
    const mirrorable = kind !== 'INSTANCE' && kind !== 'SYMBOL';
    // A skewed shape (its sides no longer square to each other) is kept as a vector of what it looks like.
    const skewed = Math.abs(m[0] * m[2] + m[1] * m[3]) > 0.001;
    const redrawn = skewed && ['RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'VECTOR'].includes(type);
    if (skewed && !redrawn) miss('Skewed layers other than shapes (shown turned, and not skewed)');
    const flipped = reversed && mirrorable && !redrawn;
    if (reversed && !mirrorable) miss('Flipped components and instances (shown unflipped)');
    const rotation = (reversed && !mirrorable ? Math.atan2(-m[1], -m[0]) : Math.atan2(m[1], m[0])) * (180 / Math.PI);
    const down = CONSTRAINTS[str(change.verticalConstraint, 'MIN')] ?? 'MIN';
    const verticalConstraint = pre ? (TURNED[down] ?? down) : down;
    const bound: Record<string, string> = {};
    const props: LayerPatch & Record<string, unknown> = {
      name: str(change.name, type),
      visible: change.visible !== false,
      locked: change.locked === true,
      opacity: num(change.opacity, 1),
      blendMode: BLENDS[str(change.blendMode, 'NORMAL')] ?? 'NORMAL',
      x: centre.x - width / 2,
      y: centre.y - height / 2,
      width,
      height,
      rotation: redrawn || Math.abs(rotation) < 1e-6 ? 0 : rotation,
      fills: await paints(change.fillPaints, { key: 'fills', out: bound }),
      strokes: await paints(change.strokePaints, { key: 'strokes', out: bound }),
      strokeWeight: num(change.strokeWeight, 1),
      strokeAlign: (['INSIDE', 'OUTSIDE', 'CENTER'].includes(str(change.strokeAlign)) ? str(change.strokeAlign) : 'INSIDE') as LayerNode['strokeAlign'],
      strokeCap: str(change.strokeCap) === 'ROUND' ? 'ROUND' : str(change.strokeCap) === 'SQUARE' ? 'SQUARE' : 'NONE',
      strokeJoin: str(change.strokeJoin) === 'ROUND' ? 'ROUND' : str(change.strokeJoin) === 'BEVEL' ? 'BEVEL' : 'MITER',
      dashPattern: list(change.dashPattern).map((value) => num(value)),
      effects: effects(change.effects, bound),
      isMask: change.mask === true,
      constraints: { horizontal: CONSTRAINTS[str(change.horizontalConstraint, 'MIN')] ?? 'MIN', vertical: verticalConstraint },
      scrollBehavior: str(change.scrollBehavior) === 'FIXED_WHEN_CHILD_OF_SCROLLING_FRAME' ? 'FIXED' : str(change.scrollBehavior) === 'STICKY_SCROLLS' ? 'STICKY' : 'SCROLLS',
      reactions: reactionsOf(change.prototypeInteractions),
    };
    if (change.borderStrokeWeightsIndependent === true) {
      // Figma leaves out the sides without a stroke; its `strokeWeight` beside them is only what they had together before.
      props.strokeSides = { top: num(change.borderTopWeight), right: num(change.borderRightWeight), bottom: num(change.borderBottomWeight), left: num(change.borderLeftWeight) };
      if (type !== 'FRAME' && type !== 'RECTANGLE') miss('Strokes of a different weight on each side of layers other than frames and rectangles (drawn with one weight)');
    }
    if (num(change.cornerSmoothing) > 0) (props as Record<string, unknown>).cornerSmoothing = Math.min(1, num(change.cornerSmoothing));
    if (change.mask === true && str(change.maskType, 'ALPHA') !== 'ALPHA') miss(`Masks by ${str(change.maskType).toLowerCase()} (applied by their shape)`);
    if (str(change.blendMode) === 'LINEAR_BURN' || str(change.blendMode) === 'LINEAR_DODGE') {
      props.blendMode = str(change.blendMode) === 'LINEAR_BURN' ? 'MULTIPLY' : 'SCREEN';
      miss('Linear burn and linear dodge blending (drawn as multiply and screen)');
    }
    // Smallest and largest sizes, in Auto Layout.
    const minSize = obj(obj(change.minSize).value);
    const maxSize = obj(obj(change.maxSize).value);
    if (change.minSize) {
      if (minSize.x !== undefined) props.minWidth = num(minSize.x);
      if (minSize.y !== undefined) props.minHeight = num(minSize.y);
    }
    if (change.maxSize) {
      // A side written without a limit carries a huge one.
      if (maxSize.x !== undefined && num(maxSize.x) < 1e8) props.maxWidth = num(maxSize.x);
      if (maxSize.y !== undefined && num(maxSize.y) < 1e8) props.maxHeight = num(maxSize.y);
    }
    // Bindings of other properties to variables: sizes, radius, spacing, padding, opacity, type, text, visibility.
    Object.assign(bound, figBindingsIn(change, aliasOf, miss).bound);
    // The mode of each collection chosen on this layer.
    const modes = modesOf(change);
    if (Object.keys(modes).length > 0) props.variableModes = modes;
    // Layout grids, guides and export settings.
    const grids = gridsOf(change.layoutGrids, bound);
    if (grids.length > 0) props.layoutGrids = grids;
    const guideList = list(change.guides).map(obj).map((guide) => ({ axis: (str(guide.axis) === 'Y' ? 'Y' : 'X') as 'X' | 'Y', position: num(guide.offset) }));
    if (guideList.length > 0) props.guides = guideList;
    const exports: ExportSetting[] = [];
    for (const value of list(change.exportSettings)) {
      const setting = obj(value);
      const format = ({ PNG: 'PNG', JPEG: 'JPG', SVG: 'SVG', PDF: 'PDF' } as Record<string, ExportSetting['format']>)[str(setting.imageType, 'PNG')];
      if (!format) {
        miss(`Export settings of the kind “${str(setting.imageType)}”`);
        continue;
      }
      const constraint = obj(setting.constraint);
      const kindOf = str(constraint.type, 'CONTENT_SCALE');
      exports.push({ format, constraint: { type: kindOf === 'CONTENT_WIDTH' ? 'WIDTH' : kindOf === 'CONTENT_HEIGHT' ? 'HEIGHT' : 'SCALE', value: num(constraint.value, 1) }, suffix: str(setting.suffix), background: false, quality: num(setting.quality, 0.9) || 0.9, svgIds: setting.svgIDMode !== undefined && str(setting.svgIDMode) !== 'IF_NEEDED' ? true : setting.svgDataName === true, pdfContent: 'VECTOR', pdfText: setting.svgOutlineText === true ? 'PICTURE' : 'TEXT', ...(setting.contentsOnly === false ? { contentsOnly: false } : {}), ...(setting.useAbsoluteBounds === true ? { useAbsoluteBounds: true } : {}), ...(str(setting.colorProfile).startsWith('DISPLAY_P3') ? { colorProfile: 'DISPLAY_P3' as const } : {}) });
    }
    if (exports.length > 0) props.exportSettings = exports;
    // In a prototype: which way it scrolls, and how it opens as an overlay.
    const scroll = str(change.scrollDirection);
    if (scroll === 'HORIZONTAL' || scroll === 'VERTICAL' || scroll === 'BOTH') props.overflow = scroll;
    if (change.overlayPositionType) {
      const position = str(change.overlayPositionType);
      props.overlayPosition = (['TOP_LEFT', 'TOP_CENTER', 'TOP_RIGHT', 'BOTTOM_LEFT', 'BOTTOM_CENTER', 'BOTTOM_RIGHT', 'MANUAL'].includes(position) ? position : 'CENTER') as OverlayPosition;
    }
    if (change.overlayBackgroundInteraction !== undefined) props.overlayCloseOutside = str(change.overlayBackgroundInteraction) === 'CLOSE_ON_CLICK_OUTSIDE';
    const backdrop = obj(change.overlayBackgroundAppearance);
    if (str(backdrop.backgroundType) === 'SOLID_COLOR') {
      const c = colour(backdrop.backgroundColor);
      props.overlayBackground = { color: c.color, opacity: c.a };
    }
    if (list(obj(change.textData).lines).some((line) => obj(line).lineType === 'BLOCKQUOTE' || obj(line).lineType === 'CHECKLIST')) miss('Quotes and checklists in text (shown as plain text)');
    // Evora's own data, kept where Figma has no field for it.
    const evora = evoraData(change);
    if (change.proportionsConstrained === true || change.targetAspectRatio) props.constrainProportions = true;
    if (type === 'VECTOR' && Array.isArray(evora.strokeWidthProfile)) {
      const profile = cleanProfile(evora.strokeWidthProfile);
      if (profile) props.strokeWidthProfile = profile;
    } else if (list(change.variableWidthPoints).length > 0) miss('Variable-width strokes made in Figma (drawn with an even width)');
    if (!change.fillPaints && (type === 'FRAME' || type === 'GROUP')) props.fills = [];
    if ((type === 'POLYGON' || type === 'STAR' || type === 'VECTOR') && num(change.cornerRadius) > 0) props.cornerRadius = num(change.cornerRadius);
    if (type === 'FRAME' || type === 'RECTANGLE') {
      props.cornerRadius = num(change.cornerRadius);
      if (change.rectangleCornerRadiiIndependent === true) props.cornerRadii = [num(change.rectangleTopLeftCornerRadius), num(change.rectangleTopRightCornerRadius), num(change.rectangleBottomRightCornerRadius), num(change.rectangleBottomLeftCornerRadius)];
    }
    // A corner or a side with a link of its own has a value of its own.
    if ((type === 'FRAME' || type === 'RECTANGLE') && !props.cornerRadii && [0, 1, 2, 3].some((corner) => bound[`cornerRadii.${corner}`])) {
      const all = num(change.cornerRadius);
      props.cornerRadii = [num(change.rectangleTopLeftCornerRadius, all), num(change.rectangleTopRightCornerRadius, all), num(change.rectangleBottomRightCornerRadius, all), num(change.rectangleBottomLeftCornerRadius, all)];
    }
    if (!props.strokeSides && ['top', 'right', 'bottom', 'left'].some((side) => bound[`strokeSides.${side}`])) {
      const all = num(change.strokeWeight, 1);
      props.strokeSides = { top: num(change.borderTopWeight, all), right: num(change.borderRightWeight, all), bottom: num(change.borderBottomWeight, all), left: num(change.borderLeftWeight, all) };
    }
    // In a parent with Auto Layout: how this layer is sized and whether it is in the flow.
    const parentStack = str(obj(parentChange ?? undefined).stackMode, 'NONE');
    if (parentStack === 'GRID' && parentChange && figGridFrameIn(parentChange)) {
      Object.assign(props, figGridChildIn(change, parentChange));
      if (str(change.stackPositioning) === 'ABSOLUTE') props.layoutPositioning = 'ABSOLUTE';
    }
    if (parentStack === 'HORIZONTAL' || parentStack === 'VERTICAL') {
      const grow = num(change.stackChildPrimaryGrow) > 0;
      const stretch = str(change.stackChildAlignSelf) === 'STRETCH';
      const horizontal = parentStack === 'HORIZONTAL';
      if (grow) props[horizontal ? 'layoutSizingHorizontal' : 'layoutSizingVertical'] = 'FILL';
      if (stretch) props[horizontal ? 'layoutSizingVertical' : 'layoutSizingHorizontal'] = 'FILL';
      if (str(change.stackPositioning) === 'ABSOLUTE') props.layoutPositioning = 'ABSOLUTE';
    }
    if (type === 'FRAME') {
      props.clipsContent = kind === 'SECTION' || approximated ? change.frameMaskDisabled === false : change.frameMaskDisabled !== true;
      if (approximated && !change.fillPaints) props.fills = [];
      props.kind = kind === 'SYMBOL' ? 'COMPONENT' : kind === 'INSTANCE' ? 'INSTANCE' : change.isStateGroup === true ? 'COMPONENT_SET' : kind === 'SECTION' ? 'SECTION' : 'FRAME';
      if (kind === 'SYMBOL' || change.isStateGroup === true) props.description = str(change.symbolDescription, str(change.description));
      // A variant's values are in its name: "Type=Primary, State=Hover".
      if (kind === 'SYMBOL' && obj(parentChange ?? undefined).isStateGroup === true) {
        const values: Record<string, string> = {};
        for (const part of str(change.name).split(',')) {
          const [key, ...rest] = part.split('=');
          if (key && rest.length > 0) values[key.trim()] = rest.join('=').trim();
        }
        props.variantProps = values;
      }
      // Component properties: boolean, text and instance swap. Variant properties are the variants themselves.
      const defined: ComponentProp[] = [];
      for (const value of list(change.componentPropDefs)) {
        const definition = obj(value);
        // A variant's copy of a property of its set stands for the set's.
        if (definition.isDeleted === true || !definition.name || propOf(definition.id) !== `prop:${guidKey(definition.id)}`) continue;
        const propType = ({ BOOL: 'BOOLEAN', TEXT: 'TEXT', INSTANCE_SWAP: 'INSTANCE_SWAP', SLOT: 'SLOT' } as Record<string, ComponentProp['type']>)[str(definition.type)];
        if (propType) defined.push(figPropExtras({ id: idOf(`prop:${guidKey(definition.id)}`), name: str(definition.name), type: propType }, definition, miss));
        else if (str(definition.type) !== 'VARIANT') miss(`Component properties of the kind “${str(definition.type)}”`);
      }
      if (defined.length > 0) props.componentProps = defined;
      const stack = str(change.stackMode, 'NONE');
      const grid = stack === 'GRID' ? figGridFrameIn(change) : null;
      // A grid whose tracks the file does not give (a file older than Figma's tracks) is kept as placed.
      if (stack === 'GRID' && !grid) miss('Grid Auto Layout without its rows and columns (its children are kept where they are)');
      if (grid) {
        Object.assign(props, grid, {
          paddingLeft: num(change.stackHorizontalPadding),
          paddingTop: num(change.stackVerticalPadding),
          paddingRight: num(change.stackPaddingRight),
          paddingBottom: num(change.stackPaddingBottom),
        });
        if (change.bordersTakeSpace === true) props.strokesIncludedInLayout = true;
        if (str(change.stackPrimarySizing, 'RESIZE_TO_FIT') !== 'FIXED' && props.layoutSizingHorizontal === undefined) props.layoutSizingHorizontal = 'HUG';
        if (str(change.stackCounterSizing).startsWith('RESIZE_TO_FIT') && props.layoutSizingVertical === undefined) props.layoutSizingVertical = 'HUG';
      }
      if (stack === 'HORIZONTAL' || stack === 'VERTICAL') {
        props.layoutMode = stack;
        props.layoutWrap = str(change.stackWrap) === 'WRAP' ? 'WRAP' : 'NO_WRAP';
        props.itemSpacing = num(change.stackSpacing);
        props.counterAxisSpacing = num(change.stackCounterSpacing, num(change.stackSpacing));
        props.paddingLeft = num(change.stackHorizontalPadding);
        props.paddingTop = num(change.stackVerticalPadding);
        props.paddingRight = num(change.stackPaddingRight);
        props.paddingBottom = num(change.stackPaddingBottom);
        const justify = str(change.stackPrimaryAlignItems, 'MIN');
        // Figma's SPACE_EVENLY (its first value for it) and SPACE_BETWEEN are both its "space between": checked against
        // Figma's own REST API for the same file. Figma has no spacing evenly or around.
        props.primaryAxisAlignItems = justify === 'CENTER' ? 'CENTER' : justify === 'MAX' ? 'MAX' : justify.startsWith('SPACE') ? 'SPACE_BETWEEN' : 'MIN';
        const align = str(change.stackCounterAlignItems, 'MIN');
        props.counterAxisAlignItems = align === 'CENTER' ? 'CENTER' : align === 'MAX' ? 'MAX' : align === 'STRETCH' ? 'STRETCH' : align === 'BASELINE' ? 'BASELINE' : 'MIN';
        if (str(change.stackCounterAlignContent) === 'SPACE_BETWEEN') props.counterAxisAlignContent = 'SPACE_BETWEEN';
        // Spacing Figma does not have ("around"; lines spread evenly or around), kept by Evora with the nearest Figma has.
        if (evora.primaryAxisAlignItems === 'SPACE_AROUND' || evora.primaryAxisAlignItems === 'SPACE_EVENLY') props.primaryAxisAlignItems = evora.primaryAxisAlignItems;
        if (evora.counterAxisAlignContent === 'SPACE_AROUND' || evora.counterAxisAlignContent === 'SPACE_EVENLY') props.counterAxisAlignContent = evora.counterAxisAlignContent;
        if (change.stackReverseZIndex === true) props.itemReverseZIndex = true;
        if (change.bordersTakeSpace === true) props.strokesIncludedInLayout = true;
        // Hugging what is in it, along and across: Figma's "resize to fit".
        // Along, a frame hugs unless the file says FIXED (no value is a hug); across, only when the file says so. Checked
        // against Figma's REST API for the same file.
        const hugs = (value: KiwiValue | undefined): boolean => str(value).startsWith('RESIZE_TO_FIT');
        const along = str(change.stackPrimarySizing, 'RESIZE_TO_FIT') !== 'FIXED';
        const across = hugs(change.stackCounterSizing);
        const horizontal = stack === 'HORIZONTAL';
        if (along && props[horizontal ? 'layoutSizingHorizontal' : 'layoutSizingVertical'] === undefined) props[horizontal ? 'layoutSizingHorizontal' : 'layoutSizingVertical'] = 'HUG';
        if (across && props[horizontal ? 'layoutSizingVertical' : 'layoutSizingHorizontal'] === undefined) props[horizontal ? 'layoutSizingVertical' : 'layoutSizingHorizontal'] = 'HUG';
      }
      if (change.prototypeStartingPoint) {
        const start = obj(change.prototypeStartingPoint);
        const flow: Flow = { id: createId(), name: str(start.name, str(change.name, 'Flow')), startId: id, ...(str(start.description) ? { description: str(start.description) } : {}) };
        flowOrder.set(flow.id, str(start.position));
        flows.set(pageId, [...(flows.get(pageId) ?? []), flow]);
      }
      if (kind === 'INSTANCE') {
        instances.push({ id, key: guidKey(change.guid), change });
      }
    }
    // A layer of a component bound to one of its properties.
    const references: PropRefs = {};
    const refer = (field: string, id: string): void => {
      // Slots are bound by a field that names them; only a frame can be one.
      const key = field === 'TEXT_DATA' ? 'characters' : field === 'VISIBLE' ? 'visible' : field === 'OVERRIDDEN_SYMBOL_ID' ? 'componentId' : field.includes('SLOT') && type === 'FRAME' ? 'slot' : null;
      if (key) references[key] = idOf(id);
      else miss(`Component property bindings to “${field}”`);
    };
    for (const value of list(change.componentPropRefs)) {
      const reference = obj(value);
      if (reference.isDeleted !== true) refer(str(reference.componentPropNodeField), propOf(reference.defID));
    }
    // Newer files keep these beside the links to variables.
    for (const { field, defId } of figPropRefsIn(change)) refer(field, propOf(defId));
    if (Object.keys(references).length > 0) props.propRefs = references;
    if (type === 'ELLIPSE' && change.arcData) Object.assign(props, figArcIn(change, flipped));
    if (type === 'POLYGON' || type === 'STAR') props.pointCount = Math.max(3, Math.round(num(change.count, type === 'STAR' ? 5 : 3)));
    if (type === 'STAR') props.innerRadius = Math.min(1, Math.max(0, num(change.starInnerScale, 0.38)));
    if (type === 'LINE') props.height = 0;
    if (type === 'TEXT') {
      const characters = str(obj(change.textData).characters);
      // Lists: a text whose paragraphs are all items of one kind is a list as a whole; otherwise each item has its own.
      const lists = figListsIn(obj(change.textData).lines, characters);
      if (lists.listType) props.listType = lists.listType;
      const { direction, mixed } = figDirectionIn(obj(change.textData).lines, characters);
      if (direction !== 'AUTO') props.direction = direction;
      if (mixed) miss('Paragraphs of one text set to different directions (worked out from their letters)');
      const language = figLanguageIn(change);
      if (language) props.language = language;
      if (flipped) props.flipY = true;
      // A link on the whole text is a link on all of its characters here.
      const link = figHyperlinkIn(change.hyperlink, (guid) => idOf(guidKey(guid)));
      const ranges = [...(await styleRangesOf(change, characters)), ...lists.ranges, ...(link && characters.length > 0 ? [{ start: 0, end: characters.length, hyperlink: link }] : [])];
      Object.assign(props, typeSettings(change), figPercentsIn(change), {
        characters,
        textAlign: (['LEFT', 'CENTER', 'RIGHT', 'JUSTIFIED'].includes(str(change.textAlignHorizontal)) ? str(change.textAlignHorizontal) : 'LEFT') as never,
        verticalAlign: str(change.textAlignVertical) === 'CENTER' ? 'MIDDLE' : str(change.textAlignVertical) === 'BOTTOM' ? 'BOTTOM' : 'TOP',
        textAutoResize: str(change.textAutoResize) === 'WIDTH_AND_HEIGHT' ? 'WIDTH_AND_HEIGHT' : str(change.textAutoResize) === 'HEIGHT' ? 'HEIGHT' : 'NONE',
        styleRanges: normalizeRanges(ranges, characters.length),
      });
      const features = figFeaturesIn(change);
      if (features) props.fontFeatures = features;
      const variations = figVariationsIn(change.fontVariations, fontStyle(change.fontName));
      if (variations) props.fontVariations = variations;
      if (num(change.paragraphIndent) !== 0) props.paragraphIndent = num(change.paragraphIndent);
      if (num(change.listSpacing) > 0) props.listSpacing = num(change.listSpacing);
      if (str(change.textTruncation) === 'ENDING') props.textTruncation = 'ENDING';
      if (num(change.maxLines) >= 1) props.maxLines = Math.round(num(change.maxLines));
    }
    if (type === 'VECTOR') {
      const data = obj(change.vectorData);
      const blob = blobs[num(data.vectorNetworkBlob, -1)];
      const normal = obj(data.normalizedSize);
      let network: VectorNetwork | null = null;
      if (blob) {
        try {
          network = readVectorBlob(blob, width / Math.max(1e-6, num(normal.x, width)), height / Math.max(1e-6, num(normal.y, height)));
        } catch {
          network = null;
        }
      }
      // Without its points, a shape is drawn from the outline Figma keeps of it.
      if (!network || network.vertices.length === 0) {
        const outline = geometryOf(change.fillGeometry);
        const paths = outline.length > 0 ? outline : geometryOf(change.strokeGeometry);
        if (paths.length > 0) network = networkFromSubpaths(paths);
        if (outline.length === 0 && paths.length > 0) {
          // An outline of a stroke is filled with the stroke's paint.
          props.fills = props.strokes ?? [];
          props.strokes = [];
        }
      }
      // A connector's path is worked out from its ends.
      if (!network && jamKind === 'CONNECTOR') network = { vertices: [], segments: [] };
      if (!network) {
        miss('Vectors whose points are not in the file');
        return;
      }
      props.network = network;
    }
    {
      // Arrowheads, the ends and corners of strokes, and areas with colours of their own.
      const blob = blobs[num(obj(change.vectorData).vectorNetworkBlob, -1)];
      const drawn = type === 'VECTOR' ? (props.network ?? null) : type === 'LINE' && blob ? lineNetwork(blob) : null;
      Object.assign(props, await figVectorIn(change, { type, network: drawn, blob, evora: evoraData(change), paints }));
    }
    if (flipped && props.network) props.network = mirrorNetwork(props.network, width, height, 'vertical');
    if (flipped && type !== 'TEXT') {
      // Pictures and gradients are turned over. What a frame or a group holds is turned over by the transform passed to it, below.
      const turn = (paint: Paint): Paint => (paint.type === 'IMAGE' ? { ...paint, flipY: !paint.flipY } : isGradient(paint) ? { ...paint, from: { x: paint.from.x, y: 1 - paint.from.y }, to: { x: paint.to.x, y: 1 - paint.to.y } } : paint);
      props.fills = (props.fills ?? []).map(turn);
      props.strokes = (props.strokes ?? []).map(turn);
      if (props.regionFills) props.regionFills = props.regionFills.map((region) => ({ ...region, fills: region.fills.map(turn) }));
      // The stroke's top side is now at the bottom.
      const sides = props.strokeSides as { top: number; right: number; bottom: number; left: number } | undefined;
      if (sides) props.strokeSides = { ...sides, top: sides.bottom, bottom: sides.top };
      if (type === 'FRAME' && change.stackMode && str(change.stackMode) !== 'NONE') miss('Flipped Auto Layout frames (their items are laid out unflipped)');
      if (type === 'POLYGON' || type === 'STAR') miss('Flipped polygons and stars (shown unflipped)');
      // Turned top to bottom, the corners on top are those that were at the bottom.
      const radii = props.cornerRadii as [number, number, number, number] | undefined;
      if (radii) props.cornerRadii = [radii[3], radii[2], radii[1], radii[0]];
    }
    if (type === 'BOOLEAN_OPERATION') {
      const operation = str(change.booleanOperation, 'UNION');
      props.operation = operation === 'XOR' ? 'EXCLUDE' : operation === 'INTERSECT' ? 'INTERSECT' : operation === 'SUBTRACT' ? 'SUBTRACT' : 'UNION';
      // Figma counts lines and text in. The outline it keeps shows until the letters can be worked out here.
      const within = (key: string): string[] => (children.get(key) ?? []).flatMap((child) => [str(child.type), ...(str(child.type) === 'GROUP' || (str(child.type) === 'FRAME' && child.resizeToFit === true) ? within(guidKey(child.guid)) : [])]);
      const parts = within(guidKey(change.guid));
      if (parts.includes('LINE') || evoraData(change).includeStrokes === true) props.includeStrokes = true;
      if (parts.includes('TEXT')) {
        props.includeText = true;
        const outline = geometryOf(change.fillGeometry);
        if (outline.length > 0) props.network = flipped ? mirrorNetwork(networkFromSubpaths(outline), width, height, 'vertical') : networkFromSubpaths(outline);
      }
    }
    const refs: StyleRefs = {};
    const fillStyle = styleRef(change.styleIdForFill) ?? styleRef(change.inheritFillStyleID ? { guid: change.inheritFillStyleID } : undefined);
    if (fillStyle) refs.fills = fillStyle;
    const strokeStyle = styleRef(change.styleIdForStrokeFill) ?? styleRef(change.inheritFillStyleIDForStroke ? { guid: change.inheritFillStyleIDForStroke } : undefined);
    if (strokeStyle) refs.strokes = strokeStyle;
    const textStyle = type === 'TEXT' ? (styleRef(change.styleIdForText) ?? styleRef(change.inheritTextStyleID ? { guid: change.inheritTextStyleID } : undefined)) : undefined;
    if (textStyle) refs.text = textStyle;
    const effectStyle = styleRef(change.styleIdForEffect) ?? styleRef(change.inheritEffectStyleID ? { guid: change.inheritEffectStyleID } : undefined);
    if (effectStyle) refs.effects = effectStyle;
    if (Object.keys(refs).length > 0) props.styleRefs = refs;
    if (Object.keys(bound).length > 0) props.boundVariables = bound;
    const gridStyle = styleRef(change.styleIdForGrid);
    if (gridStyle) props.styleRefs = { ...(props.styleRefs ?? {}), grids: gridStyle };
    nodes[id] = createLayer(type, parentId, order, props as LayerPatch);
    nodes[id] = { ...nodes[id], id } as DesignNode;
    if (redrawn) nodes[id] = skewedShape(nodes[id] as LayerNode, m);
    if (jamKind) {
      const characters = str(obj(change.textData).characters);
      const written = { characters, ...typeSettings(change), styleRanges: normalizeRanges(await styleRangesOf(change, characters), characters.length) } as LayerPatch;
      if (change.fontSize === undefined) delete written.fontSize;
      const page = nodes[pageId];
      if (jamKind === 'CONNECTOR') connectors.push({ id, change, text: characters.trim() ? written : null });
      else if (isPage(page)) Object.assign(nodes, jamNote(change, nodes[id] as LayerNode, page, written, idOf, guidOfLayer, miss));
    }
    // The text a node of another kind carries (a code block, a table cell) is a text layer in it.
    else if (approximated && change.textData && str(obj(change.textData).characters) !== '') {
      const textId = idOf(`text:${guidKey(change.guid)}`);
      const padding = Math.min(16, width / 8, height / 8);
      nodes[textId] = { ...createLayer('TEXT', id, '~', { name: 'Text', x: padding, y: padding, width: Math.max(1, width - padding * 2), height: Math.max(1, height - padding * 2), textAutoResize: 'HEIGHT', characters: str(obj(change.textData).characters), ...typeSettings(change), fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1, visible: true }] } as LayerPatch), id: textId } as DesignNode;
    }
    // What is in an instance is its component's, and is made from it.
    if (kind === 'INSTANCE') return;
    const inside = children.get(guidKey(change.guid)) ?? [];
    const keys = freshKeys(Math.max(1, inside.length));
    // A flipped frame or group is kept unflipped; what it holds is turned over within it instead, so it looks the same.
    const turn: Matrix | null = flipped ? [1, 0, 0, -1, 0, height] : null;
    for (let i = 0; i < inside.length; i++) await layer(inside[i] as KiwiObject, id, keys[i] as string, change, pageId, turn);
  };

  for (const canvasNode of canvases) {
    const pageId = ids.get(guidKey(canvasNode.guid));
    if (!pageId || !nodes[pageId]) continue;
    const inside = hiddenComponents.get(guidKey(canvasNode.guid)) ?? children.get(guidKey(canvasNode.guid)) ?? [];
    const keys = freshKeys(Math.max(1, inside.length));
    for (let i = 0; i < inside.length; i++) await layer(inside[i] as KiwiObject, pageId, keys[i] as string, null, pageId);
  }

  jamConnectors(connectors, nodes, (guid) => ids.get(guidKey(guid)), (id) => pageOfLayer.get(id));

  // Instances: their component, what is changed in them, and their properties' values.
  const tree = new FigTree(changes, children);
  const assignmentsOf = (values: KiwiValue | undefined) => figAssignmentsIn(values, { propOf, idOf, miss });
  // What an instance holds in a slot of its own is a frame on Figma's hidden page. Its layers go in the instance's slot
  // here, whose frame is made now, as it is first laid out. They may hold instances, which join those gone through.
  const slotLayers = new Set<NodeId>();
  for (const instance of instances) {
    const component = ids.get(tree.symbolOf(instance.change));
    const { slots } = assignmentsOf(instance.change.componentPropAssignments);
    if (slots.length === 0 || !component || !nodes[component]) continue;
    const frames = slotFramesIn(nodes, tree.symbolOf(instance.change), children, idOf);
    for (const slot of slots) {
      const content = tree.node(slot.content);
      const frame = frames.get(slot.propId);
      const shown = content && frame ? placeSlotFrame(nodes, instance.id, component, frame, content) : null;
      const page = pageOfLayer.get(instance.id);
      if (!content || !shown || !page) {
        miss('Slots whose content is not in the file (shown as their component has them)');
        continue;
      }
      resized.push({ chain: [instance.id, (frame as LayerNode).id], width: shown.width, height: shown.height });
      filledSlots.set(instance.id, { ...filledSlots.get(instance.id), [slot.propId]: true });
      const inside = children.get(slot.content) ?? [];
      const keys = freshKeys(Math.max(1, inside.length));
      const known = new Set(Object.keys(nodes));
      for (let i = 0; i < inside.length; i++) await layer(inside[i] as KiwiObject, shown.id, keys[i] as string, content, page);
      for (const id in nodes) if (!known.has(id)) slotLayers.add(id);
    }
  }
  constrainGroups(nodes);
  const overridesIn = new FigOverrideReader({
    tree,
    nodes,
    hasVariable: (id) => variables[id] !== undefined,
    idOf,
    aliasOf,
    styleRef,
    paints: (values, key, out) => paints(values, { key, out }),
    effects,
    grids: gridsOf,
    text: async (change) => {
      const characters = str(obj(change.textData).characters);
      const lists = figListsIn(obj(change.textData).lines, characters);
      const link = figHyperlinkIn(change.hyperlink, (guid) => idOf(guidKey(guid)));
      const align = str(change.textAlignHorizontal);
      return {
        ...typeSettings(change),
        characters,
        listType: lists.listType ?? 'NONE',
        direction: figDirectionIn(obj(change.textData).lines, characters).direction,
        styleRanges: normalizeRanges([...(await styleRangesOf(change, characters)), ...lists.ranges, ...(link && characters.length > 0 ? [{ start: 0, end: characters.length, hyperlink: link }] : [])], characters.length),
        textAlign: ['CENTER', 'RIGHT', 'JUSTIFIED'].includes(align) ? align : 'LEFT',
        verticalAlign: str(change.textAlignVertical) === 'CENTER' ? 'MIDDLE' : str(change.textAlignVertical) === 'BOTTOM' ? 'BOTTOM' : 'TOP',
        textAutoResize: ['WIDTH_AND_HEIGHT', 'HEIGHT'].includes(str(change.textAutoResize)) ? str(change.textAutoResize) : 'NONE',
      };
    },
    blendMode: (change) => BLENDS[str(change.blendMode, 'NORMAL')] ?? 'NORMAL',
    modes: modesOf,
    reactions: reactionsOf,
    assignments: assignmentsOf,
    miss,
  });
  for (const change of changes) if (str(change.type) === 'SYMBOL') overridesIn.noteSymbol(idOf(guidKey(change.guid)), guidKey(change.guid));
  for (const instance of instances) {
    const node = nodes[instance.id];
    const component = ids.get(tree.symbolOf(instance.change));
    if (!isLayer(node)) continue;
    if (!component || !nodes[component]) {
      // Its component is not in this file: it stays as a frame, without what was in it.
      miss('Instances of components that are not in the file (they are left as empty frames)');
      nodes[instance.id] = { ...node, kind: 'FRAME' } as DesignNode;
      continue;
    }
    const { overrides, values, sizes } = await overridesIn.read(instance);
    resized.push(...sizes);
    nodes[instance.id] = { ...node, componentId: component, overrides, propValues: { ...values, ...filledSlots.get(instance.id) } } as DesignNode;
  }
  for (const [pageId, list] of flows) {
    const page = nodes[pageId];
    // In the order Figma lists them in, where it says so.
    list.sort((a, b) => (flowOrder.get(a.id) ?? '') < (flowOrder.get(b.id) ?? '') ? -1 : (flowOrder.get(a.id) ?? '') > (flowOrder.get(b.id) ?? '') ? 1 : 0);
    if (isPage(page)) nodes[pageId] = { ...page, flows: list };
  }
  if (pages.length === 0) miss('Pages (the file has none that can be shown)');

  // Measurements, slot limits and extended collections (figExtras.ts).
  const measurementPlaces = figExtrasIn(changes, { nodes, collections, variables, idOf, miss });
  const sound = repairDocument({ id: createId(), name, nodes, assets, styles, variables, variableCollections: collections, publication: null }).doc;
  let repaired = writtenByEvora(zipped) ? sound : figHugsKept(sound);
  if (env.prepareText) repaired = { ...repaired, assets: { ...repaired.assets, ...(await env.prepareText(repaired)) } };
  // Instances get their component's layers, groups their boxes and boolean groups their shapes, as after any change.
  const withIcons = changes.some((change) => isIconFamily(str(obj(change.fontName).family)));
  const turned = figTurnedFills(changes);
  const again = drawn && (withIcons || turned.size > 0) ? drawn() : [];
  const drawnTexts = withIcons ? [...figDrawnTexts(again)] : [];
  // A turned layer that fills the frame it is in is a box of a fixed size here: in each instance, the one Figma gave it.
  const turnedSizes = turned.size > 0 ? figTurnedSizes(again, turned, changes) : [];
  const icons = new FigIcons(blobs);
  for (const { change, path, derived } of drawnTexts) {
    const text = path.length === 0 ? repaired.nodes[idOf(guidKey(change.guid))] : undefined;
    if (text?.type === 'TEXT') icons.add(text, text.characters, derived);
  }
  const measurer = drawnTexts.length > 0 ? icons.measurer(env.measurer) : env.measurer;
  let doc = restoreLayout({ ...repaired, nodes: {} }, repaired, measurer);
  // An instance at a size other than its component's (an icon placed smaller, say) has what is in it placed and sized
  // by their constraints, as Figma does when an instance is resized. Its layers are made at the component's size,
  // so each instance is done once, outermost first; one whose layers an outer one already moved is left as it is.
  const before = doc;
  // The work is done on small documents of one instance's layers each and gathered here, and the whole document is
  // changed once at the end: changing it for every layer would index all of its layers again every time.
  const moved: Record<NodeId, DesignNode> = {};
  const nodeOf = (id: NodeId): DesignNode | undefined => moved[id] ?? before.nodes[id];
  const within = (rootId: NodeId, change: (part: Document) => Document): void => {
    const part: Record<NodeId, DesignNode> = {};
    const walk = (id: NodeId): void => {
      const node = nodeOf(id);
      if (!node) return;
      part[id] = node;
      for (const childId of getChildIds(before, id)) walk(childId);
    };
    walk(rootId);
    const result = change({ ...before, nodes: part });
    for (const id in result.nodes) if (result.nodes[id] !== part[id]) moved[id] = result.nodes[id] as DesignNode;
  };
  // An instance inside another that is given a size of its own has it from the start: what it holds is placed from
  // where its component has it, once, and not from where the size it had by its source would have moved it.
  const given = new Map<NodeId, { width: number; height: number }>();
  for (const { chain, width, height } of resized) {
    let id = chain[0] as NodeId;
    for (const step of chain.slice(1)) id = mirrorId(id, step);
    const node = nodeOf(id);
    if (!isLayer(node) || node.type !== 'FRAME' || node.kind !== 'INSTANCE') continue;
    given.set(id, { width, height });
    moved[id] = { ...node, width, height };
  }
  // An instance inside another that hugged what it held, and is swapped there for a component without Auto Layout, has
  // nothing to hug any more: Figma leaves it the size it had, where the new component would bring its own.
  const sizeKept = (id: NodeId): { width: number; height: number } | null => {
    const node = nodeOf(id);
    const source = isLayer(node) && node.sourceId ? nodeOf(node.sourceId) : undefined;
    if (!isLayer(node) || node.type !== 'FRAME' || node.kind !== 'INSTANCE' || !isLayer(source) || source.type !== 'FRAME' || source.kind !== 'INSTANCE') return null;
    const [shown, was] = [node, source].map((instance) => (instance.componentId ? nodeOf(instance.componentId) : undefined));
    if (!isLayer(shown) || shown.type !== 'FRAME' || shown.layoutMode !== 'NONE' || !isLayer(was) || was.type !== 'FRAME') return null;
    if (shown.id === was.id || was.layoutMode === 'NONE') return null;
    return node.layoutSizingHorizontal === 'HUG' && node.layoutSizingVertical === 'HUG' ? { width: source.width, height: source.height } : null;
  };
  for (const id in before.nodes) {
    const size = given.has(id) ? null : sizeKept(id);
    const node = size ? nodeOf(id) : undefined;
    if (!size || !isLayer(node) || (node.width === size.width && node.height === size.height)) continue;
    given.set(id, size);
    moved[id] = { ...node, ...size } as DesignNode;
  }
  const scaledByTool: { id: NodeId; factor: number }[] = [];
  const depth = new Map<NodeId, number>();
  const depthOf = (id: NodeId): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    const node = doc.nodes[id];
    const value = isLayer(node) ? depthOf(node.parentId) + 1 : 0;
    depth.set(id, value);
    return value;
  };
  const sizedInstances = Object.keys(doc.nodes).map((id) => nodeOf(id) as DesignNode).filter((node): node is LayerNode => {
    if (!isLayer(node) || node.type !== 'FRAME' || node.kind !== 'INSTANCE' || !node.componentId) return false;
    const component = doc.nodes[node.componentId];
    return isLayer(component) && (component.width !== node.width || component.height !== node.height);
  });
  sizedInstances.sort((a, b) => depthOf(a.id) - depthOf(b.id));
  // How much the scale tool scaled each instance, where the file says so (files of current versions of Figma do).
  const factors = new Map<NodeId, number>();
  for (const { id, change } of instances) {
    const factor = obj(change.symbolData).uniformScaleFactor;
    if (typeof factor === 'number' && factor > 0) factors.set(id, factor);
  }
  const toolFactor = (id: NodeId): number | undefined => {
    let node = nodeOf(id);
    for (let step = 0; step < 100 && isLayer(node) && node.sourceId !== null; step++) node = nodeOf(node.sourceId);
    return node ? factors.get(node.id) : undefined;
  };
  // An instance the file says was not scaled, in none that was, has the size its layout or its constraints gave it.
  const mayBeScaled = (id: NodeId): boolean => {
    for (let node = nodeOf(id); isLayer(node); node = nodeOf(node.parentId)) {
      if (node.type === 'FRAME' && node.kind === 'INSTANCE' && toolFactor(node.id) !== 1) return true;
    }
    return false;
  };
  for (const { id } of sizedInstances) {
    const instance = nodeOf(id);
    const component = isLayer(instance) && instance.type === 'FRAME' && instance.componentId ? nodeOf(instance.componentId) : undefined;
    if (!isLayer(instance) || !isLayer(component)) continue;
    within(id, (whole) => {
      // Everything in it goes back to where its component has it first: an outer instance that was resized moved it
      // from there by sizes this one did not yet have, and its constraints work from the component's size.
      const reset: Record<NodeId, LayerPatch> = {};
      const back = (parentId: NodeId): void => {
        for (const childId of getChildIds(whole, parentId)) {
          const child = whole.nodes[childId];
          const source = isLayer(child) && child.sourceId ? nodeOf(child.sourceId) : undefined;
          if (isLayer(child) && isLayer(source)) {
            // One swapped for another component has the size it was given with it.
            const made = doc.nodes[childId];
            const swapped = child.type === 'FRAME' && source.type === 'FRAME' && child.componentId !== source.componentId && isLayer(made);
            const size = swapped ? made : source;
            reset[childId] = { x: source.x, y: source.y, width: size.width, height: size.height, ...given.get(childId), ...(child.type === 'VECTOR' && source.type === 'VECTOR' ? { network: source.network } : {}) };
          }
          back(childId);
        }
      };
      back(id);
      const part = patchNodes(whole, reset);
      const placed = applyConstraints(part, id, component.width, component.height, instance.width, instance.height);
      if (!mayBeScaled(id)) return placed;
      // Scaled with Figma's scale tool, an instance has everything in it scaled with it, whatever their constraints:
      // that is taken to be so when it is exactly in proportion to its component and its constraints would leave what
      // it holds sticking out of it, which the designer would have seen in Figma.
      const sx = instance.width / Math.max(1e-6, component.width);
      const sy = instance.height / Math.max(1e-6, component.height);
      if (Math.abs(sx - sy) > 0.005 * Math.max(sx, sy)) return placed;
      const outside = (doc2: Document, frame: { width: number; height: number }): boolean =>
        getChildIds(doc2, id).some((childId) => {
          const child = doc2.nodes[childId];
          return isLayer(child) && child.visible && child.rotation === 0 && (child.x < -0.5 || child.y < -0.5 || child.x + child.width > frame.width + 0.5 || child.y + child.height > frame.height + 0.5);
        });
      if (Math.abs((toolFactor(id) ?? 1) - sx) > 0.005 * sx || sx === 1) {
        if (!outside(placed, instance) || outside(part, component)) return placed;
      }
      const patches: Record<NodeId, LayerPatch> = {};
      const scale = (parentId: NodeId): void => {
        for (const childId of getChildIds(part, parentId)) {
          const child = part.nodes[childId];
          if (!isLayer(child)) continue;
          const patch: LayerPatch = { x: child.x * sx, y: child.y * sx, width: child.width * sx, height: child.height * sx };
          if (child.type === 'VECTOR') patch.network = scaleNetwork(child.network, sx, sx);
          patches[childId] = patch;
          scale(childId);
        }
      };
      scale(id);
      scaledByTool.push({ id, factor: sx });
      return patchNodes(part, patches);
    });
  }
  // What the scale tool scales besides places and sizes (stroke weights, corners, shadows and blurs, type) is given to
  // the layers of those instances as changes made in them, kept by the instance that holds them as any change is.
  for (const { id, factor } of scaledByTool) {
    const instance = nodeOf(id);
    if (!isLayer(instance) || instance.type !== 'FRAME' || !instance.componentId) continue;
    // The instance whose overrides hold the changes (the outermost one of its own), and the path from it to this one.
    const nearestInstance = (nodeId: NodeId): LayerNode | undefined => {
      let parent = nodeOf(nodeId);
      while (isLayer(parent)) {
        parent = nodeOf(parent.parentId);
        if (isLayer(parent) && parent.type === 'FRAME' && parent.kind === 'INSTANCE') return parent;
      }
      return undefined;
    };
    const prefix: NodeId[] = [];
    let owner: LayerNode | undefined = instance;
    while (owner && owner.sourceId !== null) {
      prefix.unshift(owner.sourceId);
      owner = nearestInstance(owner.id);
    }
    if (!owner) continue;
    let overrides = (owner.type === 'FRAME' ? owner.overrides : {}) as Record<NodeId, Record<string, unknown>>;
    const put = (keys: readonly NodeId[], props: Record<string, unknown>): void => {
      const write = (level: Record<NodeId, Record<string, unknown>>, at: number): Record<NodeId, Record<string, unknown>> => {
        const key = keys[at] as NodeId;
        const entry = { ...(level[key] ?? {}) };
        if (at === keys.length - 1) Object.assign(entry, props);
        else entry.overrides = write((entry.overrides as Record<NodeId, Record<string, unknown>> | undefined) ?? {}, at + 1);
        return { ...level, [key]: entry };
      };
      overrides = write(overrides, 0);
    };
    const scaled = (node: LayerNode): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      const by = (value: number): number => Math.round(value * factor * 10000) / 10000;
      if (node.strokeWeight > 0) out.strokeWeight = by(node.strokeWeight);
      if (node.strokeSides) out.strokeSides = { top: by(node.strokeSides.top), right: by(node.strokeSides.right), bottom: by(node.strokeSides.bottom), left: by(node.strokeSides.left) };
      if (node.dashPattern.length > 0) out.dashPattern = node.dashPattern.map(by);
      if (node.effects.length > 0) {
        out.effects = node.effects.map((effect) => {
          if (isShadow(effect)) return { ...effect, offsetX: by(effect.offsetX), offsetY: by(effect.offsetY), blur: by(effect.blur), spread: by(effect.spread) };
          if (isBlur(effect)) return { ...effect, radius: by(effect.radius), startRadius: by(effect.startRadius) };
          if (effect.type === 'NOISE') return { ...effect, noiseSize: by(effect.noiseSize) };
          if (effect.type === 'TEXTURE') return { ...effect, noiseSize: by(effect.noiseSize), radius: by(effect.radius) };
          return { ...effect, radius: by(effect.radius), depth: Math.max(1, by(effect.depth)) };
        });
      }
      if ((node.type === 'FRAME' || node.type === 'RECTANGLE') && node.cornerRadius > 0) out.cornerRadius = by(node.cornerRadius);
      if ((node.type === 'FRAME' || node.type === 'RECTANGLE') && node.cornerRadii) out.cornerRadii = node.cornerRadii.map(by);
      if (node.type === 'TEXT') {
        out.fontSize = by(node.fontSize);
        if (node.lineHeight !== null) out.lineHeight = by(node.lineHeight);
        if (node.letterSpacing !== 0) out.letterSpacing = by(node.letterSpacing);
        if (node.styleRanges.length > 0)
          out.styleRanges = node.styleRanges.map((range) => ({ ...range, ...(range.fontSize !== undefined ? { fontSize: by(range.fontSize) } : {}), ...(range.letterSpacing !== undefined ? { letterSpacing: by(range.letterSpacing) } : {}) }));
      }
      if (node.type === 'FRAME' && node.layoutMode !== 'NONE' && (node.itemSpacing !== 0 || node.paddingLeft + node.paddingRight + node.paddingTop + node.paddingBottom !== 0)) miss('Auto Layout inside instances scaled with the scale tool (its spacing and padding keep their sizes)');
      return out;
    };
    const root = scaled(instance);
    delete root.strokeSides;
    if (Object.keys(root).length > 0) put([...prefix, instance.componentId], root);
    const walk = (parentId: NodeId, keys: readonly NodeId[]): void => {
      for (const childId of getChildIds(before, parentId)) {
        const child = nodeOf(childId);
        if (!isLayer(child) || child.sourceId === null) continue;
        const path = [...keys, child.sourceId];
        const props = scaled(child);
        if (Object.keys(props).length > 0) put(path, props);
        // What is in an instance inside is that instance's, one level further down the path.
        walk(childId, child.type === 'FRAME' && child.kind === 'INSTANCE' ? path : keys);
      }
    };
    walk(id, prefix);
    moved[owner.id] = { ...(nodeOf(owner.id) as LayerNode), overrides } as DesignNode;
  }
  // The icons that only show inside instances: what each says is known now, and so how wide it is.
  const byOverrideKey = new Map<string, string>();
  if (drawnTexts.length > 0) for (const change of changes) if (change.overrideKey && !isNoGuid(change.overrideKey)) byOverrideKey.set(guidKey(change.overrideKey), guidKey(change.guid));
  for (const { change, path, derived } of drawnTexts) {
    if (path.length === 0) continue;
    let id = idOf(guidKey(change.guid));
    for (const step of path) id = mirrorId(id, idOf(byOverrideKey.get(guidKey(step)) ?? guidKey(step)));
    const text = nodeOf(id);
    if (text?.type !== 'TEXT' || !isIconFamily(text.fontFamily) || icons.has(text, text.characters)) continue;
    icons.add(text, text.characters, derived);
  }
  if (drawnTexts.length > 0) {
    for (const id in before.nodes) {
      const text = nodeOf(id);
      if (text?.type !== 'TEXT' || text.textAutoResize !== 'WIDTH_AND_HEIGHT' || !icons.has(text, text.characters)) continue;
      const width = Math.max(1, Math.ceil(measurer.width(text.characters, text)));
      if (width !== text.width) moved[id] = { ...text, width };
    }
  }
  // Sizes given to layers in instances: now that the instances have their layers, those layers are given them.
  for (const { chain, width, height } of resized) {
    let id = chain[0] as NodeId;
    for (const step of chain.slice(1)) id = mirrorId(id, step);
    const node = nodeOf(id);
    if (!isLayer(node)) {
      miss('Sizes given to layers in instances that could not be found (shown as their component has them)');
      continue;
    }
    if (node.width !== width || node.height !== height) within(id, (part) => setLayerBox(part, id, { width, height }));
  }
  for (const { path, width, height } of turnedSizes) {
    let id = idOf(path[0] as string);
    for (const step of path.slice(1)) id = mirrorId(id, idOf(step));
    const node = nodeOf(id);
    if (isLayer(node) && (node.width !== width || node.height !== height)) within(id, (part) => setLayerBox(part, id, { width, height }));
  }
  // Texts that grew in an instance are where Evora kept that they are.
  for (const instance of instances) {
    for (const place of figTextPlacesIn(instance.change)) {
      let id = instance.id;
      for (const step of place.path) id = mirrorId(id, idOf(step));
      const node = nodeOf(id);
      // (One in an instance of another size was put back to its component's size above, and has yet to grow again.)
      const made = before.nodes[id];
      if (isLayer(node) && node.type === 'TEXT' && (holdsFor(place, node) || (isLayer(made) && holdsFor(place, made)))) moved[id] = { ...node, x: place.x, y: place.y, width: place.width, height: place.height };
    }
  }
  // What a slot holds is the instance's own, placed as the file says whatever the size of the instance.
  for (const id of slotLayers) {
    const own = nodes[id];
    const node = nodeOf(id);
    if (isLayer(own) && isLayer(node) && (node.x !== own.x || node.y !== own.y || node.width !== own.width || node.height !== own.height)) {
      moved[id] = { ...node, x: own.x, y: own.y, width: own.width, height: own.height, ...(own.type === 'VECTOR' ? { network: own.network } : {}) } as DesignNode;
    }
  }
  // Laid out again, as after any change.
  if (Object.keys(moved).length > 0) doc = restoreLayout(before, setNodes(before, moved), measurer);
  // Timelines, now that every layer is where it rests; instances then get their components' again.
  const moving = figMotionIn(doc, motion, { idOf, styles: motionStyles, miss });
  if (moving !== doc) doc = restoreLayout(doc, moving, measurer);
  doc = figMeasurementsPlaced(doc, measurementPlaces);
  return { doc, images, iconFonts: icons.fonts(), notConverted: [...missed.entries()].map(([what, count]) => `${what}: ${count}`), version };
}

// ------------------------------------------------------------------ writing

/** A plain light grey PNG of 400 by 300, for a file that has no picture of itself. */
const PLAIN_PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAZAAAAEsAQMAAADXeXeBAAAAA1BMVEX19fWwaZ+KAAAAJklEQVR42u3BMQEAAADCoPVPbQlPoAAAAAAAAAAAAAAAAAAAgKcBO8QAAfyeO9sAAAAASUVORK5CYII=';

/**
 * Writes a document as a `.fig` file: a ZIP archive with `canvas.fig`, the
 * images it uses under `images/`, `meta.json`, and `thumbnail.png`: a picture
 * of the document, without which Figma refuses the file. `images` gives the
 * bytes of the document's images by their hash here. Layers made from a component
 * inside an instance are not written: an instance is written as its
 * component and what it changes, as Figma keeps it.
 */
export async function writeFig(doc: Document, images: Readonly<Record<string, { bytes: Uint8Array }>>, env: Pick<FigEnvironment, 'deflateRaw'> & { gathered?: () => void }, picture?: Uint8Array, iconFonts: readonly FigIconFont[] = []): Promise<{ bytes: Uint8Array; notWritten: string[] }> {
  const missed = new Map<string, number>();
  const miss = (what: string): void => {
    missed.set(what, (missed.get(what) ?? 0) + 1);
  };
  const schema = parseSchemaText(figMotionSchema(figVectorsSchema(figExtrasSchema(FIG_SCHEMA))));
  const codec = compileSchema(schema);
  let local = 1;
  const guids = new Map<NodeId, KiwiObject>();
  const guid = (id: NodeId, session = 1): KiwiObject => {
    let value = guids.get(id);
    if (!value) {
      value = { sessionID: session, localID: local++ };
      guids.set(id, value);
    }
    return value;
  };
  const files: { name: string; bytes: Uint8Array }[] = [];
  const written = new Map<string, Uint8Array>();
  const blobs: KiwiObject[] = [];
  const changes: KiwiObject[] = [];
  const documentGuid = { sessionID: 0, localID: 0 };
  changes.push({ guid: documentGuid, phase: 'CREATED', type: 'DOCUMENT', name: 'Document', documentColorProfile: 'SRGB', visible: true, opacity: 1, transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 } });
  const color = (c: RGB, a = 1): KiwiObject => ({ r: c.r, g: c.g, b: c.b, a });

  const stopsOut = (paint: GradientPaint): KiwiObject[] => paint.stops.map((stop) => ({ color: color(stop.color, stop.opacity), position: stop.position }));
  const paintOut = (paint: Paint): KiwiObject | null => {
    const base = { opacity: paint.opacity, visible: paint.visible, blendMode: paint.blendMode ?? 'NORMAL' };
    if (paint.type === 'SOLID') return { type: 'SOLID', color: color(paint.color), ...base };
    if (paint.type === 'IMAGE') {
      const image = images[paint.imageHash];
      if (!image) {
        miss('Image fills whose pictures are not on this device');
        return null;
      }
      let key = written.get(paint.imageHash);
      if (!key) {
        key = sha1(image.bytes);
        written.set(paint.imageHash, key);
        files.push({ name: `images/${toHex(key)}`, bytes: image.bytes });
      }
      if (paint.flipX || paint.flipY) miss('Mirrored image fills (written unmirrored)');
      // Saturation is written as Figma's “vibrance” (see imagePaint.ts).
      const filter = figPaintFilter(paint);
      const crop: KiwiObject = paint.scaleMode === 'CROP' ? { transform: { m00: paint.crop.width, m01: 0, m02: paint.crop.x, m10: 0, m11: paint.crop.height, m12: paint.crop.y } } : {};
      return {
        type: 'IMAGE',
        image: { hash: key, name: doc.assets[paint.imageHash]?.name ?? 'Image' },
        imageScaleMode: paint.scaleMode === 'FIT' ? 'FIT' : paint.scaleMode === 'TILE' ? 'TILE' : paint.scaleMode === 'CROP' ? 'STRETCH' : 'FILL',
        scale: paint.tileScale,
        ...crop,
        ...(filter && Object.keys(filter).length > 0 ? { paintFilter: filter } : {}),
        ...(paint.rotation ? { rotation: paint.rotation } : {}),
        ...base,
      };
    }
    if (paint.type === 'PATTERN' || paint.type === 'SHADER') {
      miss(paint.type === 'PATTERN' ? 'Pattern fills' : 'Shader fills');
      return null;
    }
    const m = gradientTransform(paint);
    return { type: paint.type, stops: stopsOut(paint), transform: { m00: m[0], m01: m[2], m02: m[4], m10: m[1], m11: m[3], m12: m[5] }, ...base };
  };
  const paintsOut = (paints: readonly Paint[], owner?: { node: LayerNode; key: 'fills' | 'strokes' }): KiwiObject[] =>
    paints
      .map((paint, index) => {
        const out = paintOut(paint);
        // A solid paint whose colour is bound to a variable names it in its colorVar.
        const bound = out && owner && paint.type === 'SOLID' ? figPaintVariable(owner.node, owner.key, index, tokens) : undefined;
        const stops = out && owner && isGradient(paint) ? figStopVariables(owner.node, owner.key, index, stopsOut(paint), tokens) : undefined;
        return out && bound ? { ...out, colorVar: bound } : out && stops ? { ...out, stopsVar: stops } : out;
      })
      .filter((paint): paint is KiwiObject => paint !== null);
  const effectOut = (effect: Effect): KiwiObject | null => {
    if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') {
      return { type: effect.type, color: color(effect.color, effect.opacity), offset: { x: effect.offsetX, y: effect.offsetY }, radius: effect.blur, spread: effect.spread, visible: effect.visible, blendMode: 'NORMAL' };
    }
    if (isBlur(effect)) {
      // The format this writes has no progressive blur: it becomes an even blur at its stronger end.
      if (effect.blurType === 'PROGRESSIVE') miss('Progressive blur (written as an even blur)');
      return { type: effect.type === 'LAYER_BLUR' ? 'FOREGROUND_BLUR' : 'BACKGROUND_BLUR', radius: effect.blurType === 'PROGRESSIVE' ? Math.max(effect.radius, effect.startRadius) : effect.radius, visible: effect.visible };
    }
    miss(effect.type === 'NOISE' ? 'Noise effects' : effect.type === 'TEXTURE' ? 'Texture effects' : 'Glass effects');
    return null;
  };

  const tokens = { doc, guid: (key: string) => guid(key), miss };
  const effectsOut = (list: readonly Effect[], owner?: LayerNode): KiwiObject[] =>
    list
      .map((effect, index) => {
        const out = effectOut(effect);
        return out && owner ? { ...out, ...figInnerVariables(owner, 'effects', index, tokens) } : out;
      })
      .filter((effect): effect is KiwiObject => effect !== null);
  const gridsOut = (owner: LayerNode, grids: readonly LayoutGrid[]): KiwiObject[] => figGridsOut(grids).map((grid, index) => ({ ...grid, ...figInnerVariables(owner, 'layoutGrids', index, tokens) }));
  const textOut = (node: TextNode): KiwiObject => figTextDetailsOut(node, { guidOf: (target) => (isLayer(doc.nodes[target]) ? guid(target) : null), miss, rangeTokens: (range, entry) => figRangeTokensOut(range, entry, tokens) }) as KiwiObject;
  const prototype = figPrototypeWriter(tokens);
  const props = { doc, guid: tokens.guid, miss, position: positionKey };
  const bound = boundLayers(doc);
  const hiddenCanvas = '\u0000internal-canvas';
  /** The frames that hold what instances have in slots of their own, written on Figma's hidden page. */
  const slotContents: NodeId[] = [];
  /** The component a layer is in, down to the nearest: the one whose properties it may be bound to. */
  const componentOf = (node: LayerNode): NodeId | null => {
    for (let parent = doc.nodes[node.parentId], step = 0; isLayer(parent) && step < 1000; parent = doc.nodes[parent.parentId], step++) if (parent.type === 'FRAME' && parent.kind === 'COMPONENT') return parent.id;
    return null;
  };

  const overridesOut = {
    doc,
    guid: tokens.guid,
    miss,
    paints: (node: LayerNode, key: 'fills' | 'strokes') => paintsOut(node[key], { node, key }),
    effects: (node: LayerNode, list: readonly Effect[]) => effectsOut(list, node),
    grids: gridsOut,
    text: textOut,
    tokens: (node: LayerNode) => figLayerTokensOut(node, { ...tokens, miss: () => undefined }) as KiwiObject,
    reactions: (reactions: readonly Reaction[], owner: string) => figReactionsOut(reactions, owner, tokens),
    assignments: (values: Readonly<Record<string, unknown>>, componentId: NodeId | null) =>
      figAssignmentsOut(values, componentId, props, () => {
        miss('Slots filled in instances inside other instances');
        return null;
      }),
  };

  const constraintsOf = constraintsOut(doc);
  const icons = new FigIconsOut(doc, iconFonts, tokens.guid, blobs);
  const layerOut = (id: NodeId, parent: KiwiObject, position: string, slot = false): void => {
    const node = doc.nodes[id];
    if (!isLayer(node)) return;
    const plugin: KiwiObject[] = [];
    // The layers an instance shows are its component's, and are not stored with it.
    if (node.sourceId !== null && !slot) return;
    const constraints = constraintsOf(node);
    const r = (node.rotation * Math.PI) / 180;
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    const change: KiwiObject = {
      guid: guid(id),
      phase: 'CREATED',
      parentIndex: { guid: parent, position },
      name: node.name,
      visible: node.visible,
      locked: node.locked,
      opacity: node.opacity,
      blendMode: node.blendMode === 'NORMAL' && (node.type === 'GROUP' || node.type === 'FRAME') ? 'PASS_THROUGH' : node.blendMode,
      size: { x: node.width, y: node.type === 'LINE' ? 0 : node.height },
      // Figma places the corner; the box turns about the centre here, which stays where it is.
      transform: { m00: cos, m01: -sin, m02: cx - cos * (node.width / 2) + sin * (node.height / 2), m10: sin, m11: cos, m12: cy - sin * (node.width / 2) - cos * (node.height / 2) },
      fillPaints: paintsOut(node.fills, { node, key: 'fills' }),
      strokePaints: paintsOut(node.strokes, { node, key: 'strokes' }),
      horizontalConstraint: constraints.horizontal,
      verticalConstraint: constraints.vertical,
      strokeWeight: node.strokeWeight,
      strokeAlign: node.strokeAlign,
      strokeCap: node.strokeCap,
      strokeJoin: node.strokeJoin,
      dashPattern: node.dashPattern,
      effects: effectsOut(node.effects, node),
      mask: node.isMask,
      ...figLayoutChildOut(doc, node),
      ...prototype.fields(node),
    };
    // Its links to styles and variables, and the properties of its component it is bound to.
    const links = figLayerTokensOut(node, tokens);
    const { refs, entries } = slot ? { refs: [], entries: [] } : figPropRefsOut(node, componentOf(node), props);
    Object.assign(change, links, refs.length > 0 ? { componentPropRefs: refs } : {}, figConsumption(((links.variableConsumptionMap as KiwiObject | undefined)?.entries as KiwiObject[] | undefined) ?? [], entries));
    if (node.cornerSmoothing) change.cornerSmoothing = node.cornerSmoothing;
    // In a grid: the cell it is in.
    const holder = doc.nodes[node.parentId];
    if (isLayer(holder) && holder.type === 'FRAME' && holder.layoutMode === 'GRID') {
      if (node.layoutPositioning === 'ABSOLUTE') change.stackPositioning = 'ABSOLUTE';
      else {
        const cell = figGridChildOut(doc, node, holder, (key) => guid(key));
        Object.assign(change, cell.fields);
        plugin.push(...cell.plugin);
      }
    }
    // The lock beside width and height.
    if (node.constrainProportions) Object.assign(change, { proportionsConstrained: true, targetAspectRatio: { value: { x: node.width, y: node.height } } });
    if (node.type === 'FRAME' && node.layoutGrids.length > 0) change.layoutGrids = gridsOut(node, node.layoutGrids);
    if (node.type === 'FRAME' && node.guides.length > 0) change.guides = node.guides.map((guide, index) => ({ axis: guide.axis, offset: guide.position, guid: guid(`guide:${id}:${index}`) }));
    const typeNames: Record<LayerType, string> = { FRAME: 'FRAME', GROUP: 'GROUP', RECTANGLE: 'ROUNDED_RECTANGLE', ELLIPSE: 'ELLIPSE', LINE: 'LINE', POLYGON: 'REGULAR_POLYGON', STAR: 'STAR', TEXT: 'TEXT', VECTOR: 'VECTOR', BOOLEAN_OPERATION: 'BOOLEAN_OPERATION', SLICE: 'SLICE' };
    change.type = typeNames[node.type];
    if (node.type === 'FRAME' || node.type === 'RECTANGLE') {
      // A weight for each side, as Figma keeps it.
      if (node.strokeSides) Object.assign(change, { borderStrokeWeightsIndependent: true, borderTopWeight: node.strokeSides.top, borderRightWeight: node.strokeSides.right, borderBottomWeight: node.strokeSides.bottom, borderLeftWeight: node.strokeSides.left });
      change.cornerRadius = node.cornerRadius;
      if (node.cornerRadii) {
        change.rectangleCornerRadiiIndependent = true;
        [change.rectangleTopLeftCornerRadius, change.rectangleTopRightCornerRadius, change.rectangleBottomRightCornerRadius, change.rectangleBottomLeftCornerRadius] = node.cornerRadii;
        // Linked corner by corner, as Figma links them, the corners have the radius too.
      } else if (node.boundVariables.cornerRadius) Object.assign(change, figCornersOut(node));
    } else if ('cornerRadius' in node && typeof node.cornerRadius === 'number' && node.cornerRadius > 0) change.cornerRadius = node.cornerRadius;
    if (node.type === 'FRAME') {
      change.frameMaskDisabled = !node.clipsContent;
      if (node.kind === 'COMPONENT') change.type = 'SYMBOL';
      if (node.kind === 'SECTION') change.type = 'SECTION';
      if (node.kind === 'COMPONENT_SET') change.isStateGroup = true;
      if (node.kind === 'COMPONENT' || node.kind === 'COMPONENT_SET') change.description = node.description;
      if (node.kind === 'INSTANCE' && node.componentId) {
        change.type = 'INSTANCE';
        const symbolOverrides = figOverridesOut(node, overridesOut);
        plugin.push(...figTextPlacesOut(doc, node, guid));
        change.symbolData = { symbolID: guid(node.componentId), ...(symbolOverrides.length > 0 ? { symbolOverrides } : {}), uniformScaleFactor: 1 };
        const assignments = figAssignmentsOut(node.propValues, node.componentId, props, (propId) => {
          const frame = slotMirror(doc, node.id, propId);
          if (!frame) return null;
          slotContents.push(frame.id);
          return guid(frame.id);
        });
        if (assignments.length > 0) change.componentPropAssignments = assignments;
        Object.assign(change, icons.drawnInside(node));
      }
      if (node.layoutMode === 'GRID') {
        const grid = figGridFrameOut(doc, node, (key) => guid(key), positionKey, miss);
        Object.assign(change, grid.fields, {
          stackHorizontalPadding: node.paddingLeft,
          stackVerticalPadding: node.paddingTop,
          stackPaddingRight: node.paddingRight,
          stackPaddingBottom: node.paddingBottom,
          // Taken to be across (primary) and down (counter) in a grid, as in a row: not confirmed with a file from Figma.
          stackPrimarySizing: node.layoutSizingHorizontal === 'HUG' ? 'RESIZE_TO_FIT_WITH_IMPLICIT_SIZE' : 'FIXED',
          stackCounterSizing: node.layoutSizingVertical === 'HUG' ? 'RESIZE_TO_FIT_WITH_IMPLICIT_SIZE' : 'FIXED',
          ...(node.strokesIncludedInLayout ? { bordersTakeSpace: true } : {}),
        });
        plugin.push(...grid.plugin);
      }
      if (node.layoutMode !== 'NONE' && node.layoutMode !== 'GRID') {
        // Figma writes its "space between" as SPACE_EVENLY. It has no spacing around or evenly: those are written as
        // between, and kept for Evora.
        const justify = node.primaryAxisAlignItems;
        const around = justify === 'SPACE_AROUND' || justify === 'SPACE_EVENLY';
        Object.assign(change, {
          stackMode: node.layoutMode,
          stackSpacing: node.itemSpacing,
          stackHorizontalPadding: node.paddingLeft,
          stackVerticalPadding: node.paddingTop,
          stackPaddingRight: node.paddingRight,
          stackPaddingBottom: node.paddingBottom,
          stackPrimaryAlignItems: justify.startsWith('SPACE') ? 'SPACE_EVENLY' : justify,
          stackCounterAlignItems: node.counterAxisAlignItems === 'STRETCH' ? 'MIN' : node.counterAxisAlignItems,
        });
        if (around) {
          miss('Auto Layout spaced around or evenly (Figma has neither: written as space between, kept for Evora)');
          plugin.push(evoraEntry('primaryAxisAlignItems', justify));
        }
        Object.assign(change, figLayoutFrameOut(node));
        if (node.layoutWrap === 'WRAP' && (node.counterAxisAlignContent === 'SPACE_EVENLY' || node.counterAxisAlignContent === 'SPACE_AROUND')) {
          miss('Lines of a wrapping layout spaced evenly or around (written as spaced between, kept for Evora)');
          plugin.push(evoraEntry('counterAxisAlignContent', node.counterAxisAlignContent));
        }
      }
      if (node.kind === 'COMPONENT' || node.kind === 'COMPONENT_SET') {
        const variants = node.kind === 'COMPONENT_SET' ? getChildIds(doc, id).map((childId) => doc.nodes[childId]).filter((child): child is FrameNode => isLayer(child) && child.type === 'FRAME' && child.kind === 'COMPONENT') : [];
        Object.assign(change, figPropDefsOut(node, variants, bound, props));
      }
      if (slot) Object.assign(change, { isSlotContent: true, overrideKey: NO_GUID });
    }
    if (node.type === 'ELLIPSE' && (node.arcSweep < 360 || node.arcRatio > 0)) change.arcData = figArcOut(node);
    if (node.type === 'POLYGON' || node.type === 'STAR') change.count = node.pointCount;
    if (node.type === 'STAR') change.starInnerScale = node.innerRadius;
    if (node.type === 'TEXT') {
      Object.assign(change, {
        fontSize: node.fontSize,
        fontName: figFontName(node.fontFamily, node.fontWeight, node.italic),
        textAlignHorizontal: node.textAlign,
        textAlignVertical: node.verticalAlign === 'MIDDLE' ? 'CENTER' : node.verticalAlign,
        textAutoResize: node.textAutoResize,
        textDecoration: node.textDecoration,
        textCase: node.textCase,
      });
      if (node.paragraphSpacing > 0) change.paragraphSpacing = node.paragraphSpacing;
      // Spacing and leading (px or %), features, axes, indents, parts styled apart, links and lists.
      Object.assign(change, textOut(node));
      Object.assign(change, figTextOut(node));
      Object.assign(change, icons.drawn(node));
      if (node.language) {
        miss('The language of texts (Figma does not show it; kept for Evora)');
        plugin.push(figLanguageOut(node.language));
      }
      if (node.textTruncation === 'MIDDLE') miss('Text cut short in the middle (written as cut at the end)');
    }
    const extra = node.type === 'VECTOR' || node.type === 'LINE' ? figVectorOut(node, (list) => paintsOut(list), writeVectorBlob) : { ...figStrokeOut(node), data: null };
    Object.assign(change, extra.fields);
    plugin.push(...extra.plugin);
    if (extra.data) {
      blobs.push({ bytes: extra.data.blob });
      change.vectorData = { vectorNetworkBlob: blobs.length - 1, normalizedSize: { x: node.width, y: node.type === 'LINE' ? 0 : node.height }, ...(extra.data.table.length > 0 ? { styleOverrideTable: extra.data.table } : {}) };
    }
    if (node.type === 'VECTOR' || node.type === 'BOOLEAN_OPERATION') {
      if (node.type === 'BOOLEAN_OPERATION') {
        change.booleanOperation = node.operation === 'EXCLUDE' ? 'XOR' : node.operation;
        if (node.includeStrokes) plugin.push(evoraEntry('includeStrokes', true));
      }
      else {
        // Figma's variable width points are not mapped (what their positions and widths count from is not confirmed).
        if (node.strokeWidthProfile && node.strokeWidthProfile.length > 0) {
          miss('Variable-width strokes (Figma shows an even stroke; kept for Evora)');
          plugin.push(evoraEntry('strokeWidthProfile', node.strokeWidthProfile));
        }
      }
    }
    if (node.exportSettings.length > 0) change.exportSettings = figExportSettingsOut(node.exportSettings, miss);
    if (plugin.length > 0) change.pluginData = plugin;
    changes.push(change);
    if (node.type === 'FRAME' && node.kind === 'INSTANCE') return;
    const inside = sortByPaintOrder(doc, getChildIds(doc, id));
    inside.forEach((childId, index) => layerOut(childId, guid(id), positionKey(index)));
  };

  getPages(doc).forEach((page, index) => {
    if (!isPage(page)) return;
    const pageGuid = guid(page.id, 0);
    const device = figDeviceOut(page);
    changes.push({ guid: pageGuid, phase: 'CREATED', parentIndex: { guid: documentGuid, position: positionKey(index) }, type: 'CANVAS', name: page.name, visible: true, opacity: 1, backgroundColor: color(page.backgroundColor), backgroundOpacity: 1, backgroundEnabled: true, transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }, ...device.fields, ...(device.plugin.length > 0 ? { pluginData: device.plugin } : {}) });
    getChildIds(doc, page.id).forEach((id, childIndex) => layerOut(id, pageGuid, positionKey(childIndex)));
  });
  // Styles, variables and the components of libraries (which instances show), on Figma's hidden page, where Figma keeps them.
  const libraryRoots = getLibraryPages(doc).flatMap((page) => getChildIds(doc, page.id));
  const hiddenPage = (): KiwiObject => {
    if (guids.has(hiddenCanvas)) return guid(hiddenCanvas);
    const hidden = guid(hiddenCanvas, 0);
    changes.push({ guid: hidden, phase: 'CREATED', parentIndex: { guid: documentGuid, position: positionKey(getPages(doc).length) }, type: 'CANVAS', name: 'Internal Only Canvas', visible: false, opacity: 1, internalOnly: true, transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 } });
    return hidden;
  };
  if (Object.keys(doc.styles).length > 0 || Object.keys(doc.variableCollections).length > 0 || libraryRoots.length > 0 || slotContents.length > 0) {
    const hidden = hiddenPage();
    const tokens = figTokenNodes(hidden, { doc, guid: (key) => guid(key), paintsOut: (list) => paintsOut(list), effectsOut, position: positionKey, miss });
    for (const token of tokens) changes.push(token);
    libraryRoots.forEach((id, index) => layerOut(id, hidden, positionKey(tokens.length + index)));
    // What instances have in their slots, which may hold instances with slots of their own: the list grows as it is gone through.
    for (let index = 0; index < slotContents.length; index++) layerOut(slotContents[index] as NodeId, hidden, positionKey(tokens.length + libraryRoots.length + index), true);
  }

  // Measurements, slot limits and extended collections (figExtras.ts).
  figExtrasOut(doc, changes, { guid: (key) => guid(key), miss });
  figMotionOut(doc, changes, { guid: (key) => guid(key), hidden: hiddenPage, position: positionKey, miss });
  // From here on only the document's name is read.
  env.gathered?.();
  const message = codec.encode('Message', { type: 'NODE_CHANGES', sessionID: 0, ackID: 0, nodeChanges: changes, blobs });
  const schemaBytes = await env.deflateRaw(encodeBinarySchema(schema));
  const messageBytes = await env.deflateRaw(message);
  const canvas = new Uint8Array(12 + 4 + schemaBytes.length + 4 + messageBytes.length);
  const view = new DataView(canvas.buffer);
  for (let i = 0; i < 8; i++) canvas[i] = MAGIC.charCodeAt(i);
  view.setUint32(8, WRITE_VERSION, true);
  view.setUint32(12, schemaBytes.length, true);
  canvas.set(schemaBytes, 16);
  view.setUint32(16 + schemaBytes.length, messageBytes.length, true);
  canvas.set(messageBytes, 20 + schemaBytes.length);
  const meta = new TextEncoder().encode(JSON.stringify({ client_meta: { background_color: { r: 0.96, g: 0.96, b: 0.96, a: 1 } }, file_name: doc.name, developer_related_links: [], exported_at: '' }));
  const archive = writeZip([{ name: 'canvas.fig', bytes: canvas }, { name: 'thumbnail.png', bytes: picture ?? Uint8Array.from(atob(PLAIN_PICTURE), (ch) => ch.charCodeAt(0)) }, { name: 'meta.json', bytes: meta }, ...files]);
  return { bytes: archive, notWritten: [...missed.entries()].map(([what, count]) => `${what}: ${count}`) };
}

/** A position among siblings, as a string that sorts in their order. */
function positionKey(index: number): string {
  // Printable characters from "!" on, two to a place; past 8,100 siblings four, after a "~" that sorts them behind the rest.
  const pair = (value: number): string => String.fromCharCode(33 + Math.floor(value / 90)) + String.fromCharCode(33 + (value % 90));
  return index < 8100 ? pair(index) : `~${String.fromCharCode(33 + Math.floor(index / 8100))}${pair(index % 8100)}`;
}
