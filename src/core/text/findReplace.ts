import { patchNodes } from '../document/mutate';
import type { Document, LayerPatch, NodeId } from '../document/schema';
import { getAncestorIds, getPageIdOf } from '../scene/tree';
import { replaceText, withoutRangeKeys } from './ranges';

/** Find and replace across the text of a file, a page, or some layers. Library pages and hidden pages are searched too. */

export interface FindOptions {
  matchCase?: boolean;
  wholeWord?: boolean;
  /** The query is a regular expression. */
  regex?: boolean;
  /** Only in this page, or only inside these layers; the whole file when absent. */
  pageId?: NodeId;
  within?: readonly NodeId[];
}

export interface TextMatch {
  id: NodeId;
  start: number;
  end: number;
  /** The matched characters. */
  text: string;
}

/** The pattern for a query, or null when the query is empty or not a valid expression. */
export function findPattern(query: string, options: FindOptions = {}): RegExp | null {
  if (query === '') return null;
  let source = options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (options.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  try {
    return new RegExp(source, `gu${options.matchCase ? '' : 'i'}`);
  } catch {
    return null;
  }
}

/** Every match in the text layers in scope, in layer order then text order. Empty matches are skipped. */
export function findText(doc: Document, query: string, options: FindOptions = {}): TextMatch[] {
  const pattern = findPattern(query, options);
  if (!pattern) return [];
  const within = options.within && options.within.length > 0 ? new Set(options.within) : null;
  const out: TextMatch[] = [];
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (!node || node.type !== 'TEXT') continue;
    if (options.pageId && getPageIdOf(doc, id) !== options.pageId) continue;
    if (within && !within.has(id) && !getAncestorIds(doc, id).some((a) => within.has(a))) continue;
    pattern.lastIndex = 0;
    for (const match of node.characters.matchAll(pattern)) {
      if (match[0] === '') continue;
      const start = match.index ?? 0;
      out.push({ id, start, end: start + match[0].length, text: match[0] });
    }
  }
  return out;
}

/**
 * Replaces matches. A regular expression's replacement can use $1 and so on.
 * Locked layers are left as they are. The styled ranges stay on their
 * characters, as with typing. Returns the document and how many were replaced.
 */
export function replaceMatches(doc: Document, matches: readonly TextMatch[], replacement: string, query: string, options: FindOptions = {}): { doc: Document; count: number } {
  const pattern = options.regex ? findPattern(query, options) : null;
  // From the end of each layer to its start, so earlier positions stay right.
  const ordered = [...matches].sort((a, b) => (a.id === b.id ? b.start - a.start : a.id < b.id ? -1 : 1));
  let next = doc;
  let count = 0;
  for (const match of ordered) {
    const node = next.nodes[match.id];
    if (!node || node.type !== 'TEXT' || node.locked) continue;
    if (node.characters.slice(match.start, match.end) !== match.text) continue;
    let value = replacement;
    if (pattern) {
      pattern.lastIndex = 0;
      value = match.text.replace(new RegExp(pattern.source, pattern.flags.replace('g', '')), replacement);
    }
    // The new text takes the style of the first character it replaces: it is put in after that
    // character (so it inherits its style), then the old characters around it are taken out.
    const { start, end } = match;
    next = replaceText(next, match.id, start + 1, start + 1, value);
    next = replaceText(next, match.id, start + 1 + value.length, end + value.length, '');
    next = replaceText(next, match.id, start, start + 1, '');
    count++;
  }
  return { doc: next, count };
}

/** The font families text in the document is set in, with how many layers use each. */
export function fontFamiliesUsed(doc: Document): Map<string, number> {
  const used = new Map<string, number>();
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (!node || node.type !== 'TEXT') continue;
    const families = new Set([node.fontFamily, ...node.styleRanges.map((range) => range.fontFamily).filter((f): f is string => !!f)]);
    for (const family of families) used.set(family, (used.get(family) ?? 0) + 1);
  }
  return used;
}

/**
 * Replaces one font family by another everywhere: on layers, on their styled
 */
export function replaceFontFamily(doc: Document, from: string, to: string): Document {
  if (from === to || to.trim() === '') return doc;
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (!node || node.type !== 'TEXT') continue;
    const touches = node.fontFamily === from || node.styleRanges.some((range) => range.fontFamily === from);
    if (!touches) continue;
    const ranges = node.styleRanges.map((range) => (range.fontFamily === from ? { ...range, fontFamily: to } : range));
    const fontFamily = node.fontFamily === from ? to : node.fontFamily;
    // A range now set in the layer's own family no longer differs in it.
    const cleaned = ranges.map((range) => (range.fontFamily === fontFamily ? (() => { const { fontFamily: _f, ...rest } = range; void _f; return rest; })() : range));
    patches[id] = { fontFamily, styleRanges: withoutRangeKeys(cleaned, [], node.characters.length) };
  }
  let next = patchNodes(doc, patches);
  const styles = { ...next.styles };
  let changed = false;
  for (const key in styles) {
    const style = styles[key];
    if (style?.type === 'TEXT' && style.text.fontFamily === from) {
      styles[key] = { ...style, text: { ...style.text, fontFamily: to } };
      changed = true;
    }
  }
  if (changed) next = { ...next, styles };
  return next;
}
