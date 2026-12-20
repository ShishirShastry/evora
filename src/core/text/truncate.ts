/**
 * Text truncation and max lines: which of a text's lines are kept, and how
 * the last one kept is cut short with an ellipsis. The text layout calls this
 * on its lines before it places them, so that a text that hugs its height is
 * exactly as tall as what it shows.
 */

/** A styled piece of a line. */
export interface StyledPart<S> {
  text: string;
  style: S;
}

/** The ellipsis put where text was cut. */
export const ELLIPSIS = '\u2026';

/** How many of `heights` lines are kept: no more than `maxLines`, and when truncating in a box of a given height, those that fit (at least one). */
export function keptLineCount(heights: readonly number[], maxLines: number | null | undefined, boxHeight: number | null): number {
  let count = heights.length;
  if (maxLines !== null && maxLines !== undefined && maxLines >= 1) count = Math.min(count, Math.floor(maxLines));
  if (boxHeight !== null) {
    let used = 0;
    let fits = 0;
    for (let i = 0; i < count; i++) {
      used += heights[i] as number;
      if (used > boxHeight + 0.5) break;
      fits++;
    }
    count = Math.max(1, fits);
  }
  return Math.min(count, heights.length);
}

type Char<S> = { char: string; style: S };

const charsOf = <S>(parts: readonly StyledPart<S>[]): Char<S>[] => parts.flatMap((part) => Array.from(part.text).map((char) => ({ char, style: part.style })));

function partsFrom<S>(chars: readonly Char<S>[]): StyledPart<S>[] {
  const out: StyledPart<S>[] = [];
  for (const { char, style } of chars) {
    const last = out[out.length - 1];
    if (last && last.style === style) last.text += char;
    else out.push({ text: char, style });
  }
  return out;
}

/**
 * A line cut short at its end so that it and an ellipsis (in the style of the
 * last character kept) fit `width`. Spaces before the ellipsis are dropped.
 */
export function truncateEnd<S>(parts: readonly StyledPart<S>[], width: number, measure: (parts: readonly StyledPart<S>[]) => number): StyledPart<S>[] {
  const chars = charsOf(parts);
  const fallback = chars[chars.length - 1]?.style ?? (parts[0]?.style as S);
  for (let keep = chars.length; keep >= 0; keep--) {
    let head = chars.slice(0, keep);
    while (head.length > 0 && /\s/.test((head[head.length - 1] as Char<S>).char)) head = head.slice(0, -1);
    const style = head[head.length - 1]?.style ?? fallback;
    const candidate = [...partsFrom(head), { text: ELLIPSIS, style }];
    if (keep === 0 || measure(candidate) <= width + 0.01) return partsFrom(charsOf(candidate));
  }
  return [{ text: ELLIPSIS, style: fallback }];
}

/**
 * The start of `head` and the end of `tail` with an ellipsis between, as much
 * of each as fits `width`, taking from the end and the start in turn: for file
 * names and paths, where the end says as much as the start.
 */
export function truncateMiddle<S>(head: readonly StyledPart<S>[], tail: readonly StyledPart<S>[], width: number, measure: (parts: readonly StyledPart<S>[]) => number): StyledPart<S>[] {
  const first = charsOf(head);
  const last = charsOf(tail);
  let h = first.length;
  let t = last.length;
  const build = (): StyledPart<S>[] => {
    const style = first[h - 1]?.style ?? last[last.length - t]?.style ?? (head[0]?.style as S);
    return partsFrom([...first.slice(0, h), { char: ELLIPSIS, style }, ...last.slice(last.length - t)]);
  };
  // Whichever side is longer gives up a character, the start winning a tie, so that both stay about as long.
  while ((h > 0 || t > 0) && measure(build()) > width + 0.01) {
    if (t === 0 || (h > 0 && h > t)) h--;
    else t--;
  }
  return build();
}
