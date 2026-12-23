import { codeOf } from '../code/codeLayer';
import { componentProps } from '../code/reactLayer';
import { idsOf, inOrderOf, inRuns, settle, touchedSince } from '../document/changes';
import { withInside } from '../scene/facts';
import { modeFitsCollection, variableValueIn } from './extended';
import { patchNodes } from '../document/mutate';
import {
  isLayer,
  type DesignNode,
  type Document,
  type LayerNode,
  type LayerPatch,
  type NodeId,
  type Style,
  type StyleRefs,
  type StyleType,
  type Variable,
  type VariableType,
  type VariableValue,
} from '../document/schema';
import { setLayerBox } from '../ops/transform';
import { changes, readPath as read, typesFor, writePath as write, type Resolved } from './paths';

/**
 * Styles and variables: what a design system is made of. A style is a named
 * set of paints, type settings, effects or layout grids; a variable is a
 * named colour, number, string or switch that can have a different value in
 * each mode of its collection (light and dark, say) and can stand for
 * another variable. A layer refers to a style (`styleRefs`) or binds one of
 * its properties to a variable (`boundVariables`).
 *
 * As with layouts and instances, what a layer then looks like is stored in
 * its ordinary properties: `applyTokens` writes the style's or the variable's
 * value into every layer that uses it, after every change, so that changing
 * a token changes everything bound to it in the same step and nothing else
 * in the application needs to know about tokens.
 */

type Props = Record<string, unknown>;
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The properties of a text layer that a text style sets. */
export const TEXT_STYLE_KEYS = ['fontFamily', 'fontSize', 'fontWeight', 'italic', 'lineHeight', 'letterSpacing', 'textDecoration', 'textCase', 'paragraphSpacing'] as const;

/** For each way a layer can refer to a style: the type of style, and the properties of the layer it sets. */
export const STYLE_TARGETS: Record<keyof StyleRefs, { type: StyleType; keys: readonly string[] }> = {
  fills: { type: 'PAINT', keys: ['fills'] },
  strokes: { type: 'PAINT', keys: ['strokes'] },
  text: { type: 'TEXT', keys: TEXT_STYLE_KEYS },
  effects: { type: 'EFFECT', keys: ['effects'] },
  grids: { type: 'GRID', keys: ['layoutGrids'] },
};

/** What a style gives the layer properties it sets, with the parts bound to variables resolved in the mode of the layer. */
export function styleValues(style: Style, ref: keyof StyleRefs, doc?: Document, nodeId?: NodeId): Props {
  const values = staticStyleValues(style, ref);
  if (!doc || nodeId === undefined || !style.boundVariables) return values;
  return resolveStyleBindings(doc, style, ref, values, nodeId);
}

/** A style path ("paints.0", "text.fontSize") as a binding key of the layer property it sets for a kind of reference. */
export function styleKeyToLayerKey(path: string, ref: keyof StyleRefs): string | null {
  const [head, ...rest] = path.split('.');
  if (head === 'paints' && (ref === 'fills' || ref === 'strokes')) return [ref, ...rest].join('.');
  if (head === 'effects' && ref === 'effects') return path;
  if (head === 'grids' && ref === 'grids') return ['layoutGrids', ...rest].join('.');
  if (head === 'text' && ref === 'text' && rest.length === 1) return rest[0] as string;
  return null;
}

function resolveStyleBindings(doc: Document, style: Style, ref: keyof StyleRefs, values: Props, nodeId: NodeId): Props {
  // The style's values on a stand-in layer, so the same writers as for layers apply.
  let stand = { type: ref === 'text' ? 'TEXT' : 'FRAME', fills: [], strokes: [], effects: [], layoutGrids: [], ...values } as unknown as LayerNode;
  for (const path in style.boundVariables) {
    const key = styleKeyToLayerKey(path, ref);
    const variableId = style.boundVariables[path] as string;
    const variable = doc.variables[variableId];
    if (!key || !variable || !typesFor(key).includes(variable.type)) continue;
    const value = resolveVariable(doc, variableId, nodeId);
    if (value === null) continue;
    const change = write(stand, key, value);
    if (change) stand = { ...stand, ...change } as LayerNode;
  }
  const out: Props = {};
  for (const key in values) out[key] = (stand as unknown as Props)[key];
  return out;
}

function staticStyleValues(style: Style, ref: keyof StyleRefs): Props {
  if (ref === 'fills') return { fills: style.paints };
  if (ref === 'strokes') return { strokes: style.paints };
  if (ref === 'effects') return { effects: style.effects };
  if (ref === 'grids') return { layoutGrids: style.grids };
  // A style made before it had space between paragraphs gives none.
  return { ...style.text, paragraphSpacing: style.text.paragraphSpacing ?? 0 };
}

/** Whether a kind of style can be used on a layer: text styles are for text, grid styles for frames. */
export function styleFits(node: LayerNode, ref: keyof StyleRefs): boolean {
  if (ref === 'text') return node.type === 'TEXT';
  if (ref === 'grids') return node.type === 'FRAME';
  if (ref === 'fills') return node.type !== 'GROUP' && node.type !== 'LINE';
  return node.type !== 'GROUP';
}

/** A property of a layer that a variable can be bound to: its name, the type of variable, and what kind of thing it is. */
export interface Bindable {
  key: string;
  label: string;
  type: VariableType;
  /** The scope a variable must allow to be offered for this property. */
  scope: VariableScope;
  /** The same in Figma's finer scopes, which a variable may use instead. */
  figmaScope: FigmaScope;
}

export type VariableScope = 'FILL' | 'STROKE' | 'SIZE' | 'GAP' | 'RADIUS' | 'OPACITY' | 'TEXT' | 'VISIBILITY' | 'EFFECT';
export const VARIABLE_SCOPES: readonly VariableScope[] = ['FILL', 'STROKE', 'SIZE', 'GAP', 'RADIUS', 'OPACITY', 'TEXT', 'VISIBILITY', 'EFFECT'];

/** Figma's full list of variable scopes (Plugin API `VariableScope`); a variable may use these as well as Evora's coarse ones. */
export const FIGMA_SCOPES = [
  'ALL_SCOPES',
  'TEXT_CONTENT',
  'CORNER_RADIUS',
  'WIDTH_HEIGHT',
  'GAP',
  'ALL_FILLS',
  'FRAME_FILL',
  'SHAPE_FILL',
  'TEXT_FILL',
  'STROKE_COLOR',
  'STROKE_FLOAT',
  'EFFECT_FLOAT',
  'EFFECT_COLOR',
  'OPACITY',
  'FONT_FAMILY',
  'FONT_STYLE',
  'FONT_WEIGHT',
  'FONT_SIZE',
  'LINE_HEIGHT',
  'LETTER_SPACING',
  'PARAGRAPH_SPACING',
  'PARAGRAPH_INDENT',
  'FONT_VARIATIONS',
] as const;
export type FigmaScope = (typeof FIGMA_SCOPES)[number] | 'VISIBILITY';

/** Whether a variable with these scopes is offered for a property. */
export function scopeAllows(scopes: readonly string[], bindable: Pick<Bindable, 'scope' | 'figmaScope'>): boolean {
  if (scopes.length === 0 || scopes.includes('ALL_SCOPES')) return true;
  if (scopes.includes(bindable.scope) || scopes.includes(bindable.figmaScope)) return true;
  return scopes.includes('ALL_FILLS') && (bindable.figmaScope === 'FRAME_FILL' || bindable.figmaScope === 'SHAPE_FILL' || bindable.figmaScope === 'TEXT_FILL');
}

/** The properties of a layer that can be bound to a variable, as the layer is now. */
export function bindableKeys(node: LayerNode): Bindable[] {
  const out: Bindable[] = [];
  const push = (key: string, label: string, type: VariableType, scope: VariableScope, figmaScope: FigmaScope): void => {
    out.push({ key, label, type, scope, figmaScope });
  };
  const fillScope: FigmaScope = node.type === 'TEXT' ? 'TEXT_FILL' : node.type === 'FRAME' ? 'FRAME_FILL' : 'SHAPE_FILL';
  for (const [prop, word] of [
    ['fills', 'Fill'],
    ['strokes', 'Stroke'],
  ] as const) {
    const paints = node[prop];
    const scope: VariableScope = prop === 'fills' ? 'FILL' : 'STROKE';
    const figma: FigmaScope = prop === 'fills' ? fillScope : 'STROKE_COLOR';
    paints.forEach((paint, index) => {
      const name = paints.length > 1 ? `${word} ${index + 1}` : word;
      if (paint.type === 'SOLID') push(`${prop}.${index}`, `${name} colour`, 'COLOR', scope, figma);
      if ('stops' in paint) paint.stops.forEach((_, stop) => push(`${prop}.${index}.stops.${stop}`, `${name} stop ${stop + 1} colour`, 'COLOR', scope, figma));
      push(`${prop}.${index}.opacity`, `${name} opacity`, 'FLOAT', 'OPACITY', 'OPACITY');
    });
  }
  push('width', 'Width', 'FLOAT', 'SIZE', 'WIDTH_HEIGHT');
  if (node.type !== 'LINE') push('height', 'Height', 'FLOAT', 'SIZE', 'WIDTH_HEIGHT');
  for (const key of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight']) push(key, key.replace(/^(min|max)(\w+)/, (_, a: string, b: string) => `${a === 'min' ? 'Minimum' : 'Maximum'} ${b.toLowerCase()}`), 'FLOAT', 'SIZE', 'WIDTH_HEIGHT');
  push('opacity', 'Opacity', 'FLOAT', 'OPACITY', 'OPACITY');
  push('visible', 'Visible', 'BOOLEAN', 'VISIBILITY', 'VISIBILITY');
  if (node.type !== 'GROUP') push('strokeWeight', 'Stroke weight', 'FLOAT', 'STROKE', 'STROKE_FLOAT');
  if (node.type === 'FRAME' || node.type === 'RECTANGLE') {
    push('cornerRadius', 'Corner radius', 'FLOAT', 'RADIUS', 'CORNER_RADIUS');
    ['Top left', 'Top right', 'Bottom right', 'Bottom left'].forEach((name, i) => push(`cornerRadii.${i}`, `${name} radius`, 'FLOAT', 'RADIUS', 'CORNER_RADIUS'));
    for (const side of ['top', 'right', 'bottom', 'left']) push(`strokeSides.${side}`, `Stroke ${side}`, 'FLOAT', 'STROKE', 'STROKE_FLOAT');
  }
  node.effects.forEach((effect, index) => {
    const name = node.effects.length > 1 ? `Effect ${index + 1}` : 'Effect';
    if ('color' in effect) push(`effects.${index}.color`, `${name} colour`, 'COLOR', 'EFFECT', 'EFFECT_COLOR');
    if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') {
      push(`effects.${index}.offsetX`, `${name} X`, 'FLOAT', 'EFFECT', 'EFFECT_FLOAT');
      push(`effects.${index}.offsetY`, `${name} Y`, 'FLOAT', 'EFFECT', 'EFFECT_FLOAT');
      push(`effects.${index}.spread`, `${name} spread`, 'FLOAT', 'EFFECT', 'EFFECT_FLOAT');
    }
    if ('radius' in effect || 'blur' in effect) push(`effects.${index}.radius`, `${name} blur`, 'FLOAT', 'EFFECT', 'EFFECT_FLOAT');
  });
  if (node.type === 'RECTANGLE' && node.code?.react) {
    const types = { string: 'STRING', choice: 'STRING', number: 'FLOAT', boolean: 'BOOLEAN', color: 'COLOR' } as const;
    const scopes = { string: 'TEXT', choice: 'TEXT', number: 'SIZE', boolean: 'VISIBILITY', color: 'FILL' } as const;
    const figma = { TEXT: 'TEXT_CONTENT', SIZE: 'WIDTH_HEIGHT', VISIBILITY: 'VISIBILITY', FILL: 'SHAPE_FILL' } as const;
    for (const prop of componentProps(codeOf(node))) push(`codeProps.${prop.name}`, `Prop ${prop.name}`, types[prop.kind], scopes[prop.kind], figma[scopes[prop.kind]]);
  }
  if (node.type === 'FRAME') {
    node.layoutGrids.forEach((grid, index) => {
      const name = node.layoutGrids.length > 1 ? `Grid ${index + 1}` : 'Grid';
      const fields = grid.pattern === 'GRID' ? ['size'] : ['count', 'gutter', 'offset', 'sectionSize'];
      for (const field of fields) push(`layoutGrids.${index}.${field}`, `${name} ${field === 'sectionSize' ? 'width' : field}`, 'FLOAT', 'GAP', 'GAP');
    });
  }
  if (node.type === 'FRAME' && node.layoutMode !== 'NONE') {
    push('itemSpacing', 'Spacing between items', 'FLOAT', 'GAP', 'GAP');
    if (node.layoutWrap === 'WRAP') push('counterAxisSpacing', 'Spacing between lines', 'FLOAT', 'GAP', 'GAP');
    for (const side of ['Left', 'Right', 'Top', 'Bottom']) push(`padding${side}`, `${side} padding`, 'FLOAT', 'GAP', 'GAP');
  }
  if (node.type === 'TEXT') {
    push('characters', 'Text', 'STRING', 'TEXT', 'TEXT_CONTENT');
    push('fontFamily', 'Font family', 'STRING', 'TEXT', 'FONT_FAMILY');
    push('fontSize', 'Font size', 'FLOAT', 'TEXT', 'FONT_SIZE');
    push('fontWeight', 'Font weight', 'FLOAT', 'TEXT', 'FONT_WEIGHT');
    push('italic', 'Italic', 'BOOLEAN', 'TEXT', 'FONT_STYLE');
    push('lineHeight', 'Line height', 'FLOAT', 'TEXT', 'LINE_HEIGHT');
    push('letterSpacing', 'Letter spacing', 'FLOAT', 'TEXT', 'LETTER_SPACING');
    push('paragraphSpacing', 'Paragraph spacing', 'FLOAT', 'TEXT', 'PARAGRAPH_SPACING');
  }
  return out;
}

/** The layer property a binding key writes to: "fills.0" writes into `fills`. */
function propOf(key: string): string {
  const dot = key.indexOf('.');
  return dot < 0 ? key : key.slice(0, dot);
}

/**
 * The properties of a layer that its styles and variables decide, given
 * its references. Whatever keeps a layer in step with something else (an
 * instance with its component) leaves these alone.
 */
export function tokenControlled(styleRefs: StyleRefs | undefined, boundVariables: Readonly<Record<string, string>> | undefined): Set<string> {
  const out = new Set<string>();
  for (const ref in styleRefs ?? {}) for (const key of STYLE_TARGETS[ref as keyof StyleRefs]?.keys ?? []) out.add(key);
  // (Of what a React component is given, each prop is for itself: see `mirroredCodeProps`.)
  for (const key in boundVariables ?? {}) if (propOf(key) !== 'codeProps') out.add(propOf(key));
  return out;
}

/**
 * The styles and bindings a layer of an instance takes from the component,
 * beside what the instance has changed: where the instance has its own value
 * for a property, the component's style or variable for it does not apply.
 */
export function refsBeside(
  styleRefs: StyleRefs,
  boundVariables: Readonly<Record<string, string>>,
  override: Readonly<Record<string, unknown>>,
): { styleRefs: StyleRefs; boundVariables: Record<string, string> } {
  const refs: StyleRefs = { ...styleRefs };
  const bound: Record<string, string> = { ...boundVariables };
  if (!('styleRefs' in override)) {
    for (const ref of Object.keys(refs) as (keyof StyleRefs)[]) if (STYLE_TARGETS[ref]?.keys.some((key) => key in override)) delete refs[ref];
  }
  if (!('boundVariables' in override)) {
    const own = (override.codeProps ?? {}) as Readonly<Record<string, unknown>>;
    for (const key in bound) if (propOf(key) === 'codeProps' ? Object.hasOwn(own, key.slice(10)) : propOf(key) in override) delete bound[key];
  }
  return { styleRefs: refs, boundVariables: bound };
}

/** The mode of a collection that applies to a node: the nearest one set on it or above it, or the collection's first. */
export function modeFor(doc: Document, nodeId: NodeId, collectionId: string): string | null {
  const collection = doc.variableCollections[collectionId];
  if (!collection || collection.modes.length === 0) return null;
  const seen = new Set<NodeId>();
  let current: NodeId | null = nodeId;
  while (current !== null && !seen.has(current)) {
    seen.add(current);
    const node: DesignNode | undefined = doc.nodes[current];
    if (!node) break;
    const chosen = node.variableModes[collectionId];
    if (chosen && (collection.modes.some((mode) => mode.id === chosen) || modeFitsCollection(doc, collectionId, chosen))) return chosen;
    current = node.parentId;
  }
  return (collection.modes[0] as { id: string }).id;
}

/**
 * The value of a variable for a node: its value in the mode that applies
 * there, following a variable that stands for another to the end. Null when
 * there is none (a variable that stands for itself, or for one that is gone).
 */
export function resolveVariable(doc: Document, variableId: string, nodeId: NodeId): Resolved | null {
  let variable: Variable | undefined = doc.variables[variableId];
  for (let step = 0; variable && step < 30; step++) {
    const mode = modeFor(doc, nodeId, variable.collectionId);
    const value: VariableValue | undefined = mode === null ? undefined : variableValueIn(doc, variable, mode);
    if (value === undefined) return null;
    if (typeof value === 'object' && value !== null && 'alias' in value) {
      const next: Variable | undefined = doc.variables[value.alias];
      // A variable stands only for one of its own type.
      if (!next || next.type !== variable.type) return null;
      variable = next;
      continue;
    }
    return value;
  }
  return null;
}


/**
 * The value of a variable in a named mode of its collection ("Dark"), or by
 * mode ID, whatever mode applies at the node: what `{name:Dark}` reads in an
 * expression. What it stands for is followed in the same mode when in the
 * same collection, otherwise in the mode that applies at the node.
 */
export function resolveVariableInMode(doc: Document, variableId: string, mode: string, nodeId: NodeId): Resolved | null {
  const variable = doc.variables[variableId];
  const collection = variable ? doc.variableCollections[variable.collectionId] : undefined;
  const chosen = collection?.modes.find((entry) => entry.id === mode) ?? collection?.modes.find((entry) => entry.name.toLowerCase() === mode.toLowerCase()) ?? (variable && modeFitsCollection(doc, variable.collectionId, mode) ? { id: mode } : undefined);
  if (!variable || !chosen) return null;
  const value = variableValueIn(doc, variable, chosen.id);
  if (value === undefined) return null;
  if (typeof value === 'object' && value !== null && 'alias' in value) {
    const next = doc.variables[value.alias];
    if (!next || next.type !== variable.type) return null;
    return next.collectionId === variable.collectionId ? resolveVariableInMode(doc, next.id, chosen.id, nodeId) : resolveVariable(doc, next.id, nodeId);
  }
  return value;
}

/** Splits "name:Mode" into the variable name and the mode, or null when there is no ":". */
export function splitModeReference(reference: string): { name: string; mode: string } | null {
  const at = reference.lastIndexOf(':');
  if (at <= 0 || at === reference.length - 1) return null;
  return { name: reference.slice(0, at).trim(), mode: reference.slice(at + 1).trim() };
}

/** The percentages a text keeps for its line height and letter spacing that a style's new values no longer agree with: the style decides. */
function percentagesGoing(now: Props, patch: Props): Props {
  const out: Props = {};
  const size = (patch.fontSize ?? now.fontSize) as number;
  for (const [key, percent] of [['lineHeight', 'lineHeightPercent'], ['letterSpacing', 'letterSpacingPercent']] as const) {
    if (now[percent] === undefined || !(key in patch)) continue;
    const value = patch[key];
    if (typeof value !== 'number' || Math.abs((size * (now[percent] as number)) / 100 - value) > 0.02) out[percent] = undefined;
  }
  return out;
}

/**
 * Writes the value of every style and variable into the layers that use it.
 * With `capture`, a layer whose styled or bound property was changed by the
 * last edit (`previous` is the document before it) is taken off the style or
 * variable instead: changing such a property by hand detaches it. A
 * reference to a style or variable that no longer exists, or that does not
 * fit, is dropped. Returns the same document when nothing needs doing.
 */
export function applyTokens(previous: Document, doc: Document, capture: boolean): Document {
  const basis = [doc.styles, doc.variables, doc.variableCollections];
  const { patches, sizes } = tokenChanges(previous, doc, capture, tokenUsers(PASS, doc, basis, usesTokens));
  let next = patchNodes(doc, patches);
  // A size goes through the operation that keeps what is in a layer in step with its box.
  for (const [id, size] of sizes) next = setLayerBox(next, id, size);
  settle(PASS, doc.nodes, next.nodes, basis);
  return next;
}

const usesTokens = (node: DesignNode): boolean => isLayer(node) && (hasKeys(node.styleRefs) || hasKeys(node.boundVariables));

/** Finds out ahead of the first edit which layers do not have the values of their styles and variables, pausing now and then (layout/ahead.ts). */
export function* tokensAhead(doc: Document): Generator<void, void> {
  const basis = [doc.styles, doc.variables, doc.variableCollections];
  if (touchedSince(PASS, doc.nodes, basis)) return;
  const owed: NodeId[] = [];
  for (const ids of inRuns(idsOf(doc.nodes))) {
    const { patches, sizes } = tokenChanges(doc, doc, false, ids.filter((id) => usesTokens(doc.nodes[id] as DesignNode)));
    owed.push(...Object.keys(patches), ...sizes.map(([id]) => id));
    yield;
  }
  settle(PASS, doc.nodes, doc.nodes, basis, [], owed);
}

/** What `applyTokens` changes about some of the layers that use styles and variables. */
function tokenChanges(previous: Document, doc: Document, capture: boolean, users: readonly NodeId[]): { patches: Record<NodeId, LayerPatch>; sizes: [NodeId, { width?: number; height?: number }][] } {
  const patches: Record<NodeId, LayerPatch> = {};
  const sizes: [NodeId, { width?: number; height?: number }][] = [];
  for (const id of users) {
    const node = doc.nodes[id] as LayerNode;
    const refs = Object.keys(node.styleRefs) as (keyof StyleRefs)[];
    const bound = Object.keys(node.boundVariables);
    const before = previous.nodes[id];
    const was = capture && isLayer(before) ? before : null;
    const patch: Props = {};
    const styleRefs: StyleRefs = { ...node.styleRefs };
    const boundVariables: Record<string, string> = { ...node.boundVariables };
    const styled = new Set<string>();

    for (const ref of refs) {
      const style = doc.styles[node.styleRefs[ref] as string];
      const target = STYLE_TARGETS[ref];
      if (!style || !target || style.type !== target.type || !styleFits(node, ref)) {
        delete styleRefs[ref];
        continue;
      }
      const values = styleValues(style, ref, doc, id);
      const now = node as unknown as Props;
      const differs = target.keys.some((key) => !same(now[key], values[key]));
      if (differs && was && was.styleRefs[ref] === node.styleRefs[ref] && same(previous.styles[style.id], style)) {
        const then = was as unknown as Props;
        // It was in step before the edit and the style has not changed: the edit changed the layer, which detaches it.
        if (target.keys.every((key) => same(then[key], values[key]))) {
          delete styleRefs[ref];
          continue;
        }
      }
      for (const key of target.keys) {
        styled.add(key);
        if (!same(now[key], values[key])) patch[key] = values[key];
      }
      if (ref === 'text') Object.assign(patch, percentagesGoing(now, patch));
    }

    for (const key of bound) {
      const variable = doc.variables[node.boundVariables[key] as string];
      if (!variable || !typesFor(key).includes(variable.type)) {
        delete boundVariables[key];
        continue;
      }
      // A style on the same property decides it; the binding waits.
      if (styled.has(propOf(key))) continue;
      // A size the layout decides is the layout's.
      if (key === 'width' && node.layoutSizingHorizontal !== 'FIXED') continue;
      if (key === 'height' && node.layoutSizingVertical !== 'FIXED') continue;
      const value = resolveVariable(doc, variable.id, id);
      if (value === null) continue;
      const merged = { ...node, ...(patch as LayerPatch) } as LayerNode;
      const change = write(merged, key, value);
      if (!change || !changes(merged, change)) continue;
      if (was && was.boundVariables[key] === node.boundVariables[key]) {
        const prior = resolveVariable(previous, variable.id, id);
        const then = prior === null ? null : write(was, key, prior);
        // In step before the edit, with a value that has not changed since: the edit changed the layer, which unbinds it.
        if (then && !changes(was, then) && same(prior, value) && !same(read(merged, key), read(was, key))) {
          delete boundVariables[key];
          continue;
        }
      }
      if (key === 'width' || key === 'height') sizes.push([id, change as { width?: number; height?: number }]);
      else Object.assign(patch, change);
    }

    if (!same(styleRefs, node.styleRefs)) patch.styleRefs = styleRefs;
    if (!same(boundVariables, node.boundVariables)) patch.boundVariables = boundVariables;
    if (Object.keys(patch).length > 0) patches[id] = patch as LayerPatch;
  }
  return { patches, sizes };
}

/** The name under which it is remembered that a document's layers have the values of their styles and variables. */
const PASS = 'tokens';

function hasKeys(of: object): boolean {
  for (const _ in of) return true;
  return false;
}

/**
 * The layers a pass that writes the values of styles and variables has to
 * look at: all that use any, or, when the pass held before and no style or
 * variable has changed since (`basis`), those that changed or are in
 * something whose modes may be others now.
 */
export function tokenUsers(pass: string, doc: Document, basis: readonly unknown[], uses: (node: DesignNode) => boolean): NodeId[] {
  const usesAny = (id: NodeId): boolean => {
    const node = doc.nodes[id];
    return node !== undefined && uses(node);
  };
  const touched = touchedSince(pass, doc.nodes, basis);
  if (!touched) return idsOf(doc.nodes).filter(usesAny);
  return inOrderOf(doc.nodes, [...withInside(doc, touched)].filter(usesAny));
}
