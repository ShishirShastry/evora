import { idsOf, inRuns, settle, touchedSince } from '../document/changes';
import { patchNodes } from '../document/mutate';
import type { DesignNode, Document, LayerPatch, NodeId, TextNode, TextStyleRange, TextStyleValues, Variable } from '../document/schema';
import { resolveVariable, scopeAllows, styleValues, type Bindable, tokenUsers } from '../tokens/tokens';
import { isEasing, type Resolved } from '../tokens/paths';
import { normalizeRanges } from './ranges';
import { isRangeBindingKey, RANGE_BINDING_KEYS, type RangeBindingKey } from './rangeTokenFields';

export { RANGE_BINDING_KEYS, isRangeBindingKey, type RangeBindingKey } from './rangeTokenFields';

/**
 * Text styles and variables on part of a text, as in Figma: a range of
 * characters can use a text style (`textStyleId`) and bind its font family,
 * size, weight, slant, line height, letter spacing, paragraph spacing and
 * colour to variables (`boundVariables`). As with layers (see
 * `tokens/tokens.ts`), what they give is written into the range's own keys
 * after every change (`applyRangeTokens`, run by `restoreLayout`), so the
 * renderer, exports, Dev Mode and `.fig` read plain values. Changing a style
 * or a variable, or the mode that applies to the layer, changes every range
 * that uses it in the same step. A style decides the keys it sets; a binding
 * of one of those keys waits until the style is taken off. Giving a key a
 * value by hand (`styleRange`, `setTextStyle`) takes the part off its style
 * and off a variable bound to that key, keeping the look it had.
 */

/** What a range key binds to: label, variable type and scopes. */
export const RANGE_BINDABLES: readonly (Bindable & { key: RangeBindingKey })[] = [
  { key: 'fontFamily', label: 'Font family', type: 'STRING', scope: 'TEXT', figmaScope: 'FONT_FAMILY' },
  { key: 'fontSize', label: 'Font size', type: 'FLOAT', scope: 'TEXT', figmaScope: 'FONT_SIZE' },
  { key: 'fontWeight', label: 'Font weight', type: 'FLOAT', scope: 'TEXT', figmaScope: 'FONT_WEIGHT' },
  { key: 'italic', label: 'Italic', type: 'BOOLEAN', scope: 'TEXT', figmaScope: 'FONT_STYLE' },
  { key: 'lineHeight', label: 'Line height', type: 'FLOAT', scope: 'TEXT', figmaScope: 'LINE_HEIGHT' },
  { key: 'letterSpacing', label: 'Letter spacing', type: 'FLOAT', scope: 'TEXT', figmaScope: 'LETTER_SPACING' },
  { key: 'paragraphSpacing', label: 'Paragraph spacing', type: 'FLOAT', scope: 'TEXT', figmaScope: 'PARAGRAPH_SPACING' },
  { key: 'color', label: 'Colour', type: 'COLOR', scope: 'FILL', figmaScope: 'TEXT_FILL' },
];

/** The variable types a range key takes; italic also takes a string ("italic"). */
function typesOf(key: RangeBindingKey): Variable['type'][] {
  if (key === 'fontFamily') return ['STRING'];
  if (key === 'italic') return ['BOOLEAN', 'STRING'];
  if (key === 'color') return ['COLOR'];
  return ['FLOAT'];
}

/** Variables that can be bound to a key of a range: of a type it takes and with a scope that allows it. */
export function rangeVariablesFor(doc: Document, key: RangeBindingKey): Variable[] {
  const bindable = RANGE_BINDABLES.find((entry) => entry.key === key);
  if (!bindable) return [];
  return Object.values(doc.variables)
    .filter((variable) => typesOf(key).includes(variable.type) && scopeAllows(variable.scopes, bindable))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** A variable's value written into a range's key; false when it does not fit. */
function writeValue(range: TextStyleRange, key: RangeBindingKey, value: Resolved): boolean {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : null;
  switch (key) {
    case 'fontFamily':
      if (typeof value !== 'string' || !value.trim()) return false;
      range.fontFamily = value.trim();
      return true;
    case 'italic':
      if (typeof value === 'boolean') range.italic = value;
      else if (typeof value === 'string') range.italic = /italic|oblique|true/i.test(value);
      else return false;
      return true;
    case 'color':
      if (typeof value !== 'object' || value === null || isEasing(value) || !Number.isFinite(value.r)) return false;
      range.color = { r: value.r, g: value.g, b: value.b };
      return true;
    case 'fontSize':
      if (n === null) return false;
      range.fontSize = clamp(n, 1, 2000);
      return true;
    case 'fontWeight':
      if (n === null) return false;
      range.fontWeight = Math.round(clamp(n, 100, 900) / 100) * 100;
      return true;
    case 'lineHeight':
      if (n === null) return false;
      range.lineHeight = clamp(n, 1, 10000);
      delete range.lineHeightPercent;
      return true;
    case 'letterSpacing':
      if (n === null) return false;
      range.letterSpacing = clamp(n, -200, 2000);
      delete range.letterSpacingPercent;
      return true;
    case 'paragraphSpacing':
      if (n === null) return false;
      range.paragraphSpacing = clamp(n, 0, 10000);
      return true;
  }
}

/** The keys of a range a text style sets (every bindable key but the colour). */
const STYLE_SET: ReadonlySet<string> = new Set(RANGE_BINDING_KEYS.filter((key) => key !== 'color'));

/** One range with its style's and variables' values written in, or with references that no longer fit dropped. */
function resolveRange(doc: Document, node: TextNode, range: TextStyleRange): TextStyleRange {
  const next: TextStyleRange = { ...range };
  let styled = false;
  if (next.textStyleId !== undefined) {
    const style = doc.styles[next.textStyleId];
    if (!style || style.type !== 'TEXT') delete next.textStyleId;
    else {
      styled = true;
      const v = styleValues(style, 'text', doc, node.id) as unknown as TextStyleValues;
      next.fontFamily = v.fontFamily;
      next.fontSize = v.fontSize;
      next.fontWeight = v.fontWeight;
      next.italic = v.italic;
      next.textDecoration = v.textDecoration;
      next.letterSpacing = v.letterSpacing;
      delete next.letterSpacingPercent;
      if (v.lineHeight === null) {
        // Automatic: 120% of the size, unless the layer is automatic too.
        delete next.lineHeight;
        if (node.lineHeight === null && node.lineHeightPercent === undefined) delete next.lineHeightPercent;
        else next.lineHeightPercent = 120;
      } else {
        next.lineHeight = v.lineHeight;
        delete next.lineHeightPercent;
      }
      next.paragraphSpacing = v.paragraphSpacing ?? 0;
    }
  }
  if (next.boundVariables) {
    const bound: Record<string, string> = {};
    for (const [key, variableId] of Object.entries(next.boundVariables)) {
      const variable = doc.variables[variableId];
      if (!isRangeBindingKey(key) || !variable || !typesOf(key).includes(variable.type)) continue;
      bound[key] = variableId;
      // A style on the same key decides it; the binding waits.
      if (styled && STYLE_SET.has(key)) continue;
      const value = resolveVariable(doc, variableId, node.id);
      if (value !== null) writeValue(next, key, value);
    }
    if (Object.keys(bound).length > 0) next.boundVariables = bound;
    else delete next.boundVariables;
  }
  return next;
}

const usesTokens = (node: TextNode): boolean => node.styleRanges.some((range) => range.textStyleId !== undefined || range.boundVariables !== undefined);

/** A text layer's ranges with their styles and variables resolved; the same array when nothing changes. */
export function resolveRangeTokens(doc: Document, node: TextNode): TextStyleRange[] {
  if (!usesTokens(node)) return node.styleRanges;
  const next = normalizeRanges(
    node.styleRanges.map((range) => (range.textStyleId !== undefined || range.boundVariables !== undefined ? resolveRange(doc, node, range) : range)),
    node.characters.length,
  );
  return JSON.stringify(next) === JSON.stringify(node.styleRanges) ? node.styleRanges : next;
}

/** The name under which it is remembered that the ranges have the values of their styles and variables. */
const PASS = 'rangeTokens';

/**
 * Writes the values of the text styles and variables ranges use into those
 * ranges. Returns the same document when nothing needs doing.
 */
export function applyRangeTokens(previous: Document | null, doc: Document): Document {
  if (previous && previous.nodes === doc.nodes && previous.styles === doc.styles && previous.variables === doc.variables && previous.variableCollections === doc.variableCollections) return doc;
  const basis = [doc.styles, doc.variables, doc.variableCollections];
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of tokenUsers(PASS, doc, basis, isUser)) {
    const node = doc.nodes[id] as TextNode;
    const ranges = resolveRangeTokens(doc, node);
    if (ranges !== node.styleRanges) patches[id] = { styleRanges: ranges };
  }
  const next = Object.keys(patches).length > 0 ? patchNodes(doc, patches) : doc;
  settle(PASS, doc.nodes, next.nodes, basis);
  return next;
}

const isUser = (node: DesignNode): boolean => node.type === 'TEXT' && usesTokens(node);

/** Finds out ahead of the first edit which texts have ranges without the values of their styles and variables, pausing now and then (layout/ahead.ts). */
export function* rangeTokensAhead(doc: Document): Generator<void, void> {
  const basis = [doc.styles, doc.variables, doc.variableCollections];
  if (touchedSince(PASS, doc.nodes, basis)) return;
  const owed: NodeId[] = [];
  for (const ids of inRuns(idsOf(doc.nodes))) {
    for (const id of ids) {
      const node = doc.nodes[id] as DesignNode;
      if (node.type === 'TEXT' && usesTokens(node) && resolveRangeTokens(doc, node) !== node.styleRanges) owed.push(id);
    }
    yield;
  }
  settle(PASS, doc.nodes, doc.nodes, basis, [], owed);
}

/** The part of a text between two positions, cut out of its ranges: each covered stretch, with the range there (or null). */
function stretches(node: TextNode, start: number, end: number): { start: number; end: number; range: TextStyleRange | null }[] {
  const out: { start: number; end: number; range: TextStyleRange | null }[] = [];
  let cursor = start;
  for (const range of node.styleRanges) {
    if (range.end <= start || range.start >= end) continue;
    if (range.start > cursor) out.push({ start: cursor, end: range.start, range: null });
    const from = Math.max(cursor, range.start);
    const to = Math.min(end, range.end);
    if (to > from) out.push({ start: from, end: to, range });
    cursor = Math.max(cursor, to);
  }
  if (cursor < end) out.push({ start: cursor, end, range: null });
  return out;
}

/** Changes the ranges of part of a text, stretch by stretch, then puts them back into their stored form with values resolved. */
function editPart(doc: Document, id: NodeId, start: number, end: number, edit: (range: TextStyleRange) => TextStyleRange): Document {
  const node = doc.nodes[id];
  if (!node || node.type !== 'TEXT') return doc;
  const from = clamp(Math.min(start, end), 0, node.characters.length);
  const to = clamp(Math.max(start, end), 0, node.characters.length);
  if (to <= from) return doc;
  const outside = node.styleRanges.flatMap((range) => {
    const parts: TextStyleRange[] = [];
    if (range.start < from) parts.push({ ...range, end: Math.min(range.end, from) });
    if (range.end > to) parts.push({ ...range, start: Math.max(range.start, to) });
    return parts;
  });
  const inside = stretches(node, from, to).map((part) => edit({ ...(part.range ?? {}), start: part.start, end: part.end }));
  const styleRanges = normalizeRanges([...outside, ...inside].sort((a, b) => a.start - b.start), node.characters.length);
  const changed: TextNode = { ...node, styleRanges };
  return patchNodes(doc, { [id]: { styleRanges: resolveRangeTokens(doc, changed) } });
}

/**
 * Gives part of a text a text style, or with null takes it off (the
 * characters keep the look it gave them). Unchanged for a style that is not
 * a text style.
 */
export function setRangeTextStyle(doc: Document, id: NodeId, start: number, end: number, styleId: string | null): Document {
  if (styleId !== null && doc.styles[styleId]?.type !== 'TEXT') return doc;
  return editPart(doc, id, start, end, (range) => {
    const next = { ...range };
    if (styleId === null) delete next.textStyleId;
    else next.textStyleId = styleId;
    return next;
  });
}

/**
 * Binds a key of part of a text to a variable, or with null unbinds it (the
 * characters keep the value). Unchanged when the variable does not fit the key.
 */
export function bindRangeVariable(doc: Document, id: NodeId, start: number, end: number, key: string, variableId: string | null): Document {
  if (!isRangeBindingKey(key)) return doc;
  if (variableId !== null && !rangeVariablesFor(doc, key).some((variable) => variable.id === variableId)) return doc;
  return editPart(doc, id, start, end, (range) => {
    const bound: Record<string, string> = { ...(range.boundVariables ?? {}) };
    if (variableId === null) delete bound[key];
    else bound[key] = variableId;
    const next = { ...range };
    if (Object.keys(bound).length > 0) next.boundVariables = bound;
    else delete next.boundVariables;
    return next;
  });
}

/** A value over part of a text: its one value there, or `'mixed'` where stretches differ. */
export type RangeValue<T> = T | 'mixed';

function over<T>(node: TextNode, start: number, end: number, pick: (range: TextStyleRange | null) => T): RangeValue<T> {
  const from = clamp(Math.min(start, end), 0, node.characters.length);
  const to = clamp(Math.max(start, end), 0, node.characters.length);
  if (to <= from) {
    // A caret: what typing there would get.
    const at = from > 0 ? from - 1 : 0;
    return pick(node.styleRanges.find((range) => range.start <= at && range.end > at) ?? null);
  }
  let first = true;
  let value: T | undefined;
  for (const part of stretches(node, from, to)) {
    const next = pick(part.range);
    if (first) value = next;
    else if (next !== value) return 'mixed';
    first = false;
  }
  return value as T;
}

/** The text style used between two positions: its ID, null for none, or 'mixed'. */
export function rangeTextStyleBetween(node: TextNode, start: number, end: number): RangeValue<string | null> {
  return over(node, start, end, (range) => range?.textStyleId ?? null);
}

/** The variable a key is bound to between two positions: its ID, null for none, or 'mixed'. */
export function rangeVariableBetween(node: TextNode, start: number, end: number, key: string): RangeValue<string | null> {
  return over(node, start, end, (range) => range?.boundVariables?.[key] ?? null);
}

/** For Inspect: a range's text style and bound variables by name ("Heading", "size → type/lg"). */
export function rangeTokenSummary(doc: Document, range: TextStyleRange): string[] {
  const out: string[] = [];
  const style = range.textStyleId ? doc.styles[range.textStyleId] : undefined;
  if (style) out.push(`style ${style.name}`);
  for (const [key, id] of Object.entries(range.boundVariables ?? {})) {
    const variable = doc.variables[id];
    if (variable) out.push(`${RANGE_BINDABLES.find((entry) => entry.key === key)?.label.toLowerCase() ?? key} → ${variable.name}`);
  }
  return out;
}

