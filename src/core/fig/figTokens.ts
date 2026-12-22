import type { Document, LayerNode, LayoutGrid, Paint, Effect, Variable, VariableValue } from '../document/schema';
import { isEasing } from '../tokens/paths';
import { figBindingFields, figConsumption, figInnerBindingsOut, isInnerBinding } from './figBindings';
import { FIG_SCHEMA } from './figSchema';
import { figEasingOut } from './figMotion';
import { figFontName, figLineHeightOut, figTypeDefaultsOut } from './figText';
import type { KiwiObject } from './kiwi';

/**
 * Styles and variables written to `.fig` files, as Figma keeps them: each
 * style a node with a `styleType` (FILL, TEXT, EFFECT, GRID), its name and
 * `styleDescription`, and the paints, type settings, effects or layout grids
 * it gives; each variable collection a VARIABLE_SET node with its modes
 * (`variableSetModes`), each variable a VARIABLE node with its collection
 * (`variableSetID`), type (`variableResolvedType`), scopes and a value for
 * each mode (`variableDataValues`: a colour, number, text, switch or an
 * alias to another variable). Layers name their styles with `styleIdFor…`,
 * their bound properties in `variableConsumptionMap` (a solid paint's
 * colour in the paint's `colorVar`) and their modes in
 * `variableModeBySetMap`. All of these are Figma's field names and types;
 * that style and variable nodes sit on Figma's hidden "internal only" page,
 * and the kind of node each style is (a rectangle for paints and effects, a
 * text for type, a frame for grids), are taken to be so, not confirmed with
 * a file from Figma.
 */

export interface TokenContext {
  doc: Document;
  guid(key: string): KiwiObject;
  paintsOut(paints: readonly Paint[]): KiwiObject[];
  effectsOut(effects: readonly Effect[]): KiwiObject[];
  position(index: number): string;
  miss(what: string): void;
}

const enumNames = (name: string): ReadonlySet<string> =>
  new Set(
    (new RegExp(`enum ${name} \\{([^}]*)\\}`).exec(FIG_SCHEMA)?.[1] ?? '')
      .split(';')
      .map((entry) => entry.split('=')[0]?.trim() ?? '')
      .filter((entry) => entry !== ''),
  );
const SCOPES = enumNames('VariableScope');

/** Layout grids as Figma keeps them. */
export function figGridsOut(grids: readonly LayoutGrid[]): KiwiObject[] {
  return grids.map((grid) => ({
    type: grid.alignment,
    axis: grid.pattern === 'ROWS' ? 'Y' : 'X',
    visible: grid.visible,
    numSections: grid.count,
    offset: grid.offset,
    sectionSize: grid.pattern === 'GRID' ? grid.size : grid.sectionSize,
    gutterSize: grid.gutter,
    color: { r: grid.color.r, g: grid.color.g, b: grid.color.b, a: grid.opacity },
    pattern: grid.pattern === 'GRID' ? 'GRID' : 'STRIPES',
  }));
}

/** A variable's value as Figma's `VariableData`. */
export function figVariableData(value: VariableValue, type: Variable['type'], ctx: Pick<TokenContext, 'guid'>): KiwiObject {
  if (typeof value === 'object' && 'alias' in value) return { value: { alias: { guid: ctx.guid(value.alias) } }, dataType: 'ALIAS', resolvedDataType: type };
  if (type === 'COLOR' && typeof value === 'object' && 'r' in value) return { value: { colorValue: { r: value.r, g: value.g, b: value.b, a: value.a ?? 1 } }, dataType: 'COLOR', resolvedDataType: 'COLOR' };
  if (type === 'FLOAT') return { value: { floatValue: typeof value === 'number' ? value : 0 }, dataType: 'FLOAT', resolvedDataType: 'FLOAT' };
  if (type === 'STRING') return { value: { textValue: typeof value === 'string' ? value : String(value) }, dataType: 'STRING', resolvedDataType: 'STRING' };
  if (type === 'EASING') return { value: { easingValue: figEasingOut(isEasing(value) ? value : { easing: 'LINEAR' }) }, dataType: 'EASING', resolvedDataType: 'EASING' };
  // Milliseconds here, seconds there.
  if (type === 'TIMING') return { value: { floatValue: typeof value === 'number' ? value / 1000 : 0 }, dataType: 'TIMING', resolvedDataType: 'TIMING' };
  return { value: { boolValue: value === true }, dataType: 'BOOLEAN', resolvedDataType: 'BOOLEAN' };
}

const alias = (id: string, ctx: Pick<TokenContext, 'guid' | 'doc'>): KiwiObject => ({ value: { alias: { guid: ctx.guid(id) } }, dataType: 'ALIAS', resolvedDataType: ctx.doc.variables[id]?.type ?? 'FLOAT' });

/** The style and variable nodes of a document, placed on the hidden page given, hidden as Figma writes them. */
export function figTokenNodes(parent: KiwiObject, ctx: TokenContext): KiwiObject[] {
  const out: KiwiObject[] = [];
  const identity = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
  let index = 0;
  const base = (id: string, name: string, type: string): KiwiObject => ({ guid: ctx.guid(id), phase: 'CREATED', parentIndex: { guid: parent, position: ctx.position(index++) }, type, name, visible: false, opacity: 1, size: { x: 100, y: 100 }, transform: identity });
  for (const style of Object.values(ctx.doc.styles)) {
    // Evora's own, kept as its data (figMotion.ts).
    if (style.type === 'MOTION') continue;
    if (style.boundVariables && Object.keys(style.boundVariables).length > 0) ctx.miss('Variables bound inside styles (the styles keep their values)');
    if (style.type === 'PAINT') out.push({ ...base(style.id, style.name, 'ROUNDED_RECTANGLE'), styleType: 'FILL', styleDescription: style.description, fillPaints: ctx.paintsOut(style.paints) });
    else if (style.type === 'EFFECT') out.push({ ...base(style.id, style.name, 'ROUNDED_RECTANGLE'), styleType: 'EFFECT', styleDescription: style.description, effects: ctx.effectsOut(style.effects) });
    else if (style.type === 'GRID') out.push({ ...base(style.id, style.name, 'FRAME'), styleType: 'GRID', styleDescription: style.description, layoutGrids: figGridsOut(style.grids) });
    else {
      const text = style.text;
      out.push({
        ...base(style.id, style.name, 'TEXT'),
        styleType: 'TEXT',
        styleDescription: style.description,
        fontName: figFontName(text.fontFamily, text.fontWeight, text.italic),
        fontSize: text.fontSize,
        ...figTypeDefaultsOut(),
        letterSpacing: { value: text.letterSpacing, units: 'PIXELS' },
        lineHeight: figLineHeightOut(text.lineHeight, undefined),
        textDecoration: text.textDecoration,
        textCase: text.textCase,
        ...(text.paragraphSpacing ? { paragraphSpacing: text.paragraphSpacing } : {}),
        textData: { characters: style.name },
      });
    }
  }
  for (const collection of Object.values(ctx.doc.variableCollections)) {
    out.push({ ...base(collection.id, collection.name, 'VARIABLE_SET'), variableSetModes: collection.modes.map((mode, i) => ({ id: ctx.guid(`mode:${mode.id}`), name: mode.name, sortPosition: ctx.position(i) })) });
  }
  for (const variable of Object.values(ctx.doc.variables)) {
    const collection = ctx.doc.variableCollections[variable.collectionId];
    if (!collection) continue;
    const entries = collection.modes.filter((mode) => variable.valuesByMode[mode.id] !== undefined).map((mode) => ({ modeID: ctx.guid(`mode:${mode.id}`), variableData: figVariableData(variable.valuesByMode[mode.id] as VariableValue, variable.type, ctx) }));
    const scopes = variable.scopes.filter((scope) => SCOPES.has(scope));
    if (variable.codeSyntax && Object.keys(variable.codeSyntax).length > 0) ctx.miss('Code syntax of variables');
    out.push({
      ...base(variable.id, variable.name, 'VARIABLE'),
      description: variable.description,
      variableSetID: { guid: ctx.guid(collection.id) },
      variableResolvedType: variable.type,
      variableDataValues: { entries },
      variableScopes: scopes.length > 0 ? scopes : ['ALL_SCOPES'],
    });
  }
  return out;
}

/**
 * A layer's links to styles, its variable bindings (other than paint
 * colours, which go in the paints) and its modes, as fields of its node.
 */
export function figLayerTokensOut(node: LayerNode, ctx: Pick<TokenContext, 'doc' | 'guid' | 'miss'>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const ref = (id: string | undefined): KiwiObject | undefined => (id && ctx.doc.styles[id] ? { guid: ctx.guid(id) } : undefined);
  const refs = node.styleRefs;
  const fill = ref(refs.fills);
  const stroke = ref(refs.strokes);
  const text = ref(refs.text);
  const effect = ref(refs.effects);
  const grid = ref(refs.grids);
  if (fill) out.styleIdForFill = fill;
  if (stroke) out.styleIdForStrokeFill = stroke;
  if (text && node.type === 'TEXT') out.styleIdForText = text;
  if (effect) out.styleIdForEffect = effect;
  if (grid) out.styleIdForGrid = grid;
  // By field: a corner or a side linked by itself comes after a link of all four.
  const entries = new Map<string, KiwiObject>();
  for (const [key, id] of Object.entries(node.boundVariables).sort(([a], [b]) => Number(a.includes('.')) - Number(b.includes('.')))) {
    if (isInnerBinding(key)) continue;
    const fields = figBindingFields(node, key);
    if (fields.length === 0 || !ctx.doc.variables[id]) {
      ctx.miss(`Bindings of “${key}” to variables (the value is kept)`);
      continue;
    }
    for (const field of fields) entries.set(field, { variableField: field, variableData: alias(id, ctx) });
  }
  Object.assign(out, figConsumption([...entries.values()]));
  const modes = Object.entries(node.variableModes).filter(([collection]) => ctx.doc.variableCollections[collection]);
  if (modes.length > 0) out.variableModeBySetMap = { entries: modes.map(([collection, mode]) => ({ variableSetID: { guid: ctx.guid(collection) }, variableModeID: ctx.guid(`mode:${mode}`) })) };
  return out;
}

/** The links to variables inside a layer's `index`th effect or layout grid. */
export function figInnerVariables(node: LayerNode, kind: 'effects' | 'layoutGrids', index: number, ctx: Pick<TokenContext, 'doc' | 'guid'>): KiwiObject {
  return figInnerBindingsOut(kind, index, node.boundVariables, (id) => (ctx.doc.variables[id] ? alias(id, ctx) : undefined));
}

/** The colours of a gradient's stops with the variables they are bound to, or undefined when none is. */
export function figStopVariables(node: LayerNode, key: 'fills' | 'strokes', index: number, stops: readonly KiwiObject[], ctx: Pick<TokenContext, 'doc' | 'guid'>): KiwiObject[] | undefined {
  const ids = stops.map((_, stop) => node.boundVariables[`${key}.${index}.stops.${stop}`]);
  if (!ids.some((id) => id && ctx.doc.variables[id])) return undefined;
  return stops.map((stop, i) => ({ ...stop, ...(ids[i] && ctx.doc.variables[ids[i]] ? { colorVar: alias(ids[i], ctx) } : {}) }));
}

/** The `colorVar` of a solid paint bound to a variable. */
export function figPaintVariable(node: LayerNode, key: 'fills' | 'strokes', index: number, ctx: Pick<TokenContext, 'doc' | 'guid'>): KiwiObject | undefined {
  const id = node.boundVariables[`${key}.${index}`];
  return id && ctx.doc.variables[id] ? alias(id, ctx) : undefined;
}
