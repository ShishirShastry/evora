import { DEFAULT_MOTION, type Keyframe, type Motion, type MotionProperty } from '../document/motionTypes';
import { createPage } from '../document/factory';
import { isLayer, type AssetInfo, type Document, type EasingType, type FrameNode, type LayerPatch, type LayerType, type NodeId, type Paint, type RGB, type VectorNetwork } from '../document/schema';
import { groupNodes } from '../ops/groups';
import { addLayer } from '../ops/nodes';
import { getChildIds, getPages } from '../scene/tree';
import type { Point, Rect } from '../math/geometry';
import { networkGeometry, stepCubic } from '../vector/network';
import { networkFromSubpaths, type Subpath } from '../import/pathData';
import { networkBounds, translateNetwork } from '../vector/network';
import { EASING_CURVES } from '../prototype/easing';
import { generateKeyBetween } from 'fractional-indexing';

/**
 * What every importer in `core/formats` gives back, and how it is put into a
 * document. A design read from another tool's file is a list of pages, each a
 * row of boards (artboards, compositions, screens) holding layer trees. The
 * layers' coordinates are relative to the nearest board or frame above them:
 * a group is transparent (its box is made from what is in it when placed).
 */

/** A picture an import brings with it, by the SHA-256 of its bytes. */
export interface DesignImage {
  mimeType: string;
  bytes: Uint8Array;
  width: number;
  height: number;
  name?: string;
}

export interface ImportedNode {
  type: LayerType;
  props: LayerPatch;
  children: ImportedNode[];
  /** Names the layer for motion tracks (`ImportedMotion.tracks[].key`). */
  key?: string;
}

export interface ImportedTrack {
  /** An `ImportedNode.key`, or `BOARD_KEY` for the board itself. */
  key: string;
  property: MotionProperty;
  keyframes: Keyframe[];
}

export interface ImportedMotion {
  duration: number;
  loop: boolean;
  tracks: ImportedTrack[];
}

export const BOARD_KEY = '@board';

export interface ImportedBoard {
  name: string;
  width: number;
  height: number;
  /** Where it goes relative to the first board; absent: in a row. */
  x?: number;
  y?: number;
  fills: Paint[];
  clipsContent: boolean;
  /** Board-level props laid over the frame (auto layout, corner radius…). */
  props?: LayerPatch;
  layers: ImportedNode[];
  motion?: ImportedMotion;
}

export interface ImportedDesignPage {
  name: string;
  boards: ImportedBoard[];
}

export interface ImportedDesign {
  /** The format's label, for messages ("Photoshop", "Lottie"…). */
  format: string;
  pages: ImportedDesignPage[];
  images: Record<string, DesignImage>;
  /** What was in the file that was not brought over, in words. */
  warnings: string[];
}

export class FormatImportError extends Error {
  override name = 'FormatImportError';
}

/** The gap left between boards placed in a row. */
export const BOARD_GAP = 80;

// --------------------------------------------------------------------- small helpers

export const clamp01 = (value: number): number => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
export const finite = (value: unknown, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
export const round2 = (value: number): number => Math.round(value * 100) / 100;

/** A CSS-style hex colour (#rgb, #rgba, #rrggbb, #rrggbbaa) as a colour and an alpha. Null when it is not one. */
export function parseHexColor(text: unknown): { color: RGB; alpha: number } | null {
  if (typeof text !== 'string') return null;
  const hex = text.trim().replace(/^#/, '');
  if (!/^[0-9a-f]+$/i.test(hex)) return null;
  let full = hex;
  if (hex.length === 3 || hex.length === 4) full = [...hex].map((c) => c + c).join('');
  if (full.length !== 6 && full.length !== 8) return null;
  const n = (i: number): number => parseInt(full.slice(i, i + 2), 16) / 255;
  return { color: { r: n(0), g: n(2), b: n(4) }, alpha: full.length === 8 ? n(6) : 1 };
}

const hex2 = (v: number): string => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0');

/** A colour as #rrggbb, or #rrggbbaa when its alpha is below 1. */
export function toHexColor(color: RGB, alpha = 1): string {
  return `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}${alpha < 1 ? hex2(alpha) : ''}`;
}

/** A CSS colour (hex, rgb(), rgba(), a few names) as a colour and an alpha. */
export function parseCssColor(text: unknown): { color: RGB; alpha: number } | null {
  if (typeof text !== 'string') return null;
  const value = text.trim().toLowerCase();
  if (value === 'transparent' || value === 'none' || value === '') return null;
  if (value.startsWith('#')) return parseHexColor(value);
  const fn = /^rgba?\(\s*([^)]*)\)$/.exec(value);
  if (fn) {
    const parts = (fn[1] as string).split(/[\s,/]+/).filter(Boolean);
    const channel = (part: string | undefined): number => (part === undefined ? 0 : part.endsWith('%') ? parseFloat(part) / 100 : parseFloat(part) / 255);
    const alphaPart = parts[3];
    const alpha = alphaPart === undefined ? 1 : alphaPart.endsWith('%') ? parseFloat(alphaPart) / 100 : parseFloat(alphaPart);
    const color = { r: clamp01(channel(parts[0])), g: clamp01(channel(parts[1])), b: clamp01(channel(parts[2])) };
    return { color, alpha: clamp01(Number.isFinite(alpha) ? alpha : 1) };
  }
  const named: Record<string, string> = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', gray: '#808080', grey: '#808080', yellow: '#ffff00', orange: '#ffa500' };
  return named[value] ? parseHexColor(named[value]) : null;
}

export function solid(color: RGB, opacity = 1): Paint {
  return { type: 'SOLID', color: { r: clamp01(color.r), g: clamp01(color.g), b: clamp01(color.b) }, opacity: clamp01(opacity), visible: true };
}

/** The width and height of a PNG, JPEG, GIF or WebP file from its header; zero when unknown. */
export function imageSize(bytes: Uint8Array): { width: number; height: number; mimeType: string } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) return { width: view.getUint32(16), height: view.getUint32(20), mimeType: 'image/png' };
  if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49) return { width: view.getUint16(6, true), height: view.getUint16(8, true), mimeType: 'image/gif' };
  if (bytes.length >= 30 && bytes[0] === 0x52 && bytes[8] === 0x57) {
    const kind = String.fromCharCode(bytes[12] as number, bytes[13] as number, bytes[14] as number, bytes[15] as number);
    if (kind === 'VP8X') return { width: 1 + (view.getUint32(24, true) & 0xffffff), height: 1 + (view.getUint32(27, true) & 0xffffff), mimeType: 'image/webp' };
    if (kind === 'VP8 ') return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff, mimeType: 'image/webp' };
    if (kind === 'VP8L') {
      const b = view.getUint32(21, true);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1, mimeType: 'image/webp' };
    }
    return { width: 0, height: 0, mimeType: 'image/webp' };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) {
        at++;
        continue;
      }
      const marker = bytes[at + 1] as number;
      const length = view.getUint16(at + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5), mimeType: 'image/jpeg' };
      at += 2 + length;
    }
    return { width: 0, height: 0, mimeType: 'image/jpeg' };
  }
  const head = new TextDecoder().decode(bytes.subarray(0, 512));
  if (/<svg[\s>]/i.test(head)) {
    const w = /\bwidth="([\d.]+)/.exec(head);
    const h = /\bheight="([\d.]+)/.exec(head);
    return { width: w ? Math.round(parseFloat(w[1] as string)) : 0, height: h ? Math.round(parseFloat(h[1] as string)) : 0, mimeType: 'image/svg+xml' };
  }
  return { width: 0, height: 0, mimeType: 'application/octet-stream' };
}

/** A `data:` URL's bytes and type, or null. */
export function decodeDataUrl(url: string): { mimeType: string; bytes: Uint8Array } | null {
  const match = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(url.trim());
  if (!match) return null;
  const mimeType = match[1] || 'application/octet-stream';
  const body = match[3] as string;
  if (match[2]) {
    const bytes = base64Decode(body);
    return bytes ? { mimeType, bytes } : null;
  }
  try {
    return { mimeType, bytes: new TextEncoder().encode(decodeURIComponent(body)) };
  } catch {
    return null;
  }
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function base64Decode(text: string): Uint8Array | null {
  const clean = text.replace(/[\s]/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (/[^A-Za-z0-9+/]/.test(clean)) return null;
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let index = 0;
  for (const char of clean) {
    value = (value << 6) | B64.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[index++] = (value >> bits) & 0xff;
    }
  }
  return out.subarray(0, index);
}

export function base64Encode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] as number;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? '=' : B64[c & 63];
  }
  return out;
}

/** Collects pictures while a file is read: each by the SHA-256 of its bytes. */
export class ImageBin {
  readonly images: Record<string, DesignImage> = {};
  constructor(private readonly hash: (bytes: Uint8Array) => Promise<string>) {}
  async add(bytes: Uint8Array, name?: string, mimeType?: string): Promise<{ hash: string; image: DesignImage }> {
    const size = imageSize(bytes);
    const hash = await this.hash(bytes);
    const image: DesignImage = this.images[hash] ?? { mimeType: mimeType && mimeType !== 'application/octet-stream' ? mimeType : size.mimeType, bytes, width: size.width, height: size.height, name };
    this.images[hash] = image;
    return { hash, image };
  }
}

/** An image fill for a picture. */
export function imageFill(hash: string, scaleMode: 'FILL' | 'FIT' | 'TILE' = 'FILL', opacity = 1): Paint {
  return { type: 'IMAGE', imageHash: hash, scaleMode, crop: { x: 0, y: 0, width: 1, height: 1 }, tileScale: 1, exposure: 0, contrast: 0, saturation: 0, flipX: false, flipY: false, opacity: clamp01(opacity), visible: true };
}

// --------------------------------------------------------------------- vectors

/** A vector network as subpaths (each chain of segments, open or closed), in the network's coordinates. */
export function networkSubpaths(network: VectorNetwork): Subpath[] {
  const geometry = networkGeometry(network);
  return geometry.chains.map((chain) => {
    const curves = chain.steps.map((step) => {
      const c = stepCubic(network, step);
      return { p0: c.p0, p1: c.p1, p2: c.p2, p3: c.p3 };
    });
    return { curves, closed: chain.closed, start: curves[0]?.p0 ?? { x: 0, y: 0 } };
  });
}

const n = (v: number): string => String(Math.round(v * 1000) / 1000);

/** Subpaths as SVG path data. */
export function subpathsToPathData(paths: readonly Subpath[], offset: Point = { x: 0, y: 0 }): string {
  const out: string[] = [];
  for (const path of paths) {
    if (path.curves.length === 0) continue;
    const first = path.curves[0] as Subpath['curves'][number];
    out.push(`M${n(first.p0.x + offset.x)} ${n(first.p0.y + offset.y)}`);
    for (const c of path.curves) {
      const straight = c.p1.x === c.p0.x && c.p1.y === c.p0.y && c.p2.x === c.p3.x && c.p2.y === c.p3.y;
      out.push(straight ? `L${n(c.p3.x + offset.x)} ${n(c.p3.y + offset.y)}` : `C${n(c.p1.x + offset.x)} ${n(c.p1.y + offset.y)} ${n(c.p2.x + offset.x)} ${n(c.p2.y + offset.y)} ${n(c.p3.x + offset.x)} ${n(c.p3.y + offset.y)}`);
    }
    if (path.closed) out.push('Z');
  }
  return out.join(' ');
}

export function subpathBounds(paths: readonly Subpath[]): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const path of paths) {
    for (const c of path.curves) {
      for (const p of [c.p0, c.p1, c.p2, c.p3]) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
    }
  }
  return Number.isFinite(minX) ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
}

/** Subpaths (in the parent's space) as a vector layer's network, box and winding rule. */
export function vectorFromSubpaths(subpaths: readonly Subpath[], windingRule: 'NONZERO' | 'EVENODD' = 'NONZERO'): { props: LayerPatch; network: VectorNetwork } | null {
  const network = networkFromSubpaths(subpaths);
  const bounds = networkBounds(network);
  if (!bounds) return null;
  const local = translateNetwork(network, -bounds.x, -bounds.y);
  return { network: local, props: { x: bounds.x, y: bounds.y, width: Math.max(bounds.width, 0.01), height: Math.max(bounds.height, 0.01), network: local, windingRule } as LayerPatch };
}

// --------------------------------------------------------------------- easing

/** The named easing closest to a cubic Bézier, or CUSTOM with the curve. */
export function easingFromBezier(curve: [number, number, number, number]): Pick<Keyframe, 'easing' | 'bezier'> {
  const named: EasingType[] = ['LINEAR', 'EASE_IN', 'EASE_OUT', 'EASE_IN_OUT', 'EASE_IN_BACK', 'EASE_OUT_BACK', 'EASE_IN_OUT_BACK'];
  for (const easing of named) {
    const known = EASING_CURVES[easing];
    if (known && known.every((v, i) => Math.abs(v - (curve[i] as number)) < 0.02)) return { easing };
  }
  if (Math.abs(curve[0] - curve[1]) < 0.01 && Math.abs(curve[2] - curve[3]) < 0.01) return { easing: 'LINEAR' };
  return { easing: 'CUSTOM', bezier: [clamp01(curve[0]), round2(curve[1]), clamp01(curve[2]), round2(curve[3])] };
}

/** The cubic Bézier of a keyframe's easing (springs as a gentle ease out). */
export function bezierOf(frame: Pick<Keyframe, 'easing' | 'bezier'>): [number, number, number, number] {
  if (frame.easing === 'CUSTOM' && frame.bezier) return frame.bezier;
  if (frame.easing === 'LINEAR') return [0, 0, 1, 1];
  return EASING_CURVES[frame.easing] ?? [0.25, 0.1, 0.25, 1];
}

// --------------------------------------------------------------------- placing

export interface PlacedDesign {
  doc: Document;
  /** The boards made, in order. */
  ids: NodeId[];
  /** Layers by their import key. */
  keys: Map<string, NodeId>;
}

const defined = (props: LayerPatch): LayerPatch => {
  const out: LayerPatch = {};
  for (const key in props) if ((props as Record<string, unknown>)[key] !== undefined) (out as Record<string, unknown>)[key] = (props as Record<string, unknown>)[key];
  return out;
};

/** Adds the design's pictures to the document's asset list (their bytes are stored by the caller). */
export function withDesignAssets(doc: Document, design: Pick<ImportedDesign, 'images'>, name: string): Document {
  const assets: Record<string, AssetInfo> = { ...doc.assets };
  for (const [hash, image] of Object.entries(design.images)) assets[hash] ??= { mimeType: image.mimeType, width: image.width, height: image.height, name: image.name ?? name };
  return { ...doc, assets };
}

/** Puts layers into a container; returns their IDs. Coordinates are relative to `origin` in the container's space. */
function putLayers(state: { doc: Document; keys: Map<string, NodeId> }, layers: readonly ImportedNode[], into: NodeId, origin: Point): NodeId[] {
  const ids: NodeId[] = [];
  for (const layer of layers) {
    if (layer.type === 'GROUP') {
      const members = putLayers(state, layer.children, into, origin);
      if (members.length === 0) continue;
      const grouped = groupNodes(state.doc, members);
      if (!grouped) {
        ids.push(...members);
        continue;
      }
      state.doc = grouped.doc;
      const group = state.doc.nodes[grouped.id];
      if (isLayer(group)) {
        const { x: _x, y: _y, width: _w, height: _h, ...rest } = defined(layer.props);
        state.doc = { ...state.doc, nodes: { ...state.doc.nodes, [grouped.id]: { ...group, ...rest, fills: [], strokes: [] } as typeof group } };
      }
      if (layer.key) state.keys.set(layer.key, grouped.id);
      ids.push(grouped.id);
      continue;
    }
    const props = defined(layer.props);
    const added = addLayer(state.doc, layer.type, into, { ...props, x: (props.x ?? 0) - origin.x, y: (props.y ?? 0) - origin.y });
    state.doc = added.doc;
    if (layer.key) state.keys.set(layer.key, added.id);
    ids.push(added.id);
    if (layer.type === 'FRAME' && layer.children.length > 0) putLayers(state, layer.children, added.id, { x: 0, y: 0 });
  }
  return ids;
}

/** Where the boards of a page go: as given, else in a row. */
export function boardPositions(boards: readonly ImportedBoard[]): Point[] {
  let x = 0;
  return boards.map((board) => {
    if (board.x !== undefined && board.y !== undefined) return { x: board.x, y: board.y };
    const at = { x, y: 0 };
    x += board.width + BOARD_GAP;
    return at;
  });
}

/** Turns import keys in a motion into layer IDs. Tracks of layers that were not made are dropped. */
function motionFor(motion: ImportedMotion, frameId: NodeId, keys: Map<string, NodeId>): Motion {
  const tracks = motion.tracks
    .map((track) => ({ nodeId: track.key === BOARD_KEY ? frameId : keys.get(track.key), property: track.property, keyframes: track.keyframes }))
    .filter((track): track is Motion['tracks'][number] => typeof track.nodeId === 'string' && track.keyframes.length > 0);
  return { ...DEFAULT_MOTION, duration: Math.max(1, Math.round(motion.duration)), loop: motion.loop, trigger: 'ON_LOAD', tracks };
}

/** Places one board as a frame in a container, at a corner. */
export function placeBoard(doc: Document, parentId: NodeId, board: ImportedBoard, at: Point, keys = new Map<string, NodeId>()): { doc: Document; id: NodeId } {
  const frame = addLayer(doc, 'FRAME', parentId, { ...defined(board.props ?? {}), name: board.name, x: Math.round(at.x), y: Math.round(at.y), width: Math.max(1, board.width), height: Math.max(1, board.height), fills: board.fills, clipsContent: board.clipsContent });
  const state = { doc: frame.doc, keys };
  putLayers(state, board.layers, frame.id, { x: 0, y: 0 });
  let next = state.doc;
  if (board.motion && board.motion.tracks.length > 0) {
    const node = next.nodes[frame.id] as FrameNode;
    next = { ...next, nodes: { ...next.nodes, [frame.id]: { ...node, motion: motionFor(board.motion, frame.id, keys) } } };
  }
  return { doc: next, id: frame.id };
}

/** Puts every board of every page of a design on one page of a document, page after page in rows, from a corner. */
export function placeDesign(doc: Document, pageId: NodeId, design: ImportedDesign, name: string, at: Point): PlacedDesign {
  let next = withDesignAssets(doc, design, name);
  const ids: NodeId[] = [];
  const keys = new Map<string, NodeId>();
  let y = at.y;
  for (const page of design.pages) {
    const positions = boardPositions(page.boards);
    let bottom = 0;
    page.boards.forEach((board, index) => {
      const position = positions[index] as Point;
      const placed = placeBoard(next, pageId, board, { x: at.x + position.x, y: y + position.y }, keys);
      next = placed.doc;
      ids.push(placed.id);
      bottom = Math.max(bottom, position.y + board.height);
    });
    y += bottom + BOARD_GAP * 2;
  }
  return { doc: next, ids, keys };
}

/** Puts a design into a new document: one page per page of the design (the blank document's first page is used for the first). */
export function designToDocument(blank: Document, design: ImportedDesign, name: string): Document {
  let next = withDesignAssets({ ...blank, name }, design, name);
  const pages = getPages(next);
  let lastOrder = pages[pages.length - 1]?.order ?? 'a0';
  design.pages.forEach((page, index) => {
    let pageId: NodeId;
    const existing = index === 0 ? pages[0] : undefined;
    if (existing && getChildIds(next, existing.id).length === 0) {
      pageId = existing.id;
      next = { ...next, nodes: { ...next.nodes, [pageId]: { ...existing, name: page.name || existing.name } } };
    } else {
      lastOrder = generateKeyBetween(lastOrder, null);
      const created = createPage(page.name || `Page ${index + 1}`, lastOrder);
      pageId = created.id;
      next = { ...next, nodes: { ...next.nodes, [pageId]: created } };
    }
    const positions = boardPositions(page.boards);
    const keys = new Map<string, NodeId>();
    page.boards.forEach((board, i) => {
      next = placeBoard(next, pageId, board, positions[i] as Point, keys).doc;
    });
  });
  return next;
}

/** Adds a line to a warning list once. */
export function warnOnce(warnings: string[], line: string): void {
  if (!warnings.includes(line)) warnings.push(line);
}
