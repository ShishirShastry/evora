import type { Document, NodeId, TextRangeStyle } from '../document/schema';
import { isRangeBindingKey } from '../text/rangeTokenFields';
import { figConsumption } from './figBindings';
import { list, obj } from './figFields';
import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * Text styles and variables on parts of a text in `.fig` files. Each entry
 * of a text's `styleOverrideTable` is a `NodeChange`, so it can carry the
 * fields a layer uses for them: `styleIdForText` (the part's text style),
 * `variableConsumptionMap` and `parameterConsumptionMap` (its bound type
 * settings) and, in its solid
 * `fillPaints`, a `colorVar` (its bound colour). Every field name and type
 * is Figma's; that Figma keeps a part's style and bindings in exactly these
 * fields is not confirmed with a file made by Figma. Figma has no variable
 * field for a weight alone: a weight is written as `FONT_STYLE` (read back
 * as the weight when the variable is a number, as the slant otherwise), and
 * a bound slant is not written.
 */

const FIELDS: Record<string, string> = {
  fontFamily: 'FONT_FAMILY',
  fontSize: 'FONT_SIZE',
  fontWeight: 'FONT_STYLE',
  lineHeight: 'LINE_HEIGHT',
  letterSpacing: 'LETTER_SPACING',
  paragraphSpacing: 'PARAGRAPH_SPACING',
};

export interface RangeTokenOutContext {
  doc: Document;
  guid(key: string): KiwiObject;
  miss(what: string): void;
}

const alias = (id: string, ctx: RangeTokenOutContext): KiwiObject => ({ value: { alias: { guid: ctx.guid(id) } }, dataType: 'ALIAS', resolvedDataType: ctx.doc.variables[id]?.type ?? 'FLOAT' });

/** Adds a part's text style and variable bindings to its entry of the style table. */
export function figRangeTokensOut(range: TextRangeStyle, entry: KiwiObject, ctx: RangeTokenOutContext): void {
  if (range.textStyleId && ctx.doc.styles[range.textStyleId]?.type === 'TEXT') entry.styleIdForText = { guid: ctx.guid(range.textStyleId) };
  if (range.paragraphSpacing !== undefined) entry.paragraphSpacing = range.paragraphSpacing;
  const entries: KiwiObject[] = [];
  for (const [key, id] of Object.entries(range.boundVariables ?? {})) {
    if (!ctx.doc.variables[id]) continue;
    if (key === 'color') {
      const fills = entry.fillPaints as KiwiObject[] | undefined;
      if (fills?.[0]) entry.fillPaints = [{ ...fills[0], colorVar: alias(id, ctx) }, ...fills.slice(1)];
      continue;
    }
    const field = FIELDS[key];
    if (!field) {
      ctx.miss(`Bindings of “${key}” of parts of texts to variables (the value is kept)`);
      continue;
    }
    entries.push({ variableField: field, variableData: alias(id, ctx) });
  }
  Object.assign(entry, figConsumption(entries));
}

export interface RangeTokenInContext {
  /** The style a `StyleId` names, or undefined when the file has no such text style. */
  styleRef(value: KiwiValue | undefined): string | undefined;
  /** The variable an alias names. */
  aliasOf(value: KiwiValue | undefined): NodeId | null;
  /** The type of a variable read from the file, when known. */
  typeOf(variableId: string): string | undefined;
  miss(what: string): void;
}

/** A part's text style, bindings and paragraph spacing from its entry of the style table. */
export function figRangeTokensIn(entry: KiwiObject, ctx: RangeTokenInContext): TextRangeStyle {
  const out: TextRangeStyle = {};
  const style = entry.styleIdForText ? ctx.styleRef(entry.styleIdForText) : undefined;
  if (style) out.textStyleId = style;
  if (typeof entry.paragraphSpacing === 'number' && Number.isFinite(entry.paragraphSpacing)) out.paragraphSpacing = Math.max(0, entry.paragraphSpacing);
  const bound: Record<string, string> = {};
  const fill = Array.isArray(entry.fillPaints) ? obj(entry.fillPaints[0] as KiwiValue) : {};
  const colour = ctx.aliasOf(fill.colorVar);
  if (colour) bound.color = colour;
  // Newer files keep them in the second map only; the later entry of a field counts.
  for (const item of [entry.variableConsumptionMap, entry.parameterConsumptionMap].flatMap((map) => list(obj(map).entries))) {
    const field = String(obj(item as KiwiValue).variableField ?? '');
    const variable = ctx.aliasOf(obj(item as KiwiValue).variableData);
    let key = Object.keys(FIELDS).find((name) => FIELDS[name] === field);
    if (field === 'FONT_STYLE' && variable && ctx.typeOf(variable) !== 'FLOAT') key = 'italic';
    if (key && variable && isRangeBindingKey(key)) bound[key] = variable;
    else if (field) ctx.miss(`Bindings of “${field}” of parts of texts to variables (the value is kept)`);
  }
  if (Object.keys(bound).length > 0) out.boundVariables = bound;
  return out;
}
