import { isComponent, isInstance, setOf } from '../components/instances';
import { isLayer, type Document, type ImagePaint, type LayerNode, type NodeId } from '../document/schema';
import { sniffVideoType } from '../media/media';
import { safeFileName } from '../ops/export';
import { getChildIds } from '../scene/tree';

/**
 * What Developer Mode finds in a design for a developer to take: the icons
 * in a frame, each listed once however often it is used, and the picture
 * files behind image fills as they were put in.
 */

/** The largest side, in pixels, of something taken for an icon, and the smallest. */
const ICON_MAX = 64;
const ICON_MIN = 5;

/** An icon found in a frame. */
export interface FoundIcon {
  /** What makes it the same icon as another: the component it shows, or its shape. */
  key: string;
  name: string;
  /** The layers that show it, in the order of the frame: the first is the one that is drawn and saved. */
  ids: NodeId[];
  /** The sizes it is used at, "24 × 24", in the order they were found. */
  sizes: string[];
}

const round = (value: number): number => Math.round(value * 100) / 100;

function iconSized(node: LayerNode, ratio: number): boolean {
  const long = Math.max(node.width, node.height);
  const short = Math.min(node.width, node.height);
  return long >= ICON_MIN && long <= ICON_MAX && short > 0 && long / short <= ratio;
}

/** What walking a layer says about it: whether it is only drawing (no text, no picture), with a vector in it, and an icon of its own inside. */
interface Drawn {
  drawing: boolean;
  vector: boolean;
  iconInside: boolean;
}

/**
 * The icons in a layer, or on a page: instances and vector layers of icon size, and frames
 * and groups of that size that hold nothing but a drawing. An icon in an
 * icon button is the icon, not the button round it. What is hidden is left
 * out, and so is the layer itself.
 */
export function iconsIn(doc: Document, rootId: NodeId): FoundIcon[] {
  const found: LayerNode[] = [];
  const look = (id: NodeId): Drawn => {
    const node = doc.nodes[id];
    const nothing = { drawing: false, vector: false, iconInside: false };
    if (!isLayer(node) || !node.visible || node.type === 'SLICE') return { ...nothing, drawing: true };
    if (node.type === 'TEXT') return nothing;
    const from = found.length;
    let drawing = !node.fills.some((paint) => paint.visible && paint.type === 'IMAGE');
    let vector = node.type === 'VECTOR' || node.type === 'BOOLEAN_OPERATION';
    let iconInside = false;
    for (const childId of getChildIds(doc, id)) {
      const child = look(childId);
      drawing &&= child.drawing;
      vector ||= child.vector;
      iconInside ||= child.iconInside;
    }
    const holder = node.type === 'FRAME' || node.type === 'GROUP';
    if (!drawing || !vector || iconInside || !iconSized(node, holder && !isInstance(node) ? 1.5 : 3)) return { drawing, vector, iconInside };
    // It takes the place of the loose shapes in it.
    found.length = from;
    found.push(node);
    return { drawing, vector, iconInside: isInstance(node) || isComponent(node) };
  };
  const root = doc.nodes[rootId];
  // An icon selected by itself has only its own parts in it.
  if (isLayer(root) && look(rootId).drawing && found[0] === root) return [];
  if (!isLayer(root)) for (const childId of getChildIds(doc, rootId)) look(childId);
  const icons = new Map<string, FoundIcon>();
  for (const node of found) {
    const component = isInstance(node) && node.componentId !== null ? doc.nodes[node.componentId] : isComponent(node) ? node : undefined;
    const key = component ? `component:${component.id}` : shapeKey(doc, node);
    const size = `${round(node.width)} × ${round(node.height)}`;
    const known = icons.get(key);
    if (known) {
      known.ids.push(node.id);
      if (!known.sizes.includes(size)) known.sizes.push(size);
      continue;
    }
    const set = component ? setOf(doc, component.id) : null;
    icons.set(key, { key, name: component ? (set ? `${set.name} / ${component.name}` : component.name) : node.name, ids: [node.id], sizes: [size] });
  }
  return [...icons.values()].sort((a, b) => byName.compare(a.name, b.name));
}

const byName = new Intl.Collator(undefined, { numeric: true });

/** The shape of a drawing, whatever its size, place and colours: the same for two copies of one icon. */
function shapeKey(doc: Document, root: LayerNode): string {
  const scale = 1000 / Math.max(root.width, root.height, 1e-6);
  const at = (value: number): number => Math.round(value * scale);
  // Two running hashes over everything that says what the shape is.
  let a = 0x811c9dc5;
  let b = 0x1b873593;
  const add = (value: string | number): void => {
    const text = `${value};`;
    for (let i = 0; i < text.length; i++) {
      a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
      b = Math.imul(b ^ text.charCodeAt(i), 0x5bd1e995);
      b ^= b >>> 13;
    }
  };
  const read = (node: LayerNode): void => {
    add(node.type);
    if (node.id !== root.id) for (const value of [node.x, node.y]) add(at(value));
    for (const value of [node.width, node.height]) add(at(value));
    add(round(node.rotation));
    // Filled and outlined are two icons; two colours, or the same line on a larger one, are not.
    add(node.fills.some((paint) => paint.visible) ? 1 : 0);
    add(node.strokes.some((paint) => paint.visible) ? 1 : 0);
    if (node.type === 'VECTOR') {
      add(node.windingRule);
      for (const vertex of node.network.vertices) for (const value of [vertex.x, vertex.y]) add(at(value));
      for (const { start, end, tangentStart, tangentEnd } of node.network.segments) for (const value of [start, end, at(tangentStart.x), at(tangentStart.y), at(tangentEnd.x), at(tangentEnd.y)]) add(value);
    }
    if (node.type === 'BOOLEAN_OPERATION') add(node.operation);
    for (const childId of getChildIds(doc, node.id)) {
      const child = doc.nodes[childId];
      if (isLayer(child) && child.visible) read(child);
    }
  };
  read(root);
  return `shape:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
}

// ------------------------------------------------------------------ the files of image fills

/** The file behind an image fill or stroke, or behind a video fill. */
export interface SourceFile {
  hash: string;
  kind: 'IMAGE' | 'VIDEO';
  name: string;
  /** Its own size in pixels, when the file says. */
  width: number;
  height: number;
}

/** The picture and video files a layer is painted with, each once. */
export function sourceFilesOf(doc: Document, id: NodeId): SourceFile[] {
  const node = doc.nodes[id];
  if (!isLayer(node)) return [];
  const out = new Map<string, SourceFile>();
  const add = (hash: string, kind: SourceFile['kind']): void => {
    const info = Object.hasOwn(doc.assets, hash) ? doc.assets[hash] : undefined;
    if (info && !out.has(hash)) out.set(hash, { hash, kind, name: info.name || node.name, width: info.width, height: info.height });
  };
  for (const paint of [...node.fills, ...node.strokes]) {
    if (paint.type !== 'IMAGE') continue;
    const { video } = paint as ImagePaint;
    if (video) add(video.hash, 'VIDEO');
    else add(paint.imageHash, 'IMAGE');
  }
  return [...out.values()];
}

const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };

/** What kind of file some bytes are, by how they begin (an SVG: by what it is said to be). Null for anything else. */
export function mediaTypeOf(bytes: Uint8Array, said: string): string | null {
  const starts = (...codes: number[]): boolean => codes.every((code, index) => bytes[index] === code);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  // An SVG is text, with no beginning of its own to know it by.
  return sniffVideoType(bytes) ?? (said === 'image/svg+xml' ? said : null);
}

/** The name a source file is saved under: its own, with the extension of what it really is. The name comes from the file, so it is made safe. */
export function sourceFileName(name: string, type: string | null): string {
  const stem = safeFileName(name.replace(/\.(png|jpe?g|webp|gif|svg|mp4|m4v|webm|mov)$/i, ''));
  return `${stem}.${type ? EXTENSIONS[type] : 'bin'}`;
}
