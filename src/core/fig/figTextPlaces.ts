import { mirrorId } from '../components/instances';
import { isFrame, isLayer, type Document, type FrameNode, type NodeId } from '../document/schema';
import { getChildIds } from '../scene/tree';
import { evoraData, evoraEntry } from './figEvoraData';
import { guidKey } from './figFields';
import type { KiwiObject } from './kiwi';

/**
 * Where the texts in an instance are that have grown there.
 *
 * A text as big as its words grows from its left, middle or right by how it
 * is aligned at that time. Made wider first and centred later, it is at
 * another place than the other way round, and what a `.fig` file has of a
 * layer in an instance (its changes, not its place) cannot tell the two
 * apart. The place is kept as Evora's own data on the instance, with the
 * size it holds for: a text changed since in Figma is placed as any other.
 */
interface TextPlace {
  /** The layers on the way to it, as GUID keys. */
  path: string[];
  x: number;
  y: number;
  width: number;
  height: number;
}

const KEY = 'textPlaces';
const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.01;

/** Evora's data for the texts in an instance that are not where their size alone would put them. */
export function figTextPlacesOut(doc: Document, instance: FrameNode, guid: (id: NodeId) => KiwiObject): KiwiObject[] {
  const places: TextPlace[] = [];
  const walk = (parentId: NodeId, sourceParent: NodeId, owner: NodeId, path: readonly string[]): void => {
    const parent = doc.nodes[parentId];
    for (const sourceId of getChildIds(doc, sourceParent)) {
      const source = doc.nodes[sourceId];
      const node = doc.nodes[mirrorId(owner, sourceId)];
      if (!isLayer(source) || !isLayer(node) || node.parentId !== parentId) continue;
      const here = [...path, guidKey(guid(sourceId))];
      if (node.type === 'TEXT' && source.type === 'TEXT') {
        const flows = isFrame(parent) && parent.layoutMode !== 'NONE' && node.layoutPositioning !== 'ABSOLUTE';
        const grown = node.textAutoResize !== 'NONE' && !(near(node.width, source.width) && near(node.height, source.height));
        const aligned = node.textAlign !== 'LEFT' || source.textAlign !== 'LEFT';
        if (grown && aligned && !flows) places.push({ path: here, x: node.x, y: node.y, width: node.width, height: node.height });
      } else if (isFrame(node) && node.kind === 'INSTANCE') {
        // What an instance in it holds is one step further along the path.
        if (node.componentId !== null) walk(node.id, node.componentId, node.id, here);
      } else walk(node.id, sourceId, owner, path);
    }
  };
  if (instance.componentId !== null) walk(instance.id, instance.componentId, instance.id, []);
  return places.length > 0 ? [evoraEntry(KEY, places)] : [];
}

/** The places kept on an instance: the path of mirrors to each text, and where it is at which size. */
export function figTextPlacesIn(change: KiwiObject): TextPlace[] {
  const kept = evoraData(change)[KEY];
  if (!Array.isArray(kept)) return [];
  return kept.filter((place: Partial<TextPlace> | null): place is TextPlace => {
    if (!place || !Array.isArray(place.path) || place.path.length === 0 || !place.path.every((step) => typeof step === 'string')) return false;
    return [place.x, place.y, place.width, place.height].every((value) => Number.isFinite(value));
  });
}

/** Whether a text is still the size its place was kept for. */
export const holdsFor = (place: TextPlace, size: { width: number; height: number }): boolean => near(place.width, size.width) && near(place.height, size.height);
