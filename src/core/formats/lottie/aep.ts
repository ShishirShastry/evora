import { FormatImportError, solid, warnOnce, type ImportedBoard, type ImportedDesign, type ImportedNode } from '../common';

/**
 * After Effects project files (.aep) are Adobe's own binary format, not
 * documented. Their outer structure is RIFX (big-endian RIFF): this reads it
 * as far as is known from open-source readers (boltframe's MIT
 * aftereffects-aep-parser): the folders, the compositions with their size,
 * duration and background colour, and the names of their layers and which
 * composition or footage each shows. Layer contents (shapes, keyframes,
 * effects, text) are not decoded, so this is a best-effort outline of the
 * project; for the real animation, export it from After Effects as Lottie
 * (Bodymovin) and import that.
 */

export interface RifxChunk {
  id: string;
  /** For a LIST, its type ("Item", "Layr"…). */
  list?: string;
  data: Uint8Array;
  children?: RifxChunk[];
}

/** The chunk tree of a RIFX file. Throws when it is not one. */
export function readRifx(bytes: Uint8Array): RifxChunk {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number): string => String.fromCharCode(bytes[at] ?? 0, bytes[at + 1] ?? 0, bytes[at + 2] ?? 0, bytes[at + 3] ?? 0);
  if (bytes.length < 12 || tag(0) !== 'RIFX') throw new FormatImportError('This is not an After Effects project (it does not start with RIFX).');
  let budget = 2_000_000;
  const readChunks = (start: number, end: number, depth: number): RifxChunk[] => {
    const out: RifxChunk[] = [];
    let at = start;
    while (at + 8 <= end) {
      if (--budget < 0) throw new FormatImportError('This After Effects project has more parts than are read.');
      const id = tag(at);
      const size = view.getUint32(at + 4);
      const bodyStart = at + 8;
      // A size past the end: what is left is one unreadable block, as other readers do.
      const bodyEnd = Math.min(end, bodyStart + size);
      if (id === 'LIST' && size >= 4 && depth < 64) {
        const list = tag(bodyStart);
        // "btdk" lists hold binary data, not chunks.
        const children = list === 'btdk' ? [] : readChunks(bodyStart + 4, bodyEnd, depth + 1);
        out.push({ id, list, data: bytes.subarray(bodyStart + 4, bodyEnd), children });
      } else out.push({ id, data: bytes.subarray(bodyStart, bodyEnd) });
      at = bodyEnd + (size % 2);
      if (bodyStart + size > end) break;
    }
    return out;
  };
  const size = view.getUint32(4);
  const end = Math.min(bytes.length, 8 + size);
  return { id: 'RIFX', list: tag(8), data: bytes.subarray(12, end), children: readChunks(12, end, 0) };
}

const textOf = (chunk: RifxChunk | undefined): string => {
  if (!chunk) return '';
  return new TextDecoder('utf-8').decode(chunk.data).replace(/\0+$/g, '');
};

const find = (chunk: RifxChunk, id: string): RifxChunk | undefined => chunk.children?.find((c) => c.id === id);
const lists = (chunk: RifxChunk, type: string): RifxChunk[] => (chunk.children ?? []).filter((c) => c.id === 'LIST' && c.list === type);

export interface AepComposition {
  id: number;
  name: string;
  width: number;
  height: number;
  duration: number;
  frameRate: number;
  background: [number, number, number];
  layers: { name: string; sourceId: number }[];
}

export interface AepProject {
  compositions: AepComposition[];
  /** Footage and folders: id → name and kind. */
  items: Map<number, { name: string; kind: 'folder' | 'composition' | 'footage' }>;
}

/** Reads what is known of a project: its items and compositions. */
export function readAepProject(bytes: Uint8Array): AepProject {
  const root = readRifx(bytes);
  if (root.list !== 'Egg!') throw new FormatImportError('This RIFX file is not an After Effects project.');
  const project: AepProject = { compositions: [], items: new Map() };
  const visit = (item: RifxChunk, depth: number): void => {
    if (depth > 64) return;
    const idta = find(item, 'idta');
    const name = textOf(find(item, 'Utf8'));
    if (idta && idta.data.length >= 20) {
      const view = new DataView(idta.data.buffer, idta.data.byteOffset, idta.data.byteLength);
      const type = view.getUint16(0);
      const id = view.getUint32(16);
      const kind = type === 4 ? 'composition' : type === 1 ? 'folder' : 'footage';
      project.items.set(id, { name, kind });
      if (type === 4) {
        const cdta = find(item, 'cdta');
        const comp: AepComposition = { id, name, width: 0, height: 0, duration: 0, frameRate: 0, background: [0, 0, 0], layers: [] };
        // The layout of "cdta" as open-source readers decode it: frame rate at 4, duration at 44, background at 52, size at 140.
        if (cdta && cdta.data.length >= 144) {
          const c = new DataView(cdta.data.buffer, cdta.data.byteOffset, cdta.data.byteLength);
          const divisor = c.getUint32(4);
          const dividend = c.getUint32(8);
          comp.frameRate = divisor ? dividend / divisor : 0;
          const secondsDividend = c.getUint32(44);
          const secondsDivisor = c.getUint32(48);
          comp.duration = secondsDivisor ? secondsDividend / secondsDivisor : 0;
          comp.background = [cdta.data[52] ?? 0, cdta.data[53] ?? 0, cdta.data[54] ?? 0];
          comp.width = c.getUint16(140);
          comp.height = c.getUint16(142);
        }
        for (const layer of lists(item, 'Layr')) {
          const ldta = find(layer, 'ldta');
          const sourceId = ldta && ldta.data.length >= 44 ? new DataView(ldta.data.buffer, ldta.data.byteOffset, ldta.data.byteLength).getUint32(40) : 0;
          comp.layers.push({ name: textOf(find(layer, 'Utf8')) || 'Layer', sourceId });
        }
        project.compositions.push(comp);
      }
    }
    for (const child of [...lists(item, 'Item'), ...lists(item, 'Sfdr').flatMap((s) => lists(s, 'Item'))]) visit(child, depth + 1);
  };
  const fold = lists(root, 'Fold')[0];
  if (fold) visit(fold, 0);
  else for (const item of lists(root, 'Item')) visit(item, 0);
  return project;
}

/** A project's outline as boards: one frame per composition, its layers listed as labels (contents are not decoded). */
export function aepToDesign(project: AepProject, name: string): ImportedDesign {
  const warnings: string[] = [];
  warnOnce(warnings, 'After Effects project files are a closed format: only the compositions, their size and background, and the names and order of their layers were read. Shapes, text, keyframes and effects were not. For the full animation, export the composition from After Effects as Lottie (Bodymovin) and import that.');
  const boards: ImportedBoard[] = project.compositions.map((comp) => {
    const width = Math.max(1, comp.width || 1920);
    const height = Math.max(1, comp.height || 1080);
    const size = Math.max(12, Math.round(height / 40));
    const layers: ImportedNode[] = comp.layers.map((layer, index) => {
      const source = project.items.get(layer.sourceId);
      const label = source ? `${layer.name} — ${source.kind === 'composition' ? 'precomp' : 'footage'} “${source.name}”` : layer.name;
      return {
        type: 'TEXT',
        props: { name: layer.name, x: size, y: size + index * size * 1.6, width: width - size * 2, height: size * 1.3, characters: label, fontSize: size, textAutoResize: 'HEIGHT', fills: [solid({ r: 1, g: 1, b: 1 }, 0.85)] },
        children: [],
      };
    });
    return { name: `${comp.name || 'Composition'} (${comp.duration ? `${Math.round(comp.duration * 100) / 100} s` : 'outline'})`, width, height, fills: [solid({ r: comp.background[0] / 255, g: comp.background[1] / 255, b: comp.background[2] / 255 })], clipsContent: true, layers: layers.reverse() };
  });
  if (boards.length === 0) throw new FormatImportError('No compositions were found in this After Effects project.');
  return { format: 'After Effects project', pages: [{ name, boards }], images: {}, warnings };
}
