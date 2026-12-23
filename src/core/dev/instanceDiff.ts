import { instanceOf, isInstance, propsOf, ROOT_OVERRIDABLE, OVERRIDABLE, setOf } from '../components/instances';
import { patchNodes } from '../document/mutate';
import { isFrame, isLayer, type Document, type FrameNode, type LayerNode, type NodeId, type Paint } from '../document/schema';
import { restoreLayout } from '../layout/restore';
import { resetInstances } from '../ops/components';
import { setLayerBox } from '../ops/transform';
import { instancePropValue } from '../ops/variants';
import { getChildIds } from '../scene/tree';
import type { TextMeasurer } from '../text/layout';
import { cssColor } from './code';
import { slotSummary } from '../components/slots';

/**
 * An instance beside its main component: what was changed in it, layer by
 * layer, in words. It is found by comparing the instance with itself as the
 * component has it (the same place, nothing overridden, the component's own
 * size), which is also what is shown beside it.
 */

export type InstanceChangeKind = 'PROPERTY' | 'SWAP' | 'TEXT' | 'COLOUR' | 'SIZE' | 'VISIBILITY' | 'STYLE' | 'ADDED' | 'REMOVED';

export interface InstanceChange {
  kind: InstanceChangeKind;
  /** The layer it is on; in the main component's side for one that was taken away. */
  layerId: NodeId;
  layerName: string;
  /** What changed: "Fill", or the name of a component property. */
  label: string;
  before: string;
  after: string;
  /** Colours to show beside the values. */
  beforeColor?: string;
  afterColor?: string;
}

/** The instance on the page that a layer is, or is part of, however deep: the one whose changes are kept on it. */
export function outermostInstance(doc: Document, id: NodeId): FrameNode | null {
  let found: FrameNode | null = null;
  const node = doc.nodes[id];
  if (isInstance(node)) found = node;
  for (let next = instanceOf(doc, id); next; next = instanceOf(doc, next.id)) found = next;
  return found;
}

/** Whether anything is changed in an instance: quick, without laying anything out. */
export function differsFromMain(doc: Document, id: NodeId): boolean {
  const instance = outermostInstance(doc, id);
  const main = instance?.componentId ? doc.nodes[instance.componentId] : undefined;
  if (!instance || !isFrame(main)) return false;
  return Object.keys(instance.overrides).length > 0 || Object.keys(instance.propValues).length > 0 || instance.width !== main.width || instance.height !== main.height || instance.opacity !== main.opacity;
}

/**
 * The document with an instance as its main component has it. Null when the
 * layer is not in an instance, or its component is gone.
 */
export function instanceBaseline(doc: Document, id: NodeId, measurer: TextMeasurer): Document | null {
  const instance = outermostInstance(doc, id);
  const main = instance?.componentId ? doc.nodes[instance.componentId] : undefined;
  if (!instance || !isFrame(main)) return null;
  let next = resetInstances(doc, [instance.id]);
  next = patchNodes(next, { [instance.id]: { opacity: main.opacity, blendMode: main.blendMode } });
  if (instance.width !== main.width || instance.height !== main.height) next = setLayerBox(next, instance.id, { width: main.width, height: main.height });
  return next === doc ? doc : restoreLayout(doc, next, measurer);
}

const LABELS: Record<string, [InstanceChangeKind, string]> = {
  visible: ['VISIBILITY', 'Visibility'],
  characters: ['TEXT', 'Text'],
  styleRanges: ['TEXT', 'Text styling'],
  fills: ['COLOUR', 'Fill'],
  strokes: ['COLOUR', 'Stroke'],
  regionFills: ['COLOUR', 'Region fills'],
  itemSpacing: ['SIZE', 'Gap'],
  layoutSizingHorizontal: ['SIZE', 'Width resizing'],
  layoutSizingVertical: ['SIZE', 'Height resizing'],
  textAutoResize: ['SIZE', 'Text resizing'],
  reactions: ['STYLE', 'Prototype'],
  variableModes: ['STYLE', 'Variable mode'],
};
/** What is said another way: by what it leads to, or for the layers inside. */
const SAID_ELSEWHERE = new Set(['overrides', 'propValues', 'styleRefs', 'boundVariables', 'componentId']);

const words = (key: string): string => key.replace(/([A-Z])/g, (letter) => ` ${letter.toLowerCase()}`).replace(/^./, (letter) => letter.toUpperCase());
const round = (value: number): number => Math.round(value * 100) / 100;
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const short = (text: string): string => (text.length > 120 ? `${text.slice(0, 117)}…` : text);

function shown(key: string, value: unknown): { text: string; color?: string } {
  if (value === undefined || value === null) return { text: 'None' };
  if (key === 'visible') return { text: value ? 'Shown' : 'Hidden' };
  if (key === 'fills' || key === 'strokes') {
    const paints = (value as Paint[]).filter((paint) => paint.visible);
    if (paints.length === 0) return { text: 'None' };
    const said = paints.map((paint) => (paint.type === 'SOLID' ? cssColor(paint.color, paint.opacity) : paint.type === 'IMAGE' ? 'Image' : words(paint.type.toLowerCase().replace(/_/g, ' '))));
    const last = paints[paints.length - 1] as Paint;
    return { text: short(said.join(', ')), color: last.type === 'SOLID' ? cssColor(last.color, last.opacity) : undefined };
  }
  if (typeof value === 'number') return { text: String(round(value)) };
  if (typeof value === 'boolean') return { text: value ? 'On' : 'Off' };
  if (typeof value === 'string') return { text: short(/^[A-Z][A-Z_]+$/.test(value) && key !== 'characters' && key !== 'name' ? words(value.toLowerCase().replace(/_/g, ' ')) : value) };
  if (Array.isArray(value)) return { text: value.length === 0 ? 'None' : value.every((item) => typeof item === 'number') ? value.map(round).join(', ') : `${value.length} ${value.length === 1 ? 'item' : 'items'}` };
  return { text: 'Changed' };
}

function componentName(doc: Document, id: unknown): string {
  const node = typeof id === 'string' && Object.hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined;
  if (!node) return 'None';
  const set = setOf(doc, node.id);
  return set ? `${set.name} / ${node.name}` : node.name;
}

/**
 * What differs between an instance, or a layer in one, and the main
 * component, and the document that has it the component's way. Component
 * properties are said once, not again for the layers they decide.
 */
export function instanceChanges(doc: Document, id: NodeId, measurer: TextMeasurer): { before: Document; changes: InstanceChange[] } | null {
  const before = instanceBaseline(doc, id, measurer);
  if (!before) return null;
  const root = outermostInstance(doc, id) as FrameNode;
  const changes: InstanceChange[] = [];
  const compare = (was: LayerNode, is: LayerNode): void => {
    const say = (kind: InstanceChangeKind, label: string, a: { text: string; color?: string }, b: { text: string; color?: string }): void =>
      void changes.push({ kind, layerId: is.id, layerName: is.name, label, before: a.text, after: b.text, ...(a.color ? { beforeColor: a.color } : {}), ...(b.color ? { afterColor: b.color } : {}) });
    // Decided by a property of the instance it is in, and said there.
    const owner = instanceOf(doc, is.id);
    const byProperty = (key: 'visible' | 'characters' | 'componentId'): boolean => {
      const prop = is.propRefs[key];
      return prop !== undefined && owner !== null && prop in owner.propValues;
    };
    let swapped = false;
    if (isInstance(was) && isInstance(is)) {
      swapped = was.componentId !== is.componentId;
      if (swapped && !byProperty('componentId')) say('SWAP', 'Swapped', { text: componentName(before, was.componentId) }, { text: componentName(doc, is.componentId) });
      if (!swapped && is.componentId !== null) {
        for (const prop of propsOf(doc, is.componentId)) {
          if (prop.type === 'SLOT') {
            const [a, b] = [slotSummary(before, was.id, prop.id), slotSummary(doc, is.id, prop.id)];
            if (a !== b) say('PROPERTY', prop.name, { text: a }, { text: b });
            continue;
          }
          const [a, b] = [instancePropValue(before, was.id, prop.id), instancePropValue(doc, is.id, prop.id)];
          if (a === b) continue;
          const value = (d: Document, each: boolean | string | null): { text: string } => (prop.type === 'INSTANCE_SWAP' ? { text: componentName(d, each) } : shown('characters', each));
          say('PROPERTY', prop.name, value(before, a), value(doc, b));
        }
      }
    }
    const top = is.id === root.id;
    if (top && (was.width !== is.width || was.height !== is.height)) say('SIZE', 'Size', { text: `${round(was.width)} × ${round(was.height)}` }, { text: `${round(is.width)} × ${round(is.height)}` });
    if (was !== is) {
      const [a, b] = [was as unknown as Record<string, unknown>, is as unknown as Record<string, unknown>];
      for (const key of top ? [...ROOT_OVERRIDABLE, 'opacity'] : OVERRIDABLE) {
        if (SAID_ELSEWHERE.has(key) || same(a[key], b[key])) continue;
        if ((key === 'visible' || key === 'characters') && byProperty(key)) continue;
        const [kind, label] = LABELS[key] ?? ['STYLE', words(key)];
        say(kind, label, shown(key, a[key]), shown(key, b[key]));
      }
    }
    // What a swapped part has in it is another component's.
    if (swapped) return;
    const [old, now] = [getChildIds(before, was.id), getChildIds(doc, is.id)];
    for (const childId of now) {
      const [x, y] = [before.nodes[childId], doc.nodes[childId]];
      if (!isLayer(y)) continue;
      if (isLayer(x)) compare(x, y);
      else changes.push({ kind: 'ADDED', layerId: childId, layerName: y.name, label: 'Added', before: '', after: '' });
    }
    for (const childId of old) {
      const gone = before.nodes[childId];
      if (!doc.nodes[childId] && isLayer(gone)) changes.push({ kind: 'REMOVED', layerId: childId, layerName: gone.name, label: 'Removed', before: '', after: '' });
    }
  };
  const [was, is] = [before.nodes[id], doc.nodes[id]];
  if (isLayer(was) && isLayer(is)) compare(was, is);
  return { before, changes };
}
