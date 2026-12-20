// Every change an agent can make to a design, as named operations that run
// in order in one call (edit_design) and are kept or dropped together. They
// call the same functions the editor's own commands do (src/core/ops), so a
// design made here is exactly what a person would make in the app.

import {
  addAnnotation,
  addAutoLayout,
  addComponentProp,
  addDevResource,
  addExportSetting,
  addFlow,
  addLayer,
  addMode,
  addPage,
  addReaction,
  addVariant,
  addVariantProperty,
  alignNodes,
  applyStyle,
  bindProp,
  bindVariable,
  booleanNodes,
  connect,
  createCollection,
  createComponent,
  createComponentSet,
  createInstance,
  createStyle,
  createVariable,
  deleteNodes,
  deletePage,
  deleteStyle,
  deleteVariable,
  detachInstances,
  distributeNodes,
  duplicateNodes,
  duplicatePage,
  flattenNodes,
  flipNodes,
  getChildIds,
  getLayer,
  getNode,
  getPages,
  groupNodes,
  LAYER_TYPES,
  listCollections,
  listComponents,
  listStyles,
  listVariables,
  movePage,
  newAction,
  newExportSetting,
  newTrigger,
  normalizeKeyCombo,
  outlineStrokes,
  patchNode,
  placeSvg,
  readSvg,
  removeReaction,
  renameMode,
  reorderNodes,
  reparentNodes,
  resetInstances,
  setCodeConnect,
  setDevStatus,
  setInstanceProp,
  setInstanceVariant,
  setVariableMode,
  setVariableValue,
  setVariantValue,
  swapInstances,
  textLayerName,
  ungroupNodes,
  updateStyle,
  updateVariable,
  type Action,
  type Document,
  type LayerNode,
  type LayerType,
  type NodeId,
  type StyleRefs,
  type TextMeasurer,
  type VariableType,
  type VariableValue,
} from '../src/core';
import { effectsFrom, isPlainObject, oneOf, paintsFrom, parseColor, patchFrom, resolveId, shapeLike, ToolError, type BuildContext, type Spec } from './specs.ts';

export interface OpState {
  doc: Document;
  ctx: BuildContext;
  measurer: TextMeasurer;
  /** Layers to select in the app afterwards. */
  select: NodeId[];
  /** The page to show in the app afterwards. */
  page: NodeId | null;
}

export interface OpInfo {
  summary: string;
  /** The arguments it takes, for the agent. */
  args: string;
  run(state: OpState, args: Spec): unknown;
}

// --------------------------------------------------------------- helpers

function ids(state: OpState, value: unknown, what = 'ids'): NodeId[] {
  const list = Array.isArray(value) ? value : value === undefined ? [] : [value];
  if (!list.length) throw new ToolError(`"${what}" must be a layer id or a list of them.`);
  return list.map((v) => {
    const id = resolveId(state.ctx, v, what);
    if (!getNode(state.doc, id)) throw new ToolError(`There is no layer or page with the id "${id}".`);
    return id;
  });
}

function one(state: OpState, value: unknown, what = 'id'): NodeId {
  const id = resolveId(state.ctx, value, what);
  if (!getNode(state.doc, id)) throw new ToolError(`There is no layer or page with the id "${id}" (${what}).`);
  return id;
}

function layer(state: OpState, value: unknown, what = 'id'): LayerNode {
  const id = one(state, value, what);
  const node = getLayer(state.doc, id);
  if (!node) throw new ToolError(`"${id}" is a page; ${what} must be a layer.`);
  return node;
}

function str(args: Spec, key: string, required = true): string {
  const value = args[key];
  if (value === undefined && !required) return '';
  if (typeof value !== 'string') throw new ToolError(`"${key}" must be text.`);
  return value;
}

function need<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new ToolError(message);
  return value;
}

function remember(state: OpState, args: Spec, id: string): string {
  if (typeof args.as === 'string') state.ctx.refs.set(args.as, id);
  return id;
}

/** A collection by id or name. */
function collection(state: OpState, value: unknown): string {
  const all = listCollections(state.doc);
  const found = all.find((c) => c.id === value || c.name === value) ?? (typeof value === 'string' && value.startsWith('$') ? all.find((c) => c.id === state.ctx.refs.get(value.slice(1))) : undefined);
  return need(found, `There is no variable collection "${String(value)}". Collections: ${all.map((c) => c.name).join(', ') || 'none yet (create_collection)'}.`).id;
}

function mode(state: OpState, collectionId: string, value: unknown): string {
  const modes = listCollections(state.doc).find((c) => c.id === collectionId)?.modes ?? [];
  if (value === undefined) return modes[0]!.id;
  return need(modes.find((m) => m.id === value || m.name === value), `The collection has no mode "${String(value)}". Modes: ${modes.map((m) => m.name).join(', ')}.`).id;
}

function variable(state: OpState, value: unknown): string {
  const all = listVariables(state.doc);
  const ref = typeof value === 'string' && value.startsWith('$') ? state.ctx.refs.get(value.slice(1)) : undefined;
  return need(all.find((v) => v.id === value || v.name === value || v.id === ref), `There is no variable "${String(value)}".`).id;
}

function style(state: OpState, value: unknown): string {
  const all = listStyles(state.doc);
  const ref = typeof value === 'string' && value.startsWith('$') ? state.ctx.refs.get(value.slice(1)) : undefined;
  return need(all.find((s) => s.id === value || s.name === value || s.id === ref), `There is no style "${String(value)}".`).id;
}

function variableValue(type: VariableType, value: unknown, state: OpState): VariableValue {
  if (isPlainObject(value) && 'alias' in value) return { alias: variable(state, value.alias) };
  if (type === 'COLOR') return parseColor(value).color;
  if (type === 'FLOAT') {
    if (typeof value !== 'number') throw new ToolError('A number variable needs a number value.');
    return value;
  }
  if (type === 'BOOLEAN') {
    if (typeof value !== 'boolean') throw new ToolError('A boolean variable needs true or false.');
    return value;
  }
  return String(value);
}

/** An action of an interaction, from the agent's description. */
function actionFrom(state: OpState, spec: unknown): Action {
  if (!isPlainObject(spec)) throw new ToolError('An action must be an object such as {"type": "NAVIGATE", "destination": "<frame id>", "transition": {"type": "SMART_ANIMATE", "duration": 300}}.');
  const type = oneOf(spec, 'type', ['NAVIGATE', 'OPEN_OVERLAY', 'SWAP_OVERLAY', 'CLOSE_OVERLAY', 'SCROLL_TO', 'BACK', 'CHANGE_TO', 'SET_VARIABLE', 'CONDITIONAL', 'INPUT', 'OPEN_LINK'] as const) ?? 'NAVIGATE';
  const base = newAction(type);
  const out: Action = { ...base };
  if (spec.destination !== undefined || spec.destinationId !== undefined) out.destinationId = one(state, spec.destination ?? spec.destinationId, 'destination');
  if (spec.transition !== undefined) out.transition = shapeLike(base.transition, spec.transition, 'transition') as Action['transition'];
  if (spec.variable !== undefined) out.variableId = variable(state, spec.variable);
  if (typeof spec.expression === 'string') out.expression = spec.expression;
  if (typeof spec.url === 'string') out.expression = spec.url;
  if (Array.isArray(spec.then)) out.then = spec.then.map((a) => actionFrom(state, a));
  if (Array.isArray(spec.otherwise)) out.otherwise = spec.otherwise.map((a) => actionFrom(state, a));
  return out;
}

// ------------------------------------------------------------- building

/** Adds a tree of layers. Returns what was made, with ids. */
export function addTree(state: OpState, parentId: NodeId, specs: unknown, index?: number): Record<string, unknown>[] {
  if (!Array.isArray(specs) || specs.length === 0) throw new ToolError('"layers" must be a list of at least one layer.');
  const created: Record<string, unknown>[] = [];
  specs.forEach((raw, i) => {
    if (!isPlainObject(raw)) throw new ToolError('Each layer must be an object with a "type".');
    const spec = raw;
    // An instance of a component: {"type": "INSTANCE", "component": "<component id or $ref>", ...overrides}
    if (typeof spec.type === 'string' && spec.type.toUpperCase() === 'INSTANCE') {
      const componentId = one(state, spec.component, 'component');
      const made = need(createInstance(state.doc, componentId, { parentId, at: { x: 0, y: 0 } }), `"${componentId}" is not a component.`);
      state.doc = made.doc;
      const { type: _t, component: _c, variant, props, ref, ...rest } = spec;
      const node = getLayer(state.doc, made.id) as LayerNode;
      if (isPlainObject(variant)) for (const [name, value] of Object.entries(variant)) state.doc = setInstanceVariant(state.doc, [made.id], name, String(value));
      if (isPlainObject(props)) setProps(state, made.id, props);
      const patch = patchFrom(rest, 'FRAME', state.ctx, node);
      if (Object.keys(patch).length) state.doc = patchNode(state.doc, made.id, patch);
      if (typeof ref === 'string') state.ctx.refs.set(ref, made.id);
      created.push({ id: made.id, type: 'INSTANCE', name: (getLayer(state.doc, made.id) as LayerNode).name });
      state.select.push(made.id);
      return;
    }
    const type = oneOf(spec, 'type', LAYER_TYPES) as LayerType | undefined;
    if (!type) throw new ToolError(`Each layer needs a "type": ${LAYER_TYPES.join(', ')}, or INSTANCE.`);
    if (type === 'BOOLEAN_OPERATION' || type === 'GROUP') {
      // Made from their children: the children are added first, then combined.
      const holder = addLayer(state.doc, 'FRAME', parentId, { fills: [] }, index === undefined ? undefined : index + i);
      state.doc = holder.doc;
      const inner = addTree(state, holder.id, spec.children ?? []);
      const childIds = inner.map((c) => c.id as NodeId);
      const made =
        type === 'GROUP'
          ? need(groupNodes(state.doc, childIds), 'A group needs at least one child.')
          : need(booleanNodes(state.doc, childIds, oneOf(spec, 'operation', ['UNION', 'SUBTRACT', 'INTERSECT', 'EXCLUDE'] as const) ?? 'UNION'), 'A boolean group needs at least two shapes in "children".');
      state.doc = made.doc;
      state.doc = reparentNodes(state.doc, [made.id], parentId, index === undefined ? undefined : index + i);
      state.doc = deleteNodes(state.doc, [holder.id]);
      const { children: _c, operation: _o, ref, type: _t, ...rest } = spec;
      const patch = patchFrom(rest, type, state.ctx, getLayer(state.doc, made.id) as LayerNode);
      if (Object.keys(patch).length) state.doc = patchNode(state.doc, made.id, patch);
      if (typeof ref === 'string') state.ctx.refs.set(ref, made.id);
      created.push({ id: made.id, type, name: (getLayer(state.doc, made.id) as LayerNode).name, children: inner });
      state.select.push(made.id);
      return;
    }
    const patch = patchFrom(spec, type, state.ctx);
    // Like the editor, a text layer is named after its words unless given a name.
    if (type === 'TEXT' && patch.name === undefined && typeof spec.text === 'string' && spec.text.trim()) patch.name = textLayerName(spec.text);
    const result = addLayer(state.doc, type, parentId, patch, index === undefined ? undefined : index + i);
    state.doc = result.doc;
    if (typeof spec.ref === 'string') state.ctx.refs.set(spec.ref, result.id);
    const entry: Record<string, unknown> = { id: result.id, type, name: (getLayer(state.doc, result.id) as LayerNode).name };
    if (spec.children !== undefined) {
      if (type !== 'FRAME') throw new ToolError(`Only frames can have children (a ${type} was given some). Use a GROUP or BOOLEAN_OPERATION to combine shapes.`);
      if (Array.isArray(spec.children) && spec.children.length) entry.children = addTree(state, result.id, spec.children);
    }
    if (spec.component === true) {
      const made = need(createComponent(state.doc, [result.id]), 'That layer could not be made a component.');
      state.doc = made.doc;
      if (made.id !== result.id) {
        entry.id = made.id;
        if (typeof spec.ref === 'string') state.ctx.refs.set(spec.ref, made.id);
      }
    }
    created.push(entry);
    if (parentId === pageOf(state.doc, parentId)) state.select.push(entry.id as NodeId);
  });
  return created;
}

function pageOf(doc: Document, id: NodeId): NodeId {
  let node = getNode(doc, id);
  for (let step = 0; node && node.parentId !== null && step < 1000; step++) node = getNode(doc, node.parentId);
  return node?.id ?? id;
}

function setProps(state: OpState, instanceId: NodeId, props: Spec): void {
  const instance = getLayer(state.doc, instanceId);
  const componentId = instance?.type === 'FRAME' ? instance.componentId : null;
  const component = componentId ? getLayer(state.doc, componentId) : null;
  const owner = component?.type === 'FRAME' ? (component.componentProps.length ? component : (getLayer(state.doc, component.parentId) as LayerNode | undefined)) : null;
  const available = owner?.type === 'FRAME' ? owner.componentProps : [];
  for (const [name, value] of Object.entries(props)) {
    const prop = need(available.find((p) => p.id === name || p.name === name), `The component has no property "${name}". It has: ${available.map((p) => p.name).join(', ') || 'none'}.`);
    const v = prop.type === 'INSTANCE_SWAP' ? one(state, value, `props.${name}`) : prop.type === 'BOOLEAN' ? Boolean(value) : String(value);
    state.doc = setInstanceProp(state.doc, [instanceId], prop.id, v);
  }
}

export function updateLayers(state: OpState, updates: unknown): number {
  if (!Array.isArray(updates) || updates.length === 0) throw new ToolError('"updates" must be a list of at least one change, each with an "id".');
  for (const raw of updates) {
    if (!isPlainObject(raw)) throw new ToolError('Each update must be an object with an "id".');
    const node = layer(state, raw.id, 'id');
    if (raw.type !== undefined && raw.type !== node.type) throw new ToolError(`A layer's type can't be changed (${node.id} is a ${node.type}).`);
    const { variant, props, ...rest } = raw;
    if (isPlainObject(variant)) for (const [name, value] of Object.entries(variant)) state.doc = setInstanceVariant(state.doc, [node.id], name, String(value));
    if (isPlainObject(props)) setProps(state, node.id, props);
    state.doc = patchNode(state.doc, node.id, patchFrom(rest, node.type, state.ctx, getLayer(state.doc, node.id) as LayerNode));
  }
  return updates.length;
}

// ------------------------------------------------------------ operations

const STYLE_REFS = ['fills', 'strokes', 'text', 'effects', 'grids'] as const;

export const OPERATIONS: Record<string, OpInfo> = {
  // Layers
  add: {
    summary: 'Adds layers (a nested tree) to a page or frame.',
    args: '{parent, layers, index?}',
    run: (s, a) => addTree(s, one(s, a.parent ?? a.parentId, 'parent'), a.layers, typeof a.index === 'number' ? a.index : undefined),
  },
  update: { summary: 'Changes layers: any property, friendly or by its schema name.', args: '{updates: [{id, ...properties}]}', run: (s, a) => ({ changed: updateLayers(s, a.updates) }) },
  delete: {
    summary: 'Deletes layers and what is inside them.',
    args: '{ids}',
    run: (s, a) => {
      s.doc = deleteNodes(s.doc, ids(s, a.ids));
      return { deleted: (a.ids as unknown[]).length };
    },
  },
  duplicate: {
    summary: 'Duplicates layers next to themselves. Returns the copies.',
    args: '{ids, as?}',
    run: (s, a) => {
      const out = duplicateNodes(s.doc, ids(s, a.ids));
      s.doc = out.doc;
      if (typeof a.as === 'string' && out.ids[0]) s.ctx.refs.set(a.as, out.ids[0]);
      return { ids: out.ids };
    },
  },
  move: {
    summary: 'Moves layers into another frame (or page), at an index (0 = bottom).',
    args: '{ids, parent, index?}',
    run: (s, a) => {
      s.doc = reparentNodes(s.doc, ids(s, a.ids), one(s, a.parent, 'parent'), typeof a.index === 'number' ? a.index : undefined);
      return { moved: true };
    },
  },
  reorder: {
    summary: 'Brings layers to the front or back, or one step forward or backward.',
    args: '{ids, to: "front"|"back"|"forward"|"backward"}',
    run: (s, a) => {
      s.doc = reorderNodes(s.doc, ids(s, a.ids), need(['front', 'back', 'forward', 'backward'].find((m) => m === a.to) as 'front', '"to" must be front, back, forward or backward.'));
      return {};
    },
  },
  group: {
    summary: 'Groups layers.',
    args: '{ids, name?, as?}',
    run: (s, a) => {
      const out = need(groupNodes(s.doc, ids(s, a.ids)), 'Those layers could not be grouped.');
      s.doc = out.doc;
      if (typeof a.name === 'string') s.doc = patchNode(s.doc, out.id, { name: a.name });
      return { id: remember(s, a, out.id) };
    },
  },
  ungroup: {
    summary: 'Ungroups groups (and frames used as groups).',
    args: '{ids}',
    run: (s, a) => {
      const out = ungroupNodes(s.doc, ids(s, a.ids));
      s.doc = out.doc;
      return { ids: out.ids };
    },
  },
  boolean: {
    summary: 'Combines shapes: UNION, SUBTRACT, INTERSECT or EXCLUDE.',
    args: '{ids, operation, as?}',
    run: (s, a) => {
      const out = need(booleanNodes(s.doc, ids(s, a.ids), oneOf(a, 'operation', ['UNION', 'SUBTRACT', 'INTERSECT', 'EXCLUDE'] as const) ?? 'UNION'), 'A boolean needs at least two shapes.');
      s.doc = out.doc;
      return { id: remember(s, a, out.id) };
    },
  },
  flatten: {
    summary: 'Turns layers into one vector.',
    args: '{ids, as?}',
    run: (s, a) => {
      const out = need(flattenNodes(s.doc, ids(s, a.ids)), 'Those layers could not be flattened.');
      s.doc = out.doc;
      return { id: remember(s, a, out.id) };
    },
  },
  outline_stroke: {
    summary: 'Turns strokes into filled shapes.',
    args: '{ids}',
    run: (s, a) => {
      const out = need(outlineStrokes(s.doc, ids(s, a.ids)), 'Those layers have no strokes to outline.');
      s.doc = out.doc;
      return { ids: out.ids };
    },
  },
  align: {
    summary: 'Aligns layers to each other (or a single layer to its parent).',
    args: '{ids, to: left|centerX|right|top|centerY|bottom}',
    run: (s, a) => {
      s.doc = alignNodes(s.doc, ids(s, a.ids), need(['left', 'centerX', 'right', 'top', 'centerY', 'bottom'].find((m) => m === a.to) as 'left', '"to" must be left, centerX, right, top, centerY or bottom.'));
      return {};
    },
  },
  distribute: {
    summary: 'Spaces three or more layers evenly.',
    args: '{ids, axis: horizontal|vertical}',
    run: (s, a) => {
      s.doc = distributeNodes(s.doc, ids(s, a.ids), a.axis === 'vertical' ? 'vertical' : 'horizontal');
      return {};
    },
  },
  flip: {
    summary: 'Flips layers.',
    args: '{ids, axis: horizontal|vertical}',
    run: (s, a) => {
      s.doc = flipNodes(s.doc, ids(s, a.ids), a.axis === 'vertical' ? 'vertical' : 'horizontal');
      return {};
    },
  },
  wrap_in_auto_layout: {
    summary: 'Puts layers in a new auto-layout frame (as Shift+A does).',
    args: '{ids, as?}',
    run: (s, a) => {
      const out = need(addAutoLayout(s.doc, ids(s, a.ids)), 'Those layers could not be put in auto layout.');
      s.doc = out.doc;
      return { id: remember(s, a, out.id) };
    },
  },
  import_svg: {
    summary: 'Places SVG markup as editable layers in a frame.',
    args: '{parent, svg, x?, y?, name?, as?}',
    run: (s, a) => {
      const imported = readSvg(str(a, 'svg'), s.measurer);
      const out = placeSvg(s.doc, one(s, a.parent, 'parent'), imported, typeof a.name === 'string' ? a.name : 'SVG', { x: Number(a.x ?? 0), y: Number(a.y ?? 0) });
      s.doc = out.doc;
      return { id: remember(s, a, out.id), warnings: imported.warnings };
    },
  },

  // Pages
  add_page: {
    summary: 'Adds a page.',
    args: '{name?, as?}',
    run: (s, a) => {
      const out = addPage(s.doc, typeof a.name === 'string' ? a.name : undefined);
      s.doc = out.doc;
      s.page = out.id;
      return { id: remember(s, a, out.id) };
    },
  },
  rename_page: {
    summary: 'Renames a page, or sets its background colour.',
    args: '{page, name?, background?}',
    run: (s, a) => {
      const id = one(s, a.page, 'page');
      if (typeof a.name === 'string') s.doc = patchNode(s.doc, id, { name: a.name });
      if (a.background !== undefined) s.doc = patchNode(s.doc, id, { backgroundColor: parseColor(a.background).color });
      return {};
    },
  },
  delete_page: {
    summary: 'Deletes a page (a file keeps at least one).',
    args: '{page}',
    run: (s, a) => {
      if (getPages(s.doc).length < 2) throw new ToolError('A file keeps at least one page.');
      s.doc = deletePage(s.doc, one(s, a.page, 'page'));
      return {};
    },
  },
  duplicate_page: {
    summary: 'Duplicates a page.',
    args: '{page, as?}',
    run: (s, a) => {
      const out = need(duplicatePage(s.doc, one(s, a.page, 'page')), 'That page could not be duplicated.');
      s.doc = out.doc;
      return { id: remember(s, a, out.id) };
    },
  },
  move_page: {
    summary: 'Moves a page to an index.',
    args: '{page, index}',
    run: (s, a) => {
      s.doc = movePage(s.doc, one(s, a.page, 'page'), Number(a.index));
      return {};
    },
  },
  show_page: { summary: 'Shows a page in the app afterwards.', args: '{page}', run: (s, a) => ((s.page = one(s, a.page, 'page')), {}) },
  select: { summary: 'Selects layers in the app afterwards.', args: '{ids}', run: (s, a) => ((s.select = ids(s, a.ids)), {}) },

  // Components
  create_component: {
    summary: 'Makes a layer (or layers, wrapped) a component.',
    args: '{ids, name?, description?, as?}',
    run: (s, a) => {
      const out = need(createComponent(s.doc, ids(s, a.ids)), 'Those layers could not be made a component.');
      s.doc = out.doc;
      if (typeof a.name === 'string') s.doc = patchNode(s.doc, out.id, { name: a.name });
      if (typeof a.description === 'string') s.doc = patchNode(s.doc, out.id, { description: a.description });
      return { id: remember(s, a, out.id) };
    },
  },
  create_component_set: {
    summary: 'Combines components into a set of variants. Name them "Size=Large, State=Hover" to set their variant values.',
    args: '{ids, name?, as?}',
    run: (s, a) => {
      const out = need(createComponentSet(s.doc, ids(s, a.ids)), 'A component set needs components.');
      s.doc = out.doc;
      if (typeof a.name === 'string') s.doc = patchNode(s.doc, out.id, { name: a.name });
      return { id: remember(s, a, out.id) };
    },
  },
  add_variant: {
    summary: 'Adds a variant to a component set.',
    args: '{set, values?: {Property: value}, as?}',
    run: (s, a) => {
      const out = need(addVariant(s.doc, one(s, a.set, 'set')), 'That is not a component set.');
      s.doc = out.doc;
      if (isPlainObject(a.values)) for (const [name, value] of Object.entries(a.values)) s.doc = setVariantValue(s.doc, out.id, name, String(value));
      return { id: remember(s, a, out.id) };
    },
  },
  add_variant_property: {
    summary: 'Adds a variant property to a component set.',
    args: '{set, name}',
    run: (s, a) => ((s.doc = addVariantProperty(s.doc, one(s, a.set, 'set'), typeof a.name === 'string' ? a.name : undefined)), {}),
  },
  set_variant_value: {
    summary: "Sets a component's value for a variant property of its set.",
    args: '{component, name, value}',
    run: (s, a) => ((s.doc = setVariantValue(s.doc, one(s, a.component, 'component'), str(a, 'name'), String(a.value))), {}),
  },
  add_component_property: {
    summary: 'Adds a BOOLEAN, TEXT or INSTANCE_SWAP property to a component (or set), and binds it to layers inside.',
    args: '{component, type, name, bind?: [layer ids]}',
    run: (s, a) => {
      const owner = one(s, a.component, 'component');
      const type = oneOf(a, 'type', ['BOOLEAN', 'TEXT', 'INSTANCE_SWAP'] as const) ?? 'TEXT';
      const out = need(addComponentProp(s.doc, owner, type, typeof a.name === 'string' ? a.name : undefined), 'That is not a component or component set.');
      s.doc = out.doc;
      if (a.bind !== undefined) for (const id of ids(s, a.bind, 'bind')) s.doc = bindProp(s.doc, id, type, out.id);
      return { id: out.id };
    },
  },
  create_instance: {
    summary: 'Places an instance of a component.',
    args: '{component, parent, x?, y?, variant?, props?, as?}',
    run: (s, a) => {
      const out = need(createInstance(s.doc, one(s, a.component, 'component'), { parentId: one(s, a.parent, 'parent'), at: { x: Number(a.x ?? 0), y: Number(a.y ?? 0) } }), 'That is not a component, or the instance would be inside its own component.');
      s.doc = out.doc;
      if (isPlainObject(a.variant)) for (const [name, value] of Object.entries(a.variant)) s.doc = setInstanceVariant(s.doc, [out.id], name, String(value));
      if (isPlainObject(a.props)) setProps(s, out.id, a.props);
      s.select.push(out.id);
      return { id: remember(s, a, out.id) };
    },
  },
  set_instance: {
    summary: "Sets instances' variant values and component properties.",
    args: '{ids, variant?, props?}',
    run: (s, a) => {
      for (const id of ids(s, a.ids)) {
        if (isPlainObject(a.variant)) for (const [name, value] of Object.entries(a.variant)) s.doc = setInstanceVariant(s.doc, [id], name, String(value));
        if (isPlainObject(a.props)) setProps(s, id, a.props);
      }
      return {};
    },
  },
  swap_instance: { summary: 'Swaps instances to another component.', args: '{ids, component}', run: (s, a) => ((s.doc = swapInstances(s.doc, ids(s, a.ids), one(s, a.component, 'component'))), {}) },
  reset_instance: { summary: 'Removes all overrides of instances.', args: '{ids}', run: (s, a) => ((s.doc = resetInstances(s.doc, ids(s, a.ids))), {}) },
  detach_instance: { summary: 'Detaches instances into plain frames.', args: '{ids}', run: (s, a) => ((s.doc = detachInstances(s.doc, ids(s, a.ids))), {}) },

  // Variables
  create_collection: {
    summary: 'Creates a variable collection, with modes (e.g. ["Light", "Dark"]).',
    args: '{name, modes?, as?}',
    run: (s, a) => {
      const out = createCollection(s.doc, typeof a.name === 'string' ? a.name : undefined);
      s.doc = out.doc;
      if (Array.isArray(a.modes) && a.modes.length) {
        const first = listCollections(s.doc).find((c) => c.id === out.id)!.modes[0]!;
        s.doc = renameMode(s.doc, out.id, first.id, String(a.modes[0]));
        for (const name of a.modes.slice(1)) s.doc = need(addMode(s.doc, out.id, String(name)), 'A mode could not be added.').doc;
      }
      return { id: remember(s, a, out.id), modes: listCollections(s.doc).find((c) => c.id === out.id)!.modes };
    },
  },
  add_mode: {
    summary: 'Adds a mode to a collection.',
    args: '{collection, name}',
    run: (s, a) => {
      const out = need(addMode(s.doc, collection(s, a.collection), typeof a.name === 'string' ? a.name : undefined), 'The mode could not be added.');
      s.doc = out.doc;
      return { id: out.id };
    },
  },
  create_variable: {
    summary: 'Creates a variable (COLOR, FLOAT, STRING or BOOLEAN). "values" by mode name, or "value" for every mode. A value can be {"alias": "<variable>"}.',
    args: '{collection, type, name, value?, values?, description?, scopes?, as?}',
    run: (s, a) => {
      const coll = collection(s, a.collection);
      const type = oneOf(a, 'type', ['COLOR', 'FLOAT', 'STRING', 'BOOLEAN'] as const) ?? 'COLOR';
      const out = need(createVariable(s.doc, coll, type, typeof a.name === 'string' ? a.name : undefined, a.value === undefined ? undefined : variableValue(type, a.value, s)), 'The variable could not be created.');
      s.doc = out.doc;
      const modes = listCollections(s.doc).find((c) => c.id === coll)!.modes;
      if (a.value !== undefined) for (const m of modes) s.doc = setVariableValue(s.doc, out.id, m.id, variableValue(type, a.value, s));
      if (isPlainObject(a.values)) for (const [m, v] of Object.entries(a.values)) s.doc = setVariableValue(s.doc, out.id, mode(s, coll, m), variableValue(type, v, s));
      const change: Record<string, unknown> = {};
      if (typeof a.description === 'string') change.description = a.description;
      if (Array.isArray(a.scopes)) change.scopes = a.scopes.map(String);
      if (Object.keys(change).length) s.doc = updateVariable(s.doc, out.id, change);
      return { id: remember(s, a, out.id) };
    },
  },
  set_variable: {
    summary: "Sets a variable's value in a mode (or all modes), or renames it.",
    args: '{variable, mode?, value?, name?, description?, scopes?}',
    run: (s, a) => {
      const id = variable(s, a.variable);
      const v = listVariables(s.doc).find((x) => x.id === id)!;
      if (a.value !== undefined) {
        const modes = a.mode === undefined ? listCollections(s.doc).find((c) => c.id === v.collectionId)!.modes.map((m) => m.id) : [mode(s, v.collectionId, a.mode)];
        for (const m of modes) s.doc = setVariableValue(s.doc, id, m, variableValue(v.type, a.value, s));
      }
      const change: Record<string, unknown> = {};
      for (const key of ['name', 'description'] as const) if (typeof a[key] === 'string') change[key] = a[key];
      if (Array.isArray(a.scopes)) change.scopes = a.scopes.map(String);
      if (Object.keys(change).length) s.doc = updateVariable(s.doc, id, change);
      return {};
    },
  },
  delete_variable: { summary: 'Deletes a variable.', args: '{variable}', run: (s, a) => ((s.doc = deleteVariable(s.doc, variable(s, a.variable))), {}) },
  bind_variable: {
    summary: 'Binds a property of layers to a variable: fills, strokes, opacity, width, height, cornerRadius, itemSpacing, padding*, characters, visible, fontSize... (null unbinds).',
    args: '{ids, property, variable}',
    run: (s, a) => ((s.doc = bindVariable(s.doc, ids(s, a.ids), str(a, 'property'), a.variable === null ? null : variable(s, a.variable))), {}),
  },
  set_mode: {
    summary: 'Shows a layer (and what is in it) in a mode of a collection, e.g. Dark.',
    args: '{id, collection, mode}',
    run: (s, a) => {
      const coll = collection(s, a.collection);
      s.doc = setVariableMode(s.doc, one(s, a.id), coll, a.mode === null ? null : mode(s, coll, a.mode));
      return {};
    },
  },

  // Styles
  create_style: {
    summary: "Saves a layer's fills, strokes, text, effects or grids as a style (and applies it to the layer).",
    args: '{from, kind: fills|strokes|text|effects|grids, name, description?, as?}',
    run: (s, a) => {
      const kind = need(STYLE_REFS.find((r) => r === a.kind), `"kind" must be one of ${STYLE_REFS.join(', ')}.`) as keyof StyleRefs;
      const out = need(createStyle(s.doc, layer(s, a.from, 'from').id, kind, typeof a.name === 'string' ? a.name : undefined), `That layer has no ${kind} to make a style of.`);
      s.doc = out.doc;
      if (typeof a.description === 'string') s.doc = updateStyle(s.doc, out.id, { description: a.description });
      return { id: remember(s, a, out.id) };
    },
  },
  apply_style: {
    summary: 'Applies a style to layers (null removes it).',
    args: '{ids, kind, style}',
    run: (s, a) => {
      const kind = need(STYLE_REFS.find((r) => r === a.kind), `"kind" must be one of ${STYLE_REFS.join(', ')}.`) as keyof StyleRefs;
      s.doc = applyStyle(s.doc, ids(s, a.ids), kind, a.style === null ? null : style(s, a.style));
      return {};
    },
  },
  update_style: {
    summary: "Changes a style: name, description, paints, effects, text values; every layer using it follows.",
    args: '{style, name?, description?, paints?, effects?, text?}',
    run: (s, a) => {
      const id = style(s, a.style);
      const current = listStyles(s.doc).find((x) => x.id === id)!;
      const change: Record<string, unknown> = {};
      for (const key of ['name', 'description'] as const) if (typeof a[key] === 'string') change[key] = a[key];
      if (a.paints !== undefined) change.paints = paintsFrom(a.paints, s.ctx, 'paints');
      if (a.effects !== undefined) change.effects = effectsFrom(a.effects, 'effects');
      if (a.text !== undefined) change.text = shapeLike(current.text, a.text, 'text');
      s.doc = updateStyle(s.doc, id, change);
      return {};
    },
  },
  delete_style: { summary: 'Deletes a style (layers keep its look).', args: '{style}', run: (s, a) => ((s.doc = deleteStyle(s.doc, style(s, a.style))), {}) },

  // Prototyping
  add_interaction: {
    summary: 'Adds an interaction: a trigger (ON_CLICK, ON_DRAG, MOUSE_ENTER, MOUSE_LEAVE, ON_PRESS, MOUSE_UP, AFTER_DELAY, ON_KEY) and actions (NAVIGATE, OPEN_OVERLAY, SWAP_OVERLAY, CLOSE_OVERLAY, SCROLL_TO, BACK, CHANGE_TO, SET_VARIABLE, CONDITIONAL, INPUT, OPEN_LINK) with transitions.',
    args: '{id, trigger: {type, delay?, key?}, actions: [{type, destination?, transition?: {type, duration, easing, direction}, variable?, expression?, url?, then?, otherwise?}]}',
    run: (s, a) => {
      const t = isPlainObject(a.trigger) ? a.trigger : { type: a.trigger ?? 'ON_CLICK' };
      const type = oneOf(t, 'type', ['ON_CLICK', 'ON_DRAG', 'MOUSE_ENTER', 'ON_PRESS', 'AFTER_DELAY', 'ON_KEY', 'MOUSE_LEAVE', 'MOUSE_UP'] as const) ?? 'ON_CLICK';
      const trigger = newTrigger(type, { ...(typeof t.delay === 'number' ? { delay: t.delay } : {}), ...(typeof t.key === 'string' ? { key: normalizeKeyCombo(t.key) } : {}) });
      const actions = (Array.isArray(a.actions) ? a.actions : [a.action ?? a.actions]).map((x) => actionFrom(s, x));
      const out = need(addReaction(s.doc, layer(s, a.id).id, trigger, actions), 'The interaction could not be added.');
      s.doc = out.doc;
      return { id: out.id };
    },
  },
  connect: {
    summary: 'Links a layer to a frame: on click, navigate (the quick way).',
    args: '{from, to}',
    run: (s, a) => {
      const out = need(connect(s.doc, one(s, a.from, 'from'), one(s, a.to, 'to')), 'Those could not be connected.');
      s.doc = out.doc;
      return { id: out.id };
    },
  },
  remove_interaction: { summary: 'Removes an interaction.', args: '{id, interaction}', run: (s, a) => ((s.doc = removeReaction(s.doc, one(s, a.id), str(a, 'interaction'))), {}) },
  add_flow: {
    summary: 'Starts a named prototype flow at a top-level frame.',
    args: '{frame, name}',
    run: (s, a) => {
      const out = need(addFlow(s.doc, one(s, a.frame, 'frame'), typeof a.name === 'string' ? a.name : undefined), 'Flows start at a top-level frame.');
      s.doc = out.doc;
      return { id: out.id };
    },
  },

  // Handoff
  set_dev_status: {
    summary: 'Marks layers ready for development, completed, or neither.',
    args: '{ids, status: NONE|READY|COMPLETED}',
    run: (s, a) => ((s.doc = setDevStatus(s.doc, ids(s, a.ids), oneOf(a, 'status', ['NONE', 'READY', 'COMPLETED'] as const) ?? 'READY')), {}),
  },
  annotate: {
    summary: 'Adds a note for developers to a layer.',
    args: '{id, text}',
    run: (s, a) => {
      const out = need(addAnnotation(s.doc, layer(s, a.id).id, str(a, 'text')), 'The note could not be added.');
      s.doc = out.doc;
      return { id: out.id };
    },
  },
  add_link: {
    summary: 'Adds a link for developers (docs, a ticket, code) to a layer.',
    args: '{id, name, url}',
    run: (s, a) => {
      const out = need(addDevResource(s.doc, layer(s, a.id).id, str(a, 'name'), str(a, 'url')), 'That address is not an http(s) link.');
      s.doc = out.doc;
      return { id: out.id };
    },
  },
  code_connect: {
    summary: "Sets a component's code: its name in code, where it lives, and a snippet with {Property} placeholders.",
    args: '{component, name, source, snippet}',
    run: (s, a) => ((s.doc = setCodeConnect(s.doc, one(s, a.component, 'component'), { component: str(a, 'name'), source: str(a, 'source', false), snippet: str(a, 'snippet') })), {}),
  },
  add_export: {
    summary: 'Adds an export setting to layers (PNG, JPG, SVG, PDF; scale, suffix).',
    args: '{ids, format?, scale?, suffix?}',
    run: (s, a) => {
      const setting = newExportSetting({
        ...(typeof a.format === 'string' ? { format: a.format.toUpperCase() as 'PNG' } : {}),
        ...(typeof a.scale === 'number' ? { constraint: { type: 'SCALE', value: a.scale } } : {}),
        ...(typeof a.suffix === 'string' ? { suffix: a.suffix } : {}),
      });
      s.doc = addExportSetting(s.doc, ids(s, a.ids), setting);
      return {};
    },
  },
};

/** For the agent: the operations and what they take. */
export function operationList(): { op: string; args: string; summary: string }[] {
  return Object.entries(OPERATIONS).map(([op, info]) => ({ op, args: info.args, summary: info.summary }));
}

/** What a page holds, for listing components. */
export function componentList(doc: Document): { id: string; name: string; set: string | null; variant: Record<string, string>; props: { name: string; type: string }[] }[] {
  return listComponents(doc).map((c) => {
    const parent = getLayer(doc, c.parentId);
    const owner = c.componentProps.length ? c : parent?.type === 'FRAME' && parent.kind === 'COMPONENT_SET' ? parent : c;
    return {
      id: c.id,
      name: c.name,
      set: parent?.type === 'FRAME' && parent.kind === 'COMPONENT_SET' ? parent.id : null,
      variant: { ...c.variantProps },
      props: owner.componentProps.map((p) => ({ name: p.name, type: p.type })),
    };
  });
}

export { getChildIds };
