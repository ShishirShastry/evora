import type { GradientPaint, TextNode, TextStyleRange } from '../document/schema';
import { FONT_FALLBACK, layoutText, listMarker, paragraphDirection, type TextMeasurer } from '../text/layout';
import { fontFeatureCss } from '../text/opentype';
import { baseCharacterStyle, rangeCharacterStyle, type CharacterStyle } from '../text/ranges';
import type { TextSplit } from '../document/motionTypes';
import { splitTextHtml } from './splitText';
import { color, escapeHtml, fontFamilyCss, linearGradient, num, px, type Declarations, type StyleSheet } from './css';

/**
 * A text layer as HTML: real text, in paragraphs, with stretches in another
 * style as spans and links as links. Lines sit where the canvas has them:
 * every line height is written out, and a paragraph's own line height is
 * zero where its stretches differ in size, so that a line is as tall as the
 * tallest thing on it and no taller.
 */

const lineHeightOf = (style: CharacterStyle): number => style.lineHeight ?? Math.round(style.fontSize * 1.2);

/** Whether the text is one CSS can show: its fill, its shape and how it is cut short. */
export function writableText(node: TextNode): boolean {
  if (node.textPath) return false;
  if (node.strokes.some((paint) => paint.visible && paint.opacity > 0) && node.strokeWeight > 0) return false;
  if (node.textTruncation === 'MIDDLE') return false;
  const fills = node.fills.filter((paint) => paint.visible && paint.opacity > 0);
  if (fills.some((paint) => (paint.blendMode ?? 'NORMAL') !== 'NORMAL')) return false;
  if (fills.length <= 1) return fills.every((paint) => paint.type === 'SOLID' || paint.type === 'GRADIENT_LINEAR');
  const top = fills[fills.length - 1];
  return top?.type === 'SOLID' && top.opacity >= 1;
}

/** The fill a text shows. Without one it is clear, though stretches with a colour of their own still show. */
const topFill = (node: TextNode) => node.fills.filter((paint) => paint.visible && paint.opacity > 0).pop();

function decoration(style: CharacterStyle): Declarations {
  if (style.textDecoration === 'NONE') return [['text-decoration', 'none']];
  const out: Declarations = [['text-decoration', style.textDecoration === 'UNDERLINE' ? 'underline' : 'line-through']];
  if (style.textDecorationStyle !== 'SOLID') out.push(['text-decoration-style', style.textDecorationStyle.toLowerCase()]);
  if (style.textDecorationColor) out.push(['text-decoration-color', color(style.textDecorationColor)]);
  if (style.textDecorationThickness !== null) out.push(['text-decoration-thickness', px(style.textDecorationThickness)]);
  if (style.textDecorationOffset !== null) out.push(['text-underline-offset', px(style.textDecorationOffset)]);
  if (!style.textDecorationSkipInk) out.push(['text-decoration-skip-ink', 'none']);
  return out;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const decorated = (value: CharacterStyle): unknown => (value.textDecoration === 'NONE' ? 'NONE' : [value.textDecoration, value.textDecorationStyle, value.textDecorationColor, value.textDecorationThickness, value.textDecorationOffset, value.textDecorationSkipInk]);

/** What a stretch changes of the text's own style. */
function styleChanges(style: CharacterStyle, base: CharacterStyle, opacity: number): Declarations {
  const out: Declarations = [];
  if (style.color) out.push(['color', color(style.color, opacity)], ['-webkit-text-fill-color', 'currentcolor']);
  if (style.fontFamily !== base.fontFamily) out.push(['font-family', `${fontFamilyCss(style.fontFamily)}, ${FONT_FALLBACK}`]);
  if (style.fontSize !== base.fontSize) out.push(['font-size', px(style.fontSize)]);
  if (style.fontWeight !== base.fontWeight) out.push(['font-weight', num(style.fontWeight)]);
  if (style.italic !== base.italic) out.push(['font-style', style.italic ? 'italic' : 'normal']);
  if (style.letterSpacing !== base.letterSpacing) out.push(['letter-spacing', style.letterSpacing === 0 ? 'normal' : px(style.letterSpacing)]);
  if (!same(decorated(style), decorated(base))) out.push(...decoration(style));
  if (!same(style.fontFeatures, base.fontFeatures) || !same(style.fontVariations, base.fontVariations)) out.push(...fontFeatureCss(style.fontFeatures, style.fontVariations));
  return out;
}

export interface TextHtml {
  /** What the text's element has besides its place and size. */
  declarations: Declarations;
  /** What is in it. */
  html: string;
  /** Whether that is paragraphs, each a block of its own, or one line of running text. */
  blocks: boolean;
  /** Whether it is in the parts that were asked for. */
  split: boolean;
}

/** How a text is animated part by part, and the class that animates a part that waits so many delays. */
export interface TextSplitHtml {
  split: TextSplit;
  classOf: (rank: number) => string;
}

/** A stretch of a paragraph in one style. */
interface Stretch {
  text: string;
  style: CharacterStyle;
  range: TextStyleRange | null;
}

function stretches(node: TextNode, base: CharacterStyle, from: number, to: number): Stretch[] {
  const cuts = new Set([from, to]);
  for (const range of node.styleRanges) for (const at of [range.start, range.end]) if (at > from && at < to) cuts.add(at);
  const points = [...cuts].sort((a, b) => a - b);
  const out: Stretch[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const start = points[i] as number;
    const range = node.styleRanges.find((entry) => entry.start <= start && entry.end > start) ?? null;
    out.push({ text: node.characters.slice(start, points[i + 1]), style: range ? rangeCharacterStyle(node, range) : base, range });
  }
  return out;
}

/**
 * The HTML of a text. `href` turns what a stretch links to into an address,
 * or null for a link that leads nowhere; it is not asked for text that is
 * itself inside a link, which cannot hold another.
 */
export function textHtml(node: TextNode, sheet: StyleSheet, measurer: TextMeasurer, href: ((link: string) => string | null) | null, hint: string, split: TextSplitHtml | null = null): TextHtml {
  const own = baseCharacterStyle(node);
  // A line under the whole text would run under the stretches that have none, so it is then drawn stretch by stretch.
  // (Nor does it reach the parts of a text that is animated by part.)
  const mixed = own.textDecoration !== 'NONE' && (split !== null || node.styleRanges.some((range) => !same(decorated(rangeCharacterStyle(node, range)), decorated(own))));
  const base: CharacterStyle = mixed ? { ...own, textDecoration: 'NONE' } : own;
  const layout = layoutText(node, measurer);
  const sizes = node.styleRanges.some((range) => {
    const style = rangeCharacterStyle(node, range);
    return style.fontSize !== base.fontSize || lineHeightOf(style) !== lineHeightOf(base) || style.fontFamily !== base.fontFamily;
  });
  const inParts = split
    ? splitTextHtml(node, split.split, sheet, measurer, hint, split.classOf, (style, html) => {
        const changes = styleChanges(style, base, topFill(node)?.opacity ?? 1);
        if (sizes) changes.push(['line-height', px(lineHeightOf(style))]);
        const cls = sheet.classFor(changes, `${hint} text`);
        const attribute = cls ? ` class="${cls}"` : '';
        const target = style.hyperlink && href ? href(style.hyperlink) : null;
        if (target) return `<a${attribute} href="${escapeHtml(target)}"${externalAttributes(target)}>${html}</a>`;
        return cls ? `<span${attribute}>${html}</span>` : html;
      })
    : null;
  const fill = topFill(node);
  const opacity = fill?.type === 'SOLID' ? fill.opacity : 1;
  const out: Declarations = [];
  if (!fill) out.push(['color', 'transparent']);
  else if (fill.type === 'SOLID') out.push(['color', color(fill.color, fill.opacity)]);
  else if (!inParts) out.push(['background-image', linearGradient(fill as GradientPaint, node.width, node.height)], ['-webkit-background-clip', 'text'], ['background-clip', 'text'], ['-webkit-text-fill-color', 'transparent']);
  out.push(['font-family', `${fontFamilyCss(base.fontFamily)}, ${FONT_FALLBACK}`], ['font-size', px(base.fontSize)], ['font-weight', num(base.fontWeight)]);
  if (base.italic) out.push(['font-style', 'italic']);
  out.push(['line-height', px(lineHeightOf(base))]);
  if (base.letterSpacing !== 0) out.push(['letter-spacing', px(base.letterSpacing)]);
  if (base.textDecoration !== 'NONE') out.push(...decoration(base));
  if (node.textCase !== 'ORIGINAL' && !inParts) out.push(['text-transform', { UPPER: 'uppercase', LOWER: 'lowercase', TITLE: 'capitalize' }[node.textCase]]);
  out.push(...fontFeatureCss(base.fontFeatures, base.fontVariations));
  const wraps = node.textAutoResize !== 'WIDTH_AND_HEIGHT';
  out.push(['white-space', wraps ? 'pre-wrap' : 'pre']);
  if (wraps) out.push(['overflow-wrap', 'break-word']);
  if (wraps && node.textWrap && node.textWrap !== 'AUTO') out.push(['text-wrap', node.textWrap.toLowerCase()]);
  if (node.hangingPunctuation) out.push(['hanging-punctuation', 'first']);

  const paragraphs = node.characters.split('\n');
  const starts: number[] = [];
  let offset = 0;
  for (const paragraph of paragraphs) {
    starts.push(offset);
    offset += paragraph.length + 1;
  }
  const at = (index: number): CharacterStyle => {
    const range = node.styleRanges.find((entry) => entry.start <= index && entry.end > index);
    return range ? rangeCharacterStyle(node, range) : own;
  };
  const firsts = starts.map(at);
  const directions = paragraphs.map((paragraph) => paragraphDirection(paragraph, node.direction));
  const align = { LEFT: 'left', CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'justify' }[node.textAlign];
  if (align !== 'left' || directions.includes('rtl')) out.push(['text-align', align]);

  const inline = (index: number): string => {
    const cut = inParts?.paragraphs[index];
    if (cut) return sizes ? `<span class="${sheet.classFor([['display', 'block'], ['line-height', '0']], `${hint} lines`)}">${cut}</span>` : cut;
    const start = starts[index] as number;
    const text = paragraphs[index] as string;
    const pieces = stretches(node, own, start, start + text.length);
    // Stretches of different heights: the paragraph's own line height must not hold a line open.
    const uneven = pieces.some((piece) => piece.style.fontSize !== base.fontSize || lineHeightOf(piece.style) !== lineHeightOf(base) || piece.style.fontFamily !== base.fontFamily);
    if (text === '') {
      // An empty paragraph is as tall as text there would be.
      const first = firsts[index] as CharacterStyle;
      return lineHeightOf(first) === lineHeightOf(base) ? '&#8203;' : `<span class="${sheet.classFor([['display', 'inline-block'], ['line-height', px(lineHeightOf(first))], ['vertical-align', 'top']], `${hint} line`)}">&#8203;</span>`;
    }
    const body = pieces
      .map((piece) => {
        const changes = piece.range || mixed ? styleChanges(piece.style, base, opacity) : [];
        if (uneven) changes.push(['line-height', px(lineHeightOf(piece.style))]);
        const cls = sheet.classFor(changes, `${hint} text`);
        const attribute = cls ? ` class="${cls}"` : '';
        const target = piece.style.hyperlink && href ? href(piece.style.hyperlink) : null;
        const content = escapeHtml(piece.text);
        if (target) return `<a${attribute} href="${escapeHtml(target)}"${externalAttributes(target)}>${content}</a>`;
        return cls ? `<span${attribute}>${content}</span>` : content;
      })
      .join('');
    return uneven ? `<span class="${sheet.classFor([['display', 'block'], ['line-height', '0']], `${hint} lines`)}">${body}</span>` : body;
  };

  const simple = paragraphs.length === 1 && firsts[0]?.listType === 'NONE' && (firsts[0]?.indentLevel ?? 0) === 0;
  const trimmed = node.leadingTrim === 'CAP_HEIGHT' && layout.lines.length > 0;
  const placed = node.textAutoResize === 'NONE' && node.verticalAlign !== 'TOP';
  if (simple && !trimmed && !placed) {
    // Which way the line is put together, as the canvas does it.
    if (directions[0] === 'rtl') out.push(['direction', 'rtl']);
    if (node.paragraphIndent) out.push(['text-indent', px(node.paragraphIndent)]);
    return { declarations: out, html: inline(0), blocks: false, split: inParts !== null };
  }

  // Paragraphs one under another; the space between them is each one's own.
  if (!trimmed && !placed) out.push(['display', 'block']);
  else {
    out.push(['display', 'flex'], ['flex-direction', 'column'], ['align-items', 'stretch']);
    if (placed) out.push(['justify-content', node.verticalAlign === 'MIDDLE' ? 'center' : 'flex-end']);
  }
  const levelStep = Math.round(node.fontSize * 1.5);
  const markerGap = node.fontSize * 0.5;
  const spare = placed ? (node.height - layout.height) / (node.verticalAlign === 'MIDDLE' ? 2 : 1) : 0;
  const trim = trimmed ? trimOf(layout.lines, layout.height, spare) : null;
  const counters: number[] = [];
  const blocks = paragraphs.map((_, index) => {
    const first = firsts[index] as CharacterStyle;
    const list = first.listType !== 'NONE';
    const level = Math.max(0, Math.min(4, Math.round(first.indentLevel)));
    const side = directions[index] === 'rtl' ? 'right' : 'left';
    const block: Declarations = [];
    const inset = (list ? layout.indent : 0) + level * levelStep;
    if (inset > 0) block.push([`padding-${side}`, px(inset)]);
    if (!list && node.paragraphIndent) block.push(['text-indent', px(node.paragraphIndent)]);
    if (index < paragraphs.length - 1) {
      const both = list && firsts[index + 1]?.listType !== 'NONE';
      const space = both && node.listSpacing !== undefined ? node.listSpacing : (first.paragraphSpacing ?? node.paragraphSpacing ?? 0);
      if (space > 0) block.push(['margin-bottom', px(space)]);
    }
    if (trim && index === 0) block.push(['margin-top', px(trim.top)]);
    if (trim && index === paragraphs.length - 1) block.push(['margin-bottom', px(trim.bottom)]);
    let marker = '';
    if (list) {
      counters.length = level + 1;
      counters[level] = (counters[level] ?? 0) + 1;
      block.push(['position', 'relative']);
      const look: Declarations = [...styleChanges({ ...first, textDecoration: base.textDecoration }, base, opacity), ['line-height', px(lineHeightOf(first))]];
      // The marker ends a gap before the text, on its first line.
      const end = side === 'left' ? 'right' : 'left';
      look.push(['position', 'absolute'], ['top', '0'], [end, `calc(100% - ${num(inset - markerGap)}px)`], ['white-space', 'pre'], ['text-indent', '0'], ['text-decoration', 'none']);
      const moves = inParts?.markers[index];
      marker = `<span class="${sheet.classFor(look, `${hint} marker`)}${moves ? ` ${moves}` : ''}">${listMarker(first.listType, level, counters[level] as number)}</span>`;
    } else counters.length = 0;
    const cls = sheet.classFor(block, `${hint} paragraph`);
    return `<p${cls ? ` class="${cls}"` : ''}${directions[index] === 'rtl' ? ' dir="rtl"' : ''}>${marker}${inline(index)}</p>`;
  });
  return { declarations: out, html: blocks.join(''), blocks: true, split: inParts !== null };
}

/** How far the first and last lines of a trimmed text reach beyond its box, as negative margins. `offset` is how far down its box the text starts. */
function trimOf(lines: readonly { top: number; height: number }[], height: number, offset: number): { top: number; bottom: number } {
  const first = lines[0] as { top: number };
  const last = lines[lines.length - 1] as { top: number; height: number };
  const over = last.top + last.height - first.top - height;
  const top = Math.max(0, offset - first.top);
  return { top: -top, bottom: -Math.max(0, over - top) };
}

/** The faces a text is set in: its own and its stretches'. */
export function textFonts(node: TextNode): { family: string; weight: number; italic: boolean }[] {
  return [baseCharacterStyle(node), ...node.styleRanges.map((range) => rangeCharacterStyle(node, range))].map((style) => ({ family: style.fontFamily, weight: style.fontWeight, italic: style.italic }));
}

/** A link that leaves the site opens in a new tab, and is not told where from. */
export function externalAttributes(target: string): string {
  return /^https?:/i.test(target) ? ' target="_blank" rel="noopener noreferrer"' : '';
}
