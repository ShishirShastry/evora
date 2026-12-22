import { isFrame, type ComponentProp, type Document, type FrameNode, type LayerNode, type NodeId } from '../document/schema';
import { propsOf, setOf } from '../components/instances';
import { guidKey, isNoGuid, list, NO_GUID, num, obj, str } from './figFields';
import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * Component properties in `.fig` files. A component, or a set of variants,
 * defines them (`componentPropDefs`); a variant has a copy of each of its
 * set's, which only names the original (`parentPropDefId`), and its layers
 * and instances name the copy. A layer is bound to a property by
 * `componentPropRefs` and, in newer files, an entry of
 * `parameterConsumptionMap` (figBindings.ts; the only one for a slot). An
 * instance gives values in `componentPropAssignments`, each in an older
 * field (`value`) and a newer one (`varValue`); both are read and written.
 */

const propKey = (id: string): string => `prop:${id}`;

// ------------------------------------------------------------------ reading

/** The property a GUID means: for a variant's copy of a property of its set, the set's. */
export function figPropAliases(changes: readonly KiwiObject[]): (guid: KiwiValue | undefined) => string {
  const parents = new Map<string, string>();
  const known = new Set<string>();
  for (const change of changes) {
    for (const definition of list(change.componentPropDefs).map(obj)) {
      known.add(guidKey(definition.id));
      if (definition.parentPropDefId && !isNoGuid(definition.parentPropDefId)) parents.set(guidKey(definition.id), guidKey(definition.parentPropDefId));
    }
  }
  return (guid) => {
    let key = guidKey(guid);
    for (let step = 0; step < 16; step++) {
      const parent = parents.get(key);
      if (!parent || !known.has(parent)) break;
      key = parent;
    }
    return propKey(key);
  };
}

/** A value of a property: a switch, a text, a component (its GUID) or a slot's own content (the GUID of the frame that holds it). */
type FigPropValue = { boolean: boolean } | { text: string } | { symbol: KiwiValue } | { slot: KiwiValue };

function propValueIn(value: KiwiObject, varValue: KiwiObject): FigPropValue | null {
  if (typeof value.boolValue === 'boolean') return { boolean: value.boolValue };
  if (value.textValue) return { text: str(obj(value.textValue).characters) };
  if (value.guidValue) return { symbol: value.guidValue };
  const newer = obj(varValue.value);
  if (typeof newer.boolValue === 'boolean') return { boolean: newer.boolValue };
  if (typeof newer.textValue === 'string') return { text: newer.textValue };
  if (newer.textDataValue) return { text: str(obj(newer.textDataValue).characters) };
  if (newer.symbolIdValue) return { symbol: obj(newer.symbolIdValue).guid as KiwiValue };
  if (newer.slotContentIdValue) return { slot: obj(newer.slotContentIdValue).guid as KiwiValue };
  return null;
}

export interface FigAssignments {
  /** The values set, by property. */
  values: Record<string, boolean | string>;
  /** The slots with content of their own: the property, and the frame that holds the content. */
  slots: { propId: string; content: string }[];
}

/** The values an instance gives its component's properties. */
export function figAssignmentsIn(assignments: KiwiValue | undefined, ctx: { propOf(guid: KiwiValue | undefined): string; idOf(key: string): NodeId; miss(what: string): void }): FigAssignments {
  const out: FigAssignments = { values: {}, slots: [] };
  for (const assignment of list(assignments).map(obj)) {
    const id = ctx.idOf(ctx.propOf(assignment.defID));
    const value = propValueIn(obj(assignment.value), obj(assignment.varValue));
    if (!value) {
      const data = str(obj(assignment.varValue).dataType);
      if (data === 'ALIAS' || data === 'PROP_REF') ctx.miss('Values of component properties taken from variables or other properties');
      continue;
    }
    if ('boolean' in value) out.values[id] = value.boolean;
    else if ('text' in value) out.values[id] = value.text;
    else if ('symbol' in value) {
      if (!isNoGuid(value.symbol)) out.values[id] = ctx.idOf(guidKey(value.symbol));
    } else if (!isNoGuid(value.slot)) out.slots.push({ propId: id, content: guidKey(value.slot) });
  }
  return out;
}

/**
 * What a Figma component property definition says beyond its name and type:
 * its default (`initialValue`), its description, a slot's limits, and
 * preferred values. The defaults of boolean and text properties, the
 * description and the limits are kept; preferred values name components by
 * library key, which a file does not carry, so they are reported as not
 * imported rather than dropped silently.
 */
export function figPropExtras(prop: ComponentProp, definition: KiwiObject, miss: (what: string) => void): ComponentProp {
  const out: ComponentProp = { ...prop };
  const initial = propValueIn(obj(definition.initialValue), obj(definition.varValue));
  if (prop.type === 'BOOLEAN' && initial && 'boolean' in initial) out.defaultValue = initial.boolean;
  if (prop.type === 'TEXT' && initial && 'text' in initial) out.defaultValue = initial.text;
  if (typeof definition.description === 'string' && definition.description) out.description = definition.description;
  if (prop.type === 'SLOT' && definition.slotPropConfig) {
    const config = obj(definition.slotPropConfig);
    const max = config.maxChildren === undefined ? undefined : Math.max(0, Math.round(num(config.maxChildren)));
    if (max !== undefined) out.maxChildren = max;
    if (config.minChildren !== undefined) out.minChildren = Math.min(Math.max(0, Math.round(num(config.minChildren))), max ?? Infinity);
    if (typeof config.allowPreferredValuesOnly === 'boolean') out.allowPreferredValuesOnly = config.allowPreferredValuesOnly;
  }
  const preferred = obj(definition.preferredValues);
  if (Array.isArray(preferred.instanceSwapValues) && preferred.instanceSwapValues.length > 0) miss('Preferred values of instance swap properties');
  return out;
}

// ------------------------------------------------------------------ writing

export interface FigPropsOutContext {
  doc: Document;
  guid(key: string): KiwiObject;
  position(index: number): string;
  miss(what: string): void;
}

const FIG_TYPES: Record<ComponentProp['type'], string> = { BOOLEAN: 'BOOL', TEXT: 'TEXT', INSTANCE_SWAP: 'INSTANCE_SWAP', SLOT: 'SLOT' };

/** A value as both of Figma's fields for it. A component that is not in the file has none. */
function propValueOut(type: ComponentProp['type'], value: unknown, ctx: FigPropsOutContext): { value: KiwiObject; varValue: KiwiObject } | null {
  if (type === 'BOOLEAN') return { value: { boolValue: value === true }, varValue: { value: { boolValue: value === true }, dataType: 'BOOLEAN', resolvedDataType: 'BOOLEAN' } };
  if (type === 'TEXT') return { value: { textValue: { characters: String(value ?? '') } }, varValue: { value: { textValue: String(value ?? '') }, dataType: 'STRING', resolvedDataType: 'STRING' } };
  const target = typeof value === 'string' ? ctx.doc.nodes[value] : undefined;
  if (type !== 'INSTANCE_SWAP' || !isFrame(target) || target.kind !== 'COMPONENT') return null;
  return { value: { guidValue: ctx.guid(target.id) }, varValue: { value: { symbolIdValue: { guid: ctx.guid(target.id) } }, dataType: 'SYMBOL_ID', resolvedDataType: 'SYMBOL_ID' } };
}

const slotValue = (guid: KiwiObject): KiwiObject => ({ value: { slotContentIdValue: { guid } }, dataType: 'SLOT_CONTENT_ID', resolvedDataType: 'SLOT_CONTENT_ID' });

/** The GUID a property goes by in a component: that of the variant's copy when it is the set's. */
function propGuid(componentId: NodeId, propId: string, ctx: FigPropsOutContext): KiwiObject {
  const component = ctx.doc.nodes[componentId];
  const own = isFrame(component) && component.componentProps.some((prop) => prop.id === propId);
  const set = own ? null : setOf(ctx.doc, componentId);
  return ctx.guid(set?.componentProps.some((prop) => prop.id === propId) ? `prop:${componentId}:${propId}` : propKey(propId));
}

/** What a component's layers show for a property where it has no default of its own: the first layer bound to it. */
function shownValue(prop: ComponentProp, bound: ReadonlyMap<string, LayerNode>): unknown {
  if (prop.defaultValue !== undefined) return prop.defaultValue;
  const layer = bound.get(prop.id);
  if (prop.type === 'BOOLEAN') return layer ? layer.visible : true;
  if (prop.type === 'TEXT') return layer?.type === 'TEXT' ? layer.characters : '';
  return layer?.type === 'FRAME' ? layer.componentId : null;
}

/** The first layer bound to each property of the document. */
export function boundLayers(doc: Document): Map<string, LayerNode> {
  const out = new Map<string, LayerNode>();
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (!node || node.type === 'PAGE' || node.sourceId !== null) continue;
    for (const ref of Object.values(node.propRefs)) if (typeof ref === 'string' && !out.has(ref)) out.set(ref, node);
  }
  return out;
}

/** The property definitions of a component or a set, and what a set and its variants say of their variants. */
export function figPropDefsOut(node: FrameNode, variants: readonly FrameNode[], bound: ReadonlyMap<string, LayerNode>, ctx: FigPropsOutContext): KiwiObject {
  const out: KiwiObject = {};
  const definitions: KiwiObject[] = [];
  const set = node.kind === 'COMPONENT' ? setOf(ctx.doc, node.id) : null;
  if (node.kind === 'COMPONENT_SET') {
    // The variant properties, with their values in the order the variants have them.
    const values = new Map<string, string[]>();
    for (const variant of variants) for (const [name, value] of Object.entries(variant.variantProps)) values.set(name, [...new Set([...(values.get(name) ?? []), value])]);
    if (values.size > 0) out.stateGroupPropertyValueOrders = [...values].map(([property, all]) => ({ property, values: all }));
    for (const name of values.keys()) definitions.push({ id: ctx.guid(`variant:${node.id}:${name}`), name, initialValue: {}, sortPosition: ctx.position(definitions.length), type: 'VARIANT', varValue: { value: { textValue: '' }, dataType: 'STRING', resolvedDataType: 'STRING' } });
  }
  if (set) {
    const specs = Object.entries(node.variantProps).map(([name, value]) => ({ propDefId: ctx.guid(`variant:${set.id}:${name}`), value }));
    if (specs.length > 0) out.variantPropSpecs = specs;
    for (const prop of set.componentProps) definitions.push({ id: ctx.guid(`prop:${node.id}:${prop.id}`), parentPropDefId: ctx.guid(propKey(prop.id)) });
  }
  for (const prop of node.componentProps) {
    const common: KiwiObject = { id: ctx.guid(propKey(prop.id)), name: prop.name, sortPosition: ctx.position(definitions.length), type: FIG_TYPES[prop.type], ...(prop.description ? { description: prop.description } : {}) };
    if (prop.preferred && prop.preferred.length > 0) ctx.miss('Preferred values of component properties');
    if (prop.type === 'SLOT') {
      const limits: KiwiObject = { ...(prop.minChildren !== undefined ? { minChildren: prop.minChildren } : {}), ...(prop.maxChildren !== undefined ? { maxChildren: prop.maxChildren } : {}), ...(prop.allowPreferredValuesOnly !== undefined ? { allowPreferredValuesOnly: prop.allowPreferredValuesOnly } : {}) };
      definitions.push({ ...common, varValue: slotValue(NO_GUID), ...(Object.keys(limits).length > 0 ? { slotPropConfig: limits } : {}) });
    }
    else {
      const value = propValueOut(prop.type, shownValue(prop, bound), ctx);
      definitions.push({ ...common, ...(value ? { initialValue: value.value, varValue: value.varValue } : {}) });
    }
  }
  if (definitions.length > 0) out.componentPropDefs = definitions;
  return out;
}

const REFS = [
  ['visible', 'VISIBLE', 'BOOLEAN'],
  ['characters', 'TEXT_DATA', 'STRING'],
  ['componentId', 'OVERRIDDEN_SYMBOL_ID', 'SYMBOL_ID'],
  ['slot', 'SLOT_CONTENT_ID', 'SLOT_CONTENT_ID'],
] as const;

/** The properties a layer of a component is bound to: as Figma's older references, and as entries of the newer map. */
export function figPropRefsOut(node: LayerNode, componentId: NodeId | null, ctx: FigPropsOutContext): { refs: KiwiObject[]; entries: KiwiObject[] } {
  const refs: KiwiObject[] = [];
  const entries: KiwiObject[] = [];
  if (componentId === null) return { refs, entries };
  const props = propsOf(ctx.doc, componentId);
  for (const [key, field, type] of REFS) {
    const propId = node.propRefs[key];
    if (!propId || !props.some((prop) => prop.id === propId)) continue;
    const defId = propGuid(componentId, propId, ctx);
    if (key !== 'slot') refs.push({ defID: defId, componentPropNodeField: field, isDeleted: false });
    entries.push({ variableField: field, variableData: { value: { propRefValue: { defId } }, dataType: 'PROP_REF', resolvedDataType: type } });
  }
  return { refs, entries };
}

/**
 * The values an instance of a component gives its properties. A slot that has
 * content of its own names the frame that holds it, which `slot` gives (or
 * nothing, when the content cannot be written).
 */
export function figAssignmentsOut(values: Readonly<Record<string, unknown>>, componentId: NodeId | null, ctx: FigPropsOutContext, slot: (propId: string) => KiwiObject | null): KiwiObject[] {
  const out: KiwiObject[] = [];
  if (componentId === null) return out;
  const props = propsOf(ctx.doc, componentId);
  for (const [propId, value] of Object.entries(values)) {
    const prop = props.find((entry) => entry.id === propId);
    // A value kept for a property the component does not have (the instance showed another one before).
    if (!prop) continue;
    const defID = propGuid(componentId, propId, ctx);
    if (prop.type === 'SLOT') {
      const content = value === true ? slot(propId) : null;
      if (content) out.push({ defID, varValue: slotValue(content) });
      continue;
    }
    const given = propValueOut(prop.type, value, ctx);
    if (given) out.push({ defID, ...given });
  }
  return out;
}
