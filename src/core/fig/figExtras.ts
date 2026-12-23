import { codeOf, layerCode } from '../code/codeLayer';
import { layerCodeProps } from '../code/reactLayer';
import { measurementPlace } from '../dev/measurements';
import { isFrame, isLayer, isPage, type ComponentProp, type DesignNode, type Document, type Measurement, type MeasurementSide, type NodeId, type PageNode, type Variable, type VariableCollection, type VariableValue } from '../document/schema';
import { evoraData, evoraEntry } from './figEvoraData';
import { figFieldsSchema, guidKey, list, num, obj, withFields } from './figFields';
import { figEasingIn } from './figMotion';
import { figVariableData } from './figTokens';
import type { KiwiObject } from './kiwi';

/**
 * What `.fig` files keep of three things the main mapping (fig.ts) left out,
 * each with Figma's own fields where its schema has them, else as Evora's
 * plugin data (figEvoraData.ts):
 *
 * - **Dev Mode measurements**: Figma's `NodeChange.measurements`
 *   (`AnnotationMeasurement { id, fromNode, toNode, fromNodeSide,
 *   toSameSide, innerOffsetRelative, outerOffsetFixed, freeText }`), written
 *   on the page (CANVAS) that holds them. Confirmed: the names, types and
 *   numbers (the schema in a file Figma made); that measurements belong to
 *   the page, and what the two offsets mean (Figma's REST API gives
 *   `measurements` on its CANVAS node, and its plugin API an offset INNER,
 *   relative to the edge from -1 to 1, or OUTER, fixed and never 0). Not
 *   seen: a file of Figma's that has one.
 * - **Extended collections**: Figma's `VariableSetMode.parentVariableSetId`
 *   and `parentModeId` (confirmed names) give each mode of the extension the
 *   mode it stands for; each overridden variable is a `VARIABLE_OVERRIDE`
 *   node (NodeType 35) with `variableSetID` (the extension),
 *   `overriddenVariableId` and `variableDataValues` by the extension's
 *   modes. The node type and fields are Figma's; that overrides are kept
 *   this way is guessed.
 * - **Slot limits**: Figma's `ComponentPropDef.slotPropConfig`, written with
 *   the other properties (figComponentProps.ts). Files Evora 1.3 wrote have
 *   them as plugin data on the component (`slotLimits`: by the property's
 *   name), which is still read.
 *
 * fig.ts calls the three hooks: `figExtrasSchema` (the fields above, added to
 * the written schema), `figExtrasOut` (on the node changes before they are
 * encoded) and `figExtrasIn` (on the document's parts before it is checked).
 */

// ------------------------------------------------------------------ schema

/** Fields of Figma's schema this module writes, by message. Names, types and numbers are Figma's. */
const FIELDS: [string, string, string][] = [
  ['NodeChange', 'measurements', 'AnnotationMeasurement[] measurements = 384'],
  ['NodeChange', 'overriddenVariableId', 'VariableID overriddenVariableId = 464'],
  ['VariableSetMode', 'parentVariableSetId', 'VariableSetID parentVariableSetId = 4'],
  ['VariableSetMode', 'parentModeId', 'GUID parentModeId = 5'],
];
/** Definitions of Figma's schema this module needs (only the fields it writes of the message). */
const DEFINITIONS: string[] = [
  'enum AnnotationMeasurementNodeSide { TOP = 0; BOTTOM = 1; LEFT = 2; RIGHT = 3; }',
  'message AnnotationMeasurement { GUID id = 1; GUID fromNode = 2; GUID toNode = 3; AnnotationMeasurementNodeSide fromNodeSide = 4; bool toSameSide = 5; float innerOffsetRelative = 6; float outerOffsetFixed = 7; string freeText = 9; }',
];

/** The written schema with this module's fields and definitions added (each only when it is not there yet). */
export const figExtrasSchema = (schema: string): string => figFieldsSchema(withFields(schema, FIELDS, DEFINITIONS));

// ------------------------------------------------------------------ helpers

const SIDES: readonly MeasurementSide[] = ['TOP', 'BOTTOM', 'LEFT', 'RIGHT'];
const OPPOSITE: Record<MeasurementSide, MeasurementSide> = { TOP: 'BOTTOM', BOTTOM: 'TOP', LEFT: 'RIGHT', RIGHT: 'LEFT' };

/** A slot property's limits as Evora 1.3 kept them in plugin data. */
interface SlotLimits {
  name: string;
  minChildren?: number;
  maxChildren?: number;
  allowPreferredValuesOnly?: boolean;
}

// ------------------------------------------------------------------ writing

export interface FigExtrasOutContext {
  /** The GUID of a node (or any other keyed thing) of the file being written. */
  guid(key: string): KiwiObject;
  miss(what: string): void;
}

/**
 * Where a measurement's line is, as Figma keeps it: along the edge it starts
 * on, from -1 at its top or left end to 1 at the other (`innerOffsetRelative`),
 * or beyond the edge by so many pixels (`outerOffsetFixed`, negative before
 * the top or left end).
 */
function offsetOut(doc: Document, m: Measurement): KiwiObject {
  const place = measurementPlace(doc, m);
  if (!place) return {};
  const from = place.middle + m.offset - place.edgeMiddle;
  if (Math.abs(from) <= place.edgeHalf) return { innerOffsetRelative: place.edgeHalf > 0 ? from / place.edgeHalf : 0 };
  return { outerOffsetFixed: from - Math.sign(from) * place.edgeHalf };
}

/** Adds measurements and extended collections to the node changes of a file being written. */
export function figExtrasOut(doc: Document, changes: KiwiObject[], ctx: FigExtrasOutContext): void {
  const byGuid = new Map<string, KiwiObject>();
  for (const change of changes) byGuid.set(guidKey(change.guid), change);
  const changeOf = (id: string): KiwiObject | undefined => byGuid.get(guidKey(ctx.guid(id)));
  const written = (id: NodeId): boolean => isLayer(doc.nodes[id]) && byGuid.has(guidKey(ctx.guid(id)));

  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    // Measurements, on their page.
    if (isPage(node) && node.measurements && node.measurements.length > 0) {
      const page = changeOf(id);
      if (!page) continue;
      const out: KiwiObject[] = [];
      for (const m of node.measurements) {
        if (!written(m.start.nodeId) || !written(m.end.nodeId)) {
          ctx.miss('Measurements to layers inside instances or not written');
          continue;
        }
        out.push({
          id: ctx.guid(`measure:${m.id}`),
          fromNode: ctx.guid(m.start.nodeId),
          toNode: ctx.guid(m.end.nodeId),
          fromNodeSide: m.start.side,
          toSameSide: m.end.side === m.start.side,
          ...offsetOut(doc, m),
          ...(m.freeText !== undefined ? { freeText: m.freeText } : {}),
        });
      }
      if (out.length > 0) page.measurements = out;
      continue;
    }
    // The code of a code layer, which Figma sees as a rectangle with a picture.
    const code = codeOf(node);
    if (code) {
      const change = changeOf(id);
      if (change) change.pluginData = [...list(change.pluginData), evoraEntry('code', code), ...(code.react && node?.type === 'RECTANGLE' && node.codeProps ? [evoraEntry('codeProps', node.codeProps)] : [])];
    }
  }

  // Extended collections: the modes they stand for, and what they override.
  for (const collection of Object.values(doc.variableCollections)) {
    if (!collection.extends) continue;
    const parent = doc.variableCollections[collection.extends.collectionId];
    const set = changeOf(collection.id);
    if (!parent || !set) {
      ctx.miss('Extended variable collections whose parent collection is not in the file');
      continue;
    }
    const modes = collection.extends.modes;
    set.variableSetModes = list(set.variableSetModes).map((mode, index) => {
      const own = collection.modes[index];
      const parentMode = own ? modes[own.id] : undefined;
      return parentMode ? { ...obj(mode), parentVariableSetId: { guid: ctx.guid(parent.id) }, parentModeId: ctx.guid(`mode:${parentMode}`) } : mode;
    });
    const position = String(obj(set.parentIndex).position ?? '');
    let index = 0;
    for (const [variableId, values] of Object.entries(collection.overrides ?? {})) {
      const variable = doc.variables[variableId];
      if (!variable) continue;
      const entries = collection.modes.filter((mode) => values[mode.id] !== undefined).map((mode) => ({ modeID: ctx.guid(`mode:${mode.id}`), variableData: figVariableData(values[mode.id] as VariableValue, variable.type, ctx) }));
      if (entries.length === 0) continue;
      changes.push({
        guid: ctx.guid(`override:${collection.id}:${variableId}`),
        phase: 'CREATED',
        parentIndex: { guid: obj(set.parentIndex).guid as KiwiObject, position: `${position}~${String.fromCharCode(33 + Math.floor(index / 90))}${String.fromCharCode(33 + (index % 90))}` },
        type: 'VARIABLE_OVERRIDE',
        name: variable.name,
        visible: true,
        opacity: 1,
        size: { x: 100, y: 100 },
        transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
        variableSetID: { guid: ctx.guid(collection.id) },
        overriddenVariableId: { guid: ctx.guid(variableId) },
        variableDataValues: { entries },
      });
      index++;
    }
  }
}

// ------------------------------------------------------------------ reading

export interface FigExtrasInContext {
  nodes: Record<NodeId, DesignNode>;
  collections: Record<string, VariableCollection>;
  variables: Record<string, Variable>;
  /** Evora's ID for a GUID key ("session:local") or another key the reader uses ("mode:…", "prop:…"). */
  idOf(key: string): string;
  miss(what: string): void;
}

export function figVariableValue(data: KiwiObject, type: Variable['type'], idOf: (key: string) => string): VariableValue {
  const value = obj(data.value);
  if (data.dataType === 'ALIAS' && value.alias) return { alias: idOf(guidKey(obj(value.alias).guid)) };
  if (type === 'COLOR') {
    const c = obj(value.colorValue);
    const colour = { r: num(c.r), g: num(c.g), b: num(c.b) };
    const a = num(c.a, 1);
    return a < 1 ? { ...colour, a } : colour;
  }
  if (type === 'FLOAT') return num(value.floatValue);
  if (type === 'STRING') return typeof value.textValue === 'string' ? value.textValue : '';
  if (type === 'EASING') return figEasingIn(value.easingValue);
  if (type === 'TIMING') return Math.round(num(value.floatValue) * 1e6) / 1000;
  return value.boolValue === true;
}

/** The page a node is on, by walking up its parents. */
function pageOf(nodes: Record<NodeId, DesignNode>, id: NodeId): PageNode | null {
  let current: DesignNode | undefined = nodes[id];
  for (let step = 0; current && step < 1000; step++) {
    if (isPage(current)) return current;
    current = nodes[current.parentId as NodeId];
  }
  return null;
}

/** Where the lines of a file's measurements are along the edges they start on, by the measurement's ID. */
export type FigMeasurementPlaces = Map<string, { relative: number; beyond: number }>;

/** Moves the lines of measurements to where the file has them, once its layers are in their places. */
export function figMeasurementsPlaced(doc: Document, places: FigMeasurementPlaces): Document {
  if (places.size === 0) return doc;
  const nodes = { ...doc.nodes };
  for (const page of Object.values(doc.nodes)) {
    if (!isPage(page) || !page.measurements) continue;
    const measurements = page.measurements.map((m) => {
      const kept = places.get(m.id);
      const place = kept ? measurementPlace(doc, m) : null;
      if (!kept || !place) return m;
      const from = kept.beyond !== 0 ? kept.beyond + Math.sign(kept.beyond) * place.edgeHalf : Math.max(-1, Math.min(1, kept.relative)) * place.edgeHalf;
      // Files keep numbers of 32 bits: what is left of a line in the middle is not an offset.
      return { ...m, offset: Math.round((place.edgeMiddle + from - place.middle) * 1000) / 1000 + 0 };
    });
    nodes[page.id] = { ...page, measurements };
  }
  return { ...doc, nodes };
}

/** Reads measurements, slot limits and extended collections from a file's node changes into the document's parts. */
export function figExtrasIn(changes: readonly KiwiObject[], ctx: FigExtrasInContext): FigMeasurementPlaces {
  const { nodes, collections, variables, idOf } = ctx;
  const places: FigMeasurementPlaces = new Map();
  for (const change of changes) {
    // Measurements, kept on whichever node holds them, go to the page of their layers.
    const measurements = list(change.measurements);
    if (measurements.length > 0) {
      const holder = idOf(guidKey(change.guid));
      for (const raw of measurements) {
        const m = obj(raw);
        const from = idOf(guidKey(m.fromNode));
        const to = idOf(guidKey(m.toNode));
        const page = isLayer(nodes[from]) && isLayer(nodes[to]) ? pageOf(nodes, from) : null;
        if (!page || pageOf(nodes, to)?.id !== page.id || (isPage(nodes[holder]) && holder !== page.id)) {
          ctx.miss('Measurements to layers that are not in the file');
          continue;
        }
        const side = SIDES.includes(m.fromNodeSide as MeasurementSide) ? (m.fromNodeSide as MeasurementSide) : 'TOP';
        const measurement: Measurement = {
          id: idOf(`measure:${guidKey(m.id)}`),
          start: { nodeId: from, side },
          end: { nodeId: to, side: m.toSameSide === true ? side : OPPOSITE[side] },
          // Given once the layers are in their places (`figMeasurementsPlaced`).
          offset: 0,
          ...(typeof m.freeText === 'string' && m.freeText !== '' ? { freeText: m.freeText } : {}),
        };
        const current = nodes[page.id] as PageNode;
        nodes[page.id] = { ...current, measurements: [...(current.measurements ?? []), measurement] };
        places.set(measurement.id, { relative: num(m.innerOffsetRelative), beyond: num(m.outerOffsetFixed) });
      }
    }

    const data = evoraData(change);
    // Code layers, from Evora's plugin data.
    const code = layerCode(data.code);
    if (code) {
      const id = idOf(guidKey(change.guid));
      const node = nodes[id];
      const codeProps = code.react && layerCodeProps(data.codeProps);
      if (node?.type === 'RECTANGLE') nodes[id] = { ...node, code, ...(codeProps ? { codeProps } : {}) };
    }

    // Slot limits, from Evora's plugin data, on the SLOT property of the same name.
    if (Array.isArray(data.slotLimits)) {
      const id = idOf(guidKey(change.guid));
      const node = nodes[id];
      if (isFrame(node) && node.componentProps) {
        const props = node.componentProps.map((prop): ComponentProp => {
          const kept = (data.slotLimits as unknown[]).find((entry): entry is SlotLimits => !!entry && typeof entry === 'object' && (entry as SlotLimits).name === prop.name);
          if (prop.type !== 'SLOT' || !kept) return prop;
          const out: ComponentProp = { ...prop };
          const count = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined);
          const max = count(kept.maxChildren);
          const min = count(kept.minChildren);
          if (max !== undefined) out.maxChildren = max;
          if (min !== undefined) out.minChildren = max !== undefined ? Math.min(min, max) : min;
          if (typeof kept.allowPreferredValuesOnly === 'boolean') out.allowPreferredValuesOnly = kept.allowPreferredValuesOnly;
          return out;
        });
        nodes[id] = { ...node, componentProps: props };
      }
    }

    // An extended collection: the parent and the mode of it each of its modes stands for.
    if (change.type === 'VARIABLE_SET') {
      const id = idOf(guidKey(change.guid));
      const collection = collections[id];
      if (!collection) continue;
      let parentId: string | null = null;
      const modes: Record<string, string> = {};
      for (const raw of list(change.variableSetModes)) {
        const mode = obj(raw);
        if (!mode.parentVariableSetId || !mode.parentModeId) continue;
        parentId = idOf(guidKey(obj(mode.parentVariableSetId).guid));
        modes[idOf(`mode:${guidKey(mode.id)}`)] = idOf(`mode:${guidKey(mode.parentModeId)}`);
      }
      if (parentId === null) continue;
      if (!collections[parentId] || parentId === id) {
        ctx.miss('Extended variable collections whose parent is in another file');
        continue;
      }
      collections[id] = { ...collection, extends: { collectionId: parentId, modes } };
    }
  }

  // What extended collections override: after every collection is known.
  for (const change of changes) {
    if (change.type !== 'VARIABLE_OVERRIDE') continue;
    const collection = collections[idOf(guidKey(obj(change.variableSetID).guid))];
    const variable = variables[idOf(guidKey(obj(change.overriddenVariableId).guid))];
    if (!collection?.extends || !variable) {
      ctx.miss('Overridden values of variables from other files');
      continue;
    }
    const values: Record<string, VariableValue> = {};
    for (const raw of list(obj(change.variableDataValues).entries)) {
      const entry = obj(raw);
      const modeId = idOf(`mode:${guidKey(entry.modeID)}`);
      if (!collection.modes.some((mode) => mode.id === modeId)) continue;
      const value = figVariableValue(obj(entry.variableData), variable.type, idOf);
      if (value !== null) values[modeId] = value;
    }
    if (Object.keys(values).length === 0) continue;
    const current = collections[collection.id] as VariableCollection;
    collections[collection.id] = { ...current, overrides: { ...current.overrides, [variable.id]: { ...current.overrides?.[variable.id], ...values } } };
  }
  return places;
}
