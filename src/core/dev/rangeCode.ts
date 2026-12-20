import type { TextNode, TextRangeStyle } from '../document/schema';
import { featureSettingsCss } from '../text/opentype';
import { composeColor, kotlinString, swiftColor, swiftString } from './code';
import { composeFont, iosNumber } from './options';

/**
 * Text with parts styled differently (`styleRanges`) in SwiftUI and Jetpack
 * Compose code: SwiftUI as an `AttributedString` built part by part (font,
 * colour, underline, strikethrough, kerning, links), Compose as
 * `buildAnnotatedString` with a `SpanStyle` (and `LinkAnnotation.Url`) for
 * each part. What a part changes that neither can say for part of a text
 * (line height, OpenType features or axes in SwiftUI) is written as a comment.
 * code.ts calls `swiftStyledText` and `composeStyledText`; null means the
 * text is styled all alike and is written as before.
 */

/** A stretch of a text with one style: only what differs from the layer. */
export interface StyledRun {
  text: string;
  style: TextRangeStyle;
}

const KEYS = ['fontFamily', 'fontSize', 'fontWeight', 'italic', 'letterSpacing', 'letterSpacingPercent', 'textDecoration', 'color', 'lineHeight', 'lineHeightPercent', 'hyperlink', 'fontFeatures', 'fontVariations'] as const;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The text's characters cut where their style changes, each part with what it changes; neighbours alike are joined. */
export function styledRuns(node: TextNode): StyledRun[] {
  const length = node.characters.length;
  const cuts = new Set<number>([0, length]);
  for (const range of node.styleRanges) {
    cuts.add(Math.max(0, Math.min(length, range.start)));
    cuts.add(Math.max(0, Math.min(length, range.end)));
  }
  const points = [...cuts].sort((a, b) => a - b);
  const runs: StyledRun[] = [];
  for (let index = 0; index + 1 < points.length; index++) {
    const from = points[index] as number;
    const to = points[index + 1] as number;
    if (to <= from) continue;
    // Later ranges win where ranges overlap, as they are applied in order.
    const merged: TextRangeStyle = {};
    for (const range of node.styleRanges) if (range.start <= from && range.end >= to) Object.assign(merged, range);
    const style: TextRangeStyle = {};
    for (const key of KEYS) {
      const value = merged[key];
      if (value === undefined) continue;
      if (key in node && same(value, (node as unknown as Record<string, unknown>)[key])) continue;
      (style as Record<string, unknown>)[key] = value;
    }
    const text = node.characters.slice(from, to);
    const last = runs[runs.length - 1];
    if (last && same(last.style, style)) last.text += text;
    else runs.push({ text, style });
  }
  return runs;
}

/** Whether a text has parts styled differently from the rest. */
export function hasStyledRuns(node: TextNode): boolean {
  return styledRuns(node).some((run) => Object.keys(run.style).length > 0);
}

/** A link SwiftUI and Compose can open: web, mail and phone addresses. */
function openable(link: string | undefined): string | null {
  const trimmed = link?.trim() ?? '';
  return /^(https?:\/\/|mailto:|tel:)[^\s]+$/i.test(trimmed) ? trimmed : null;
}

const SWIFT_WEIGHTS: Record<number, string> = { 100: 'ultraLight', 200: 'thin', 300: 'light', 400: 'regular', 500: 'medium', 600: 'semibold', 700: 'bold', 800: 'heavy', 900: 'black' };
const short = (text: string): string => (text.length > 24 ? `${text.slice(0, 24)}…` : text).replace(/\s+/g, ' ');

/** What a part changes that cannot be said for part of a text, as a note. */
function notes(node: TextNode, style: TextRangeStyle, swift: boolean): string[] {
  const out: string[] = [];
  if (style.lineHeightPercent !== undefined) out.push(`line height ${style.lineHeightPercent}%`);
  else if (style.lineHeight !== undefined) out.push(`line height ${style.lineHeight}`);
  if (swift && style.fontFeatures && Object.keys(style.fontFeatures).length > 0) out.push(`OpenType features ${Object.entries(style.fontFeatures).map(([tag, value]) => `${tag} ${value}`).join(', ')}`);
  if (style.fontVariations && Object.keys(style.fontVariations).length > 0) out.push(`axes ${Object.entries(style.fontVariations).map(([tag, value]) => `${tag} ${value}`).join(', ')}`);
  if (style.hyperlink && !openable(style.hyperlink)) out.push(`link to ${style.hyperlink}`);
  void node;
  return out;
}

/** SwiftUI: the `Text(…)` line(s) for a text with parts styled differently; null when it is styled all alike. */
export function swiftStyledText(node: TextNode): string[] | null {
  const runs = styledRuns(node);
  if (!runs.some((run) => Object.keys(run.style).length > 0)) return null;
  const lines = ['Text({', '    var text = AttributedString()'];
  runs.forEach((run, index) => {
    const style = run.style;
    if (Object.keys(style).length === 0) {
      lines.push(`    text += AttributedString(${swiftString(run.text)})`);
      return;
    }
    const part = `part${index + 1}`;
    for (const note of notes(node, style, true)) lines.push(`    // “${short(run.text)}”: ${note} (SwiftUI cannot set it for part of a text)`);
    lines.push(`    var ${part} = AttributedString(${swiftString(run.text)})`);
    if (style.fontFamily !== undefined || style.fontSize !== undefined || style.fontWeight !== undefined || style.italic !== undefined) {
      const weight = style.fontWeight ?? node.fontWeight;
      const italic = style.italic ?? node.italic;
      lines.push(`    ${part}.font = .custom(${swiftString(style.fontFamily ?? node.fontFamily)}, size: ${iosNumber(style.fontSize ?? node.fontSize)})${weight !== 400 ? `.weight(.${SWIFT_WEIGHTS[weight] ?? 'regular'})` : ''}${italic ? '.italic()' : ''}`);
    }
    if (style.color) lines.push(`    ${part}.foregroundColor = ${swiftColor(style.color)}`);
    if (style.textDecoration === 'UNDERLINE') lines.push(`    ${part}.underlineStyle = .single`);
    if (style.textDecoration === 'STRIKETHROUGH') lines.push(`    ${part}.strikethroughStyle = .single`);
    if (style.textDecoration === 'NONE') lines.push(`    ${part}.underlineStyle = nil`, `    ${part}.strikethroughStyle = nil`);
    const size = style.fontSize ?? node.fontSize;
    const kerning = style.letterSpacingPercent !== undefined ? (style.letterSpacingPercent / 100) * size : style.letterSpacing;
    if (kerning !== undefined) lines.push(`    ${part}.kern = ${iosNumber(kerning)}`);
    const link = openable(style.hyperlink);
    if (link) lines.push(`    ${part}.link = URL(string: ${swiftString(link)})`);
    lines.push(`    text += ${part}`);
  });
  lines.push('    return text', '}())');
  return lines;
}

/** Compose: the `text = buildAnnotatedString { … },` argument for a text with parts styled differently; null when it is styled all alike. */
export function composeStyledText(node: TextNode): string[] | null {
  const runs = styledRuns(node);
  if (!runs.some((run) => Object.keys(run.style).length > 0)) return null;
  const lines = ['    text = buildAnnotatedString {'];
  for (const run of runs) {
    const style = run.style;
    if (Object.keys(style).length === 0) {
      lines.push(`        append(${kotlinString(run.text)})`);
      continue;
    }
    for (const note of notes(node, style, false)) lines.push(`        // “${short(run.text)}”: ${note} (not set for part of a text)`);
    const span: string[] = [];
    if (style.color) span.push(`color = ${composeColor(style.color)}`);
    if (style.fontSize !== undefined) span.push(`fontSize = ${composeFont(style.fontSize)}`);
    if (style.fontWeight !== undefined) span.push(`fontWeight = FontWeight.W${style.fontWeight}`);
    if (style.italic !== undefined) span.push(`fontStyle = FontStyle.${style.italic ? 'Italic' : 'Normal'}`);
    if (style.fontFamily !== undefined) span.push(`fontFamily = FontFamily(Font(R.font.${style.fontFamily.toLowerCase().replace(/[^a-z0-9]+/g, '_')}))`);
    const size = style.fontSize ?? node.fontSize;
    if (style.letterSpacingPercent !== undefined) span.push(`letterSpacing = ${composeFont((style.letterSpacingPercent / 100) * size)}`);
    else if (style.letterSpacing !== undefined) span.push(`letterSpacing = ${composeFont(style.letterSpacing)}`);
    if (style.textDecoration !== undefined) span.push(`textDecoration = TextDecoration.${style.textDecoration === 'UNDERLINE' ? 'Underline' : style.textDecoration === 'STRIKETHROUGH' ? 'LineThrough' : 'None'}`);
    const features = featureSettingsCss(style.fontFeatures);
    if (features) span.push(`fontFeatureSettings = ${kotlinString(features)}`);
    const link = openable(style.hyperlink);
    let indent = '        ';
    if (link) {
      lines.push(`${indent}withLink(LinkAnnotation.Url(${kotlinString(link)})) {`);
      indent += '    ';
    }
    if (span.length > 0) {
      lines.push(`${indent}withStyle(SpanStyle(${span.join(', ')})) {`, `${indent}    append(${kotlinString(run.text)})`, `${indent}}`);
    } else lines.push(`${indent}append(${kotlinString(run.text)})`);
    if (link) lines.push('        }');
  }
  lines.push('    },');
  return lines;
}
