import { patchNodes } from '../document/mutate';
import type { Document, NodeId, TextListType, TextNode } from '../document/schema';
import { normalizeRanges, stylesBetween, styleTextRange, type RangeStylePatch } from './ranges';

/**
 * Paragraph settings (list type and nesting level) live on characters, like
 * other range styles, and a paragraph reads them at its first character. So
 * they follow the text through every edit, and Enter at the end of a list
 * item starts another item, because the new line break takes the style of
 * the character before it.
 */

/** The stretch of whole paragraphs that touch [start, end), including each one's closing line break. */
export function paragraphSpan(characters: string, start: number, end: number): { start: number; end: number } {
  const from = Math.max(0, Math.min(start, end, characters.length));
  const to = Math.min(characters.length, Math.max(start, end));
  const head = characters.lastIndexOf('\n', from - 1) + 1;
  const next = characters.indexOf('\n', Math.max(head, to > from ? to - 1 : to));
  return { start: head, end: next === -1 ? characters.length : next + 1 };
}

/** The first characters of the paragraphs that touch [start, end). */
export function paragraphStarts(characters: string, start: number, end: number): number[] {
  const span = paragraphSpan(characters, start, end);
  const starts = [span.start];
  for (let i = characters.indexOf('\n', span.start); i !== -1 && i + 1 < span.end; i = characters.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

/** Restyles the paragraphs that touch [start, end) as a whole. */
export function styleParagraphs(doc: Document, id: NodeId, start: number, end: number, patch: RangeStylePatch): Document {
  const node = doc.nodes[id];
  if (!node || node.type !== 'TEXT') return doc;
  const span = paragraphSpan(node.characters, start, end);
  return styleTextRange(doc, id, span.start, span.end, patch);
}

/** The list type and level of the paragraph a position is in. */
export function paragraphStyleAt(node: TextNode, at: number): { listType: TextListType; indentLevel: number } {
  const head = node.characters.lastIndexOf('\n', Math.max(0, Math.min(at, node.characters.length)) - 1) + 1;
  const style = stylesBetween(node, head, Math.min(node.characters.length, head + 1))[0];
  return { listType: style?.listType ?? node.listType, indentLevel: style?.indentLevel ?? 0 };
}

/**
 * Makes the paragraphs that touch [start, end) list items of a type, or
 * takes them out of the list when they all are already of that type.
 */
export function toggleParagraphList(doc: Document, id: NodeId, start: number, end: number, type: Exclude<TextListType, 'NONE'>): Document {
  const node = doc.nodes[id];
  if (!node || node.type !== 'TEXT') return doc;
  const all = paragraphStarts(node.characters, start, end).every((at) => paragraphStyleAt(node, at).listType === type);
  return styleParagraphs(doc, id, start, end, { listType: all ? 'NONE' : type });
}

/** Nests the paragraphs that touch [start, end) one level deeper (+1) or shallower (-1), each from its own level, 0..4. */
export function nestParagraphs(doc: Document, id: NodeId, start: number, end: number, by: 1 | -1): Document {
  const node = doc.nodes[id];
  if (!node || node.type !== 'TEXT') return doc;
  let next = doc;
  for (const at of paragraphStarts(node.characters, start, end)) {
    const level = Math.max(0, Math.min(4, paragraphStyleAt(node, at).indentLevel + by));
    next = styleParagraphs(next, id, at, at, { indentLevel: level });
  }
  return next;
}

/**
 * Markdown-style list starts: "- " or "* " makes a bulleted item and "1. "
 * a numbered one. Returns the document with the marker typed so far removed
 * and the paragraph made a list item, or null when the paragraph does not
 * start that way. `caret` is just after the space that was typed.
 */
export function markdownList(doc: Document, id: NodeId, caret: number): { doc: Document; caret: number } | null {
  const node = doc.nodes[id];
  if (!node || node.type !== 'TEXT') return null;
  const head = node.characters.lastIndexOf('\n', caret - 1) + 1;
  const typed = node.characters.slice(head, caret);
  const type: TextListType | null = /^[-*•] $/.test(typed) ? 'BULLETED' : /^1[.)] $/.test(typed) ? 'NUMBERED' : null;
  if (!type || paragraphStyleAt(node, head).listType !== 'NONE') return null;
  return { doc: removeAndRestyle(doc, id, head, caret, type), caret: head };
}

function removeAndRestyle(doc: Document, id: NodeId, from: number, to: number, type: TextListType): Document {
  const node = doc.nodes[id] as TextNode;
  const characters = node.characters.slice(0, from) + node.characters.slice(to);
  const removed = to - from;
  const styleRanges = node.styleRanges
    .map((range) => ({ ...range, start: range.start >= to ? range.start - removed : Math.min(range.start, from), end: range.end >= to ? range.end - removed : Math.min(range.end, from) }))
    .filter((range) => range.end > range.start);
  const cut = patchNodes(doc, { [id]: { characters, styleRanges: normalizeRanges(styleRanges, characters.length) } });
  // With no characters left, the list is the layer's own.
  if (characters === '') return patchNodes(cut, { [id]: { listType: type } });
  return styleParagraphs(cut, id, from, from, { listType: type });
}
