import type { LayerNode } from '../document/schema';
import { list, obj, str } from './figFields';
import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * Which properties of a layer are linked to variables, and which to the
 * properties of the component it is in, as `.fig` files keep them: entries of
 * a field and what it takes its value from. Files keep them in
 * `variableConsumptionMap`; newer ones keep them only in
 * `parameterConsumptionMap` (seen in files made by Figma, `fixtures/fig/`),
 * where an entry with nothing in it takes a link away. Both are read, the
 * newer first, and both are written.
 *
 * Figma links the four corners and the four sides of a border one by one; it
 * has no link of all four at once, though an older field for the corner
 * radius is read and, for shapes that have only one radius, written.
 */

/** Figma's field for each binding key here. The corners are top left, top right, bottom right, bottom left. */
const FIELDS: Record<string, string> = {
  cornerRadius: 'CORNER_RADIUS',
  'cornerRadii.0': 'RECTANGLE_TOP_LEFT_CORNER_RADIUS',
  'cornerRadii.1': 'RECTANGLE_TOP_RIGHT_CORNER_RADIUS',
  'cornerRadii.2': 'RECTANGLE_BOTTOM_RIGHT_CORNER_RADIUS',
  'cornerRadii.3': 'RECTANGLE_BOTTOM_LEFT_CORNER_RADIUS',
  strokeWeight: 'STROKE_WEIGHT',
  'strokeSides.top': 'BORDER_TOP_WEIGHT',
  'strokeSides.right': 'BORDER_RIGHT_WEIGHT',
  'strokeSides.bottom': 'BORDER_BOTTOM_WEIGHT',
  'strokeSides.left': 'BORDER_LEFT_WEIGHT',
  itemSpacing: 'STACK_SPACING',
  counterAxisSpacing: 'STACK_COUNTER_SPACING',
  paddingLeft: 'STACK_PADDING_LEFT',
  paddingTop: 'STACK_PADDING_TOP',
  paddingRight: 'STACK_PADDING_RIGHT',
  paddingBottom: 'STACK_PADDING_BOTTOM',
  visible: 'VISIBLE',
  characters: 'TEXT_DATA',
  width: 'WIDTH',
  height: 'HEIGHT',
  opacity: 'OPACITY',
  fontSize: 'FONT_SIZE',
  letterSpacing: 'LETTER_SPACING',
  lineHeight: 'LINE_HEIGHT',
  fontFamily: 'FONT_FAMILY',
  paragraphSpacing: 'PARAGRAPH_SPACING',
  minWidth: 'MIN_WIDTH',
  maxWidth: 'MAX_WIDTH',
  minHeight: 'MIN_HEIGHT',
  maxHeight: 'MAX_HEIGHT',
};
const KEYS: Record<string, string> = { ...Object.fromEntries(Object.entries(FIELDS).map(([key, field]) => [field, key])), GRID_COLUMN_GAP: 'itemSpacing', GRID_ROW_GAP: 'counterAxisSpacing' };
const CORNERS = ['cornerRadii.0', 'cornerRadii.1', 'cornerRadii.2', 'cornerRadii.3'] as const;
const SIDES = ['strokeSides.top', 'strokeSides.right', 'strokeSides.bottom', 'strokeSides.left'] as const;

/** What each field of a node takes its value from, by the field's name; null where a link is taken away. */
function entriesOf(change: KiwiObject): Map<string, KiwiObject | null> {
  const out = new Map<string, KiwiObject | null>();
  for (const map of [change.variableConsumptionMap, change.parameterConsumptionMap]) {
    for (const entry of list(obj(map).entries).map(obj)) {
      const field = str(entry.variableField);
      if (field && field !== 'MISSING') out.set(field, entry.variableData ? obj(entry.variableData) : null);
    }
  }
  return out;
}

export interface BindingsIn {
  /** The variables bound, by binding key. */
  bound: Record<string, string>;
  /** The binding keys whose links are taken away. */
  cleared: string[];
}

/**
 * The variables a node's fields are linked to. The four corners linked to one
 * variable are the link of the whole radius, unless the node has a radius for
 * each corner; so are the four sides of a border.
 */
export function figBindingsIn(change: KiwiObject, aliasOf: (data: KiwiValue | undefined) => string | null, miss: (what: string) => void): BindingsIn {
  const bound: Record<string, string> = {};
  const cleared: string[] = [];
  for (const [field, data] of entriesOf(change)) {
    const key = KEYS[field];
    if (data && obj(data.value).propRefValue) continue;
    if (data === null) {
      if (key) cleared.push(key);
      continue;
    }
    const variable = aliasOf(data);
    if (key && variable) bound[key] = variable;
    else miss(`Bindings of “${field}” to variables (the value is kept)`);
  }
  const whole = (parts: readonly string[], key: string, independent: boolean): void => {
    const first = bound[parts[0] as string];
    if (first && !independent && parts.every((part) => bound[part] === first)) {
      for (const part of parts) delete bound[part];
      bound[key] = first;
    }
    if (parts.every((part) => cleared.includes(part))) cleared.push(key);
  };
  whole(CORNERS, 'cornerRadius', change.rectangleCornerRadiiIndependent === true);
  whole(SIDES, 'strokeWeight', change.borderStrokeWeightsIndependent === true);
  return { bound, cleared };
}

/** The component properties a node's fields are linked to, by field ("VISIBLE", "SLOT_CONTENT_ID"). */
export function figPropRefsIn(change: KiwiObject): { field: string; defId: KiwiValue }[] {
  const out: { field: string; defId: KiwiValue }[] = [];
  for (const [field, data] of entriesOf(change)) {
    const ref = data ? obj(obj(data.value).propRefValue).defId : undefined;
    if (ref) out.push({ field, defId: ref });
  }
  return out;
}

/** Figma's fields for a binding key of a layer; none when Figma has no link for it. */
export function figBindingFields(node: LayerNode, key: string): string[] {
  const box = node.type === 'FRAME' || node.type === 'RECTANGLE';
  if (key === 'cornerRadius' && box && node.cornerRadii === null) return CORNERS.map((corner) => FIELDS[corner] as string);
  if (node.type === 'FRAME' && node.layoutMode === 'GRID' && key === 'itemSpacing') return ['GRID_COLUMN_GAP'];
  if (node.type === 'FRAME' && node.layoutMode === 'GRID' && key === 'counterAxisSpacing') return ['GRID_ROW_GAP'];
  return FIELDS[key] ? [FIELDS[key] as string] : [];
}

/** Bindings kept beside the thing they set (a paint's colour, a shadow's blur), not in the node's own entries. */
export const isInnerBinding = (key: string): boolean => /^(fills|strokes)\.\d+(\.stops\.\d+)?$|^effects\.\d+\.\w+$|^layoutGrids\.\d+\.\w+$/.test(key);

/** Both maps of a node, from its entries. */
export function figConsumption(variables: readonly KiwiObject[], others: readonly KiwiObject[] = []): KiwiObject {
  return {
    ...(variables.length > 0 ? { variableConsumptionMap: { entries: [...variables] } } : {}),
    ...(variables.length + others.length > 0 ? { parameterConsumptionMap: { entries: [...variables, ...others] } } : {}),
  };
}

// ------------------------------------------------------------------ inside effects and layout grids

/** Figma's field of an effect's link for each part of it a variable can set. */
const EFFECT_VARS: Record<string, string> = { color: 'colorVar', offsetX: 'xVar', offsetY: 'yVar', radius: 'radiusVar', spread: 'spreadVar' };
const GRID_VARS: Record<string, string> = { count: 'numSectionsVar', offset: 'offsetVar', sectionSize: 'sectionSizeVar', gutter: 'gutterSizeVar' };

/** Notes the variables inside an effect or a layout grid, kept as the `index`th of the layer. */
export function figInnerBindingsIn(kind: 'effects' | 'layoutGrids', index: number, value: KiwiObject, aliasOf: (data: KiwiValue | undefined) => string | null, bound: Record<string, string>): void {
  const fields = kind === 'effects' ? EFFECT_VARS : GRID_VARS;
  for (const part in fields) {
    const variable = aliasOf(value[fields[part] as string]);
    if (variable) bound[`${kind}.${index}.${kind === 'layoutGrids' && part === 'sectionSize' && value.pattern === 'GRID' ? 'size' : part}`] = variable;
  }
}

/** The links inside an effect or a layout grid of a layer, as Figma's fields. `alias` gives a variable's data, or nothing when it is gone. */
export function figInnerBindingsOut(kind: 'effects' | 'layoutGrids', index: number, bound: Readonly<Record<string, string>>, alias: (variableId: string) => KiwiObject | undefined): KiwiObject {
  const out: KiwiObject = {};
  const fields = kind === 'effects' ? EFFECT_VARS : { ...GRID_VARS, size: 'sectionSizeVar' };
  for (const [part, field] of Object.entries(fields)) {
    const id = bound[`${kind}.${index}.${part}`];
    const data = id ? alias(id) : undefined;
    if (data) out[field] = data;
  }
  return out;
}
