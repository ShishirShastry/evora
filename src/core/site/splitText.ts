import type { GradientPaint, TextNode } from '../document/schema';
import { splitRanks, textParts, type TextPiece } from '../prototype/textSplit';
import type { TextSplit } from '../document/motionTypes';
import { displayText, layoutText, type TextMeasurer, type TextRun } from '../text/layout';
import type { CharacterStyle } from '../text/ranges';
import { escapeHtml, linearGradient, num, px, type Declarations, type StyleSheet } from './css';

/**
 * A text that is animated by letter, word or line, as HTML: each part is an
 * element of its own that can be moved, turned and faded. They are cut from
 * the text as it is laid out in the design. Letters of a word stay together
 * on a line and keep their kerning, spaces between words stay text, so that
 * lines still break where there is room; a text by lines keeps the design's
 * lines.
 */

export interface SplitHtml {
  /** What is in each paragraph. */
  paragraphs: string[];
  /** The class of each paragraph's bullet or number, or null. */
  markers: (string | null)[];
}

/** A text's parts by paragraph; null when what is shown is not the whole text (it is cut short), which cannot be split. */
export function splitTextHtml(
  node: TextNode,
  split: Pick<TextSplit, 'by' | 'order'>,
  sheet: StyleSheet,
  measurer: TextMeasurer,
  hint: string,
  /** The class that animates a part, by how many delays it waits. */
  classOf: (rank: number) => string,
  /** A stretch in its own style, given what it looks like and its content in HTML. */
  styled: (style: CharacterStyle, html: string) => string,
): SplitHtml | null {
  const layout = layoutText(node, measurer);
  const { parts, pieces } = textParts(layout, split.by, measurer, node.language);
  const ranks = splitRanks(parts.length, split.order);
  const text = displayText(node);
  const count = text.split('\n').length;
  const out: SplitHtml = { paragraphs: Array.from({ length: count }, () => ''), markers: Array.from({ length: count }, () => null) };
  const gradient = node.fills.filter((paint) => paint.visible && paint.opacity > 0).pop();
  const inkOf = (part: number): Declarations => {
    if (gradient?.type !== 'GRADIENT_LINEAR') return [];
    const { center, width, height } = parts[part] as (typeof parts)[number];
    // The part of the text's gradient that is behind it.
    return [
      ['background-image', linearGradient(gradient as GradientPaint, node.width, node.height)],
      ['background-size', `${px(node.width)} ${px(node.height)}`],
      ['background-position', `${px(width / 2 - center.x)} ${px(height / 2 - center.y)}`],
      ['background-repeat', 'no-repeat'],
      ['-webkit-background-clip', 'text'],
      ['background-clip', 'text'],
      ['-webkit-text-fill-color', 'transparent'],
    ];
  };
  const partClass = (part: number, more: Declarations): string => `${sheet.classFor([['display', 'inline-block'], ['white-space', 'pre'], ['text-indent', '0'], ...more, ...inkOf(part)], `${hint} part`)} ${classOf(ranks[part] as number)}`;

  let cursor = 0;
  let paragraph = 0;
  for (let index = 0; index < layout.lines.length; index++) {
    const line = layout.lines[index] as (typeof layout.lines)[number];
    // What is between this line and the one before: the end of a paragraph, or the space a line was broken at.
    let gap = '';
    while (cursor < text.length && !text.startsWith(line.text, cursor)) {
      const char = text[cursor] as string;
      if (!/\s/.test(char)) return null;
      cursor++;
      if (char === '\n') {
        paragraph++;
        gap = '';
      } else gap += char;
    }
    // An empty line stands for an empty paragraph: only the paragraph's end is before it.
    if (line.text === '' && index > 0 && text[cursor] === '\n') {
      cursor++;
      paragraph++;
      gap = '';
    }
    if (!text.startsWith(line.text, cursor)) return null;
    cursor += line.text.length;
    const own = pieces.filter((piece) => piece.line === index);
    const marker = own.find((piece) => piece.source === line.marker);
    if (marker) out.markers[paragraph] = classOf(ranks[marker.part] as number);
    const spoken = own.filter((piece) => piece !== marker);
    if (spoken.length === 0) continue;
    let html = '';
    if (split.by === 'LINE') {
      const spread = node.textAlign === 'JUSTIFIED' && line.runs.length > 1 && line.width >= node.width - 0.5;
      const content = line.runs.map((run) => styled(run.style, escapeHtml(run.text))).join('');
      const first = out.paragraphs[paragraph] === '';
      const holder = sheet.classFor([['display', 'block'], ['white-space', 'nowrap'], ...(first ? [] : ([['text-indent', '0']] as Declarations))], `${hint} line`);
      html = `<span class="${holder}"><span class="${partClass((spoken[0] as TextPiece).part, spread ? [['width', '100%'], ['white-space', 'nowrap'], ['text-align-last', 'justify']] : [])}">${content}</span></span>`;
    } else html = `${escapeHtml(gap)}${lineHtml(spoken, line.direction)}`;
    out.paragraphs[paragraph] += html;
  }
  if (text.slice(cursor).trim() !== '') return null;
  return out;

  /** The parts of a line, words kept whole, with each stretch that runs the other way put in an element of its own. */
  function lineHtml(line: readonly TextPiece[], direction: 'ltr' | 'rtl'): string {
    const runs: { run: TextRun; pieces: TextPiece[] }[] = [];
    for (const piece of line) {
      const last = runs[runs.length - 1];
      if (last && last.run === piece.source) last.pieces.push(piece);
      else runs.push({ run: piece.source, pieces: [piece] });
    }
    let html = '';
    for (let i = 0; i < runs.length; i++) {
      // Runs that follow each other against the line's direction belong together.
      const against = (a: TextRun, b: TextRun): boolean => (direction === 'rtl' ? b.x > a.x : b.x < a.x);
      let to = i;
      while (to + 1 < runs.length && against((runs[to] as { run: TextRun }).run, (runs[to + 1] as { run: TextRun }).run)) to++;
      const way = to > i ? (direction === 'rtl' ? 'ltr' : 'rtl') : null;
      let group = '';
      for (let k = i; k <= to; k++) {
        const { run, pieces: cut } = runs[k] as (typeof runs)[number];
        const inner = words(cut);
        const own = run.direction ?? 'ltr';
        group += own !== (way ?? direction) ? `<span dir="${own}">${inner}</span>` : inner;
      }
      html += way ? `<span dir="${way}">${group}</span>` : group;
      i = to;
    }
    return html;
  }

  /** The parts of one run. */
  function words(run: readonly TextPiece[]): string {
    let html = '';
    let word = '';
    let inWord = 0;
    const flush = (): void => {
      if (word !== '') html += inWord > 1 ? `<span class="${sheet.classFor([['white-space', 'nowrap']], 'word')}">${word}</span>` : word;
      word = '';
      inWord = 0;
    };
    run.forEach((piece, index) => {
      const { text: all, style } = piece.run;
      const shown = all.trimEnd();
      const space = all.slice(shown.length);
      // A line under a space is drawn with the part before it.
      const underlined = style.textDecoration !== 'NONE';
      if (shown === '' && !underlined) {
        flush();
        html += escapeHtml(all);
        return;
      }
      // Browsers round the width of each element up to a 64th of a pixel: enough, over many letters, to break a full line early.
      const more: Declarations = [['margin-inline-end', '-0.016px']];
      const before = run[index - 1];
      if (before) {
        // Where the letters are closer together (or further apart) than each by itself would be.
        const kerning = piece.run.direction === 'rtl' ? before.run.x - widthOf(before) + before.run.width - (piece.run.x + piece.run.width) : piece.run.x - (before.run.x + widthOf(before));
        if (Math.abs(kerning) >= 0.01) more.push(['margin-inline-start', `${num(kerning, 3)}px`]);
      }
      word += `<span class="${partClass(piece.part, more)}">${styled(style, escapeHtml(underlined ? all : shown))}</span>`;
      inWord++;
      if (space !== '') {
        flush();
        if (!underlined) html += escapeHtml(space);
      }
    });
    flush();
    return html;
  }

  /** How wide a piece is as it is written: its letters and then its space, which are not in one element. */
  function widthOf({ run }: TextPiece): number {
    const shown = run.text.trimEnd();
    if (shown === run.text || run.style.textDecoration !== 'NONE') return run.width;
    return (shown === '' ? 0 : measurer.width(shown, run.style)) + measurer.width(run.text.slice(shown.length), run.style);
  }
}
