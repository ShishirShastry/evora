import { codeOf, layerCode } from '../code/codeLayer';
import { isFrame, isLayer, isPage, type ComponentProp, type DesignNode, type Document, type Measurement, type MeasurementSide, type NodeId, type PageNode, type Variable, type VariableCollection, type VariableValue } from '../document/schema';
import { evoraData, evoraEntry } from './figEvoraData';
import { figVariableData } from './figTokens';
import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * What `.fig` files keep of three things the main mapping (fig.ts) left out,
 * each with Figma's own fields where its schema has them, else as Evora's
 * plugin data (figEvoraData.ts):
 *
 * - **Dev Mode measurements**: Figma's `NodeChange.measurements`
 *   (`AnnotationMeasurement { id, fromNode, toNode, fromNodeSide,
 *   toSameSide, innerOffsetRelative, outerOffsetFixed, freeText }`), written
 *   on the page (CANVAS) that holds them, as Figma's plugin API keeps them
 *   on the page. Confirmed: the names and types. Guessed: that the page
 *   carries them, and that Evora's offset (page pixels) is `outerOffsetFixed`.
 * - **Extended collections**: Figma's `VariableSetMode.parentVariableSetId`
 *   and `parentModeId` (confirmed names) give each mode of the extension the
 *   mode it stands for; each overridden variable is a `VARIABLE_OVERRIDE`
 *   node (NodeType 35) with `variableSetID` (the extension),
 *   `overriddenVariableId` and `variableDataValues` by the extension's
 *   modes. The node type and fields are Figma's; that overrides are kept
 *   this way is guessed.
 * - **Slot limits** (`minChildren`, `maxChildren`,
 *   `allowPreferredValuesOnly`): Figma's `ComponentPropDef` has no field for
 *   them, so they are Evora plugin data on the component (`slotLimits`: by
 *   the property's name), applied on read to the SLOT property of that name.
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
const DEFINITIONS: [string, string][] = [
  ['enum AnnotationMeasurementNodeSide', 'enum AnnotationMeasurementNodeSide { TOP = 0; BOTTOM = 1; LEFT = 2; RIGHT = 3; }'],
  ['message AnnotationMeasurement', 'message AnnotationMeasurement { GUID id = 1; GUID fromNode = 2; GUID toNode = 3; AnnotationMeasurementNodeSide fromNodeSide = 4; bool toSameSide = 5; float innerOffsetRelative = 6; float outerOffsetFixed = 7; string freeText = 9; }'],
];

/** The written schema with this module's fields and definitions added (each only when it is not there yet). */
export function figExtrasSchema(schema: string): string {
  let out = schema;
  for (const [message, name, field] of FIELDS) {
    out = out.replace(new RegExp(`(message ${message} \\{)([^}]*)\\}`), (whole, head: string, body: string) => (new RegExp(`\\b${name}\\s*=`).test(body) ? whole : `${head}${body.trimEnd()} ${field}; }`));
  }
  for (const [head, definition] of DEFINITIONS) if (!out.includes(`${head} {`)) out = `${out.trimEnd()}\n${definition}\n`;
  return out;
}

// ------------------------------------------------------------------ helpers

const obj = (value: KiwiValue | undefined): KiwiObject => (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array) ? (value as KiwiObject) : {});
const list = (value: KiwiValue | undefined): KiwiValue[] => (Array.isArray(value) ? value : []);
const num = (value: KiwiValue | undefined, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const guidKey = (value: KiwiValue | undefined): string => `${num(obj(value).sessionID)}:${num(obj(value).localID)}`;
const SIDES: readonly MeasurementSide[] = ['TOP', 'BOTTOM', 'LEFT', 'RIGHT'];
const OPPOSITE: Record<MeasurementSide, MeasurementSide> = { TOP: 'BOTTOM', BOTTOM: 'TOP', LEFT: 'RIGHT', RIGHT: 'LEFT' };

/** A slot property's limits as kept in plugin data. */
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

/** Adds measurements, slot limits and extended collections to the node changes of a file being written. */
export function figExtrasOut(doc: Document, changes: KiwiObject[], ctx: FigExtrasOutContext): void {
  const byGuid = new Map<string, KiwiObject>();
  for (const change of changes) byGuid.set(guidKey(change.guid), change);
  const changeOf = (id: string): KiwiObject | undefined => byGuid.get(guidKey(ctx.guid(id)));
  const written = (id: NodeId): boolean => isLayer(doc.nodes[id]) && byGuid.has(guidKey(ctx.guid(id)));
  const addPlugin = (change: KiwiObject, entry: KiwiObject): void => {
    change.pluginData = [...list(change.pluginData), entry];
  };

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
          outerOffsetFixed: m.offset,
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
      if (change) addPlugin(change, evoraEntry('code', code));
    }
    // Slot limits, on the component (or set) whose property they are.
    if (isFrame(node) && (node.kind === 'COMPONENT' || node.kind === 'COMPONENT_SET') && node.componentProps) {
      const limits: SlotLimits[] = [];
      for (const prop of node.componentProps) {
        if (prop.type !== 'SLOT' || (prop.minChildren === undefined && prop.maxChildren === undefined && prop.allowPreferredValuesOnly === undefined)) continue;
        limits.push({ name: prop.name, ...(prop.minChildren !== undefined ? { minChildren: prop.minChildren } : {}), ...(prop.maxChildren !== undefined ? { maxChildren: prop.maxChildren } : {}), ...(prop.allowPreferredValuesOnly !== undefined ? { allowPreferredValuesOnly: prop.allowPreferredValuesOnly } : {}) });
      }
      const change = limits.length > 0 ? changeOf(id) : undefined;
      if (change) addPlugin(change, evoraEntry('slotLimits', limits));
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

function valueOf(data: KiwiObject, type: Variable['type'], idOf: (key: string) => string): VariableValue | null {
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

/** Reads measurements, slot limits and extended collections from a file's node changes into the document's parts. */
export function figExtrasIn(changes: readonly KiwiObject[], ctx: FigExtrasInContext): void {
  const { nodes, collections, variables, idOf } = ctx;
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
          offset: num(m.outerOffsetFixed),
          ...(typeof m.freeText === 'string' && m.freeText !== '' ? { freeText: m.freeText } : {}),
        };
        const current = nodes[page.id] as PageNode;
        nodes[page.id] = { ...current, measurements: [...(current.measurements ?? []), measurement] };
      }
    }

    const data = evoraData(change);
    // Code layers, from Evora's plugin data.
    const code = layerCode(data.code);
    if (code) {
      const id = idOf(guidKey(change.guid));
      const node = nodes[id];
      if (node?.type === 'RECTANGLE') nodes[id] = { ...node, code };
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
      const value = valueOf(obj(entry.variableData), variable.type, idOf);
      if (value !== null) values[modeId] = value;
    }
    if (Object.keys(values).length === 0) continue;
    const current = collections[collection.id] as VariableCollection;
    collections[collection.id] = { ...current, overrides: { ...current.overrides, [variable.id]: { ...current.overrides?.[variable.id], ...values } } };
  }
}
