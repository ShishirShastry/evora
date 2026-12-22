import type { TextStyleRange } from '../document/schema';

/**
 * Merging two people's changes to one text. Both began from the same text
 * (`base`); what each of them put in and took out is found and all of it is
 * done: characters either of them deleted are gone, and characters either of
 * them typed are kept. Two insertions at the very same place are both kept,
 * `local`'s first.
 */

/** One change to a text: `removed` characters from `at` on are replaced by `inserted`. */
export interface TextHunk {
  at: number;
  removed: number;
  inserted: string;
}

/** The parts of a text layer that its characters and their styles are kept in. */
export interface TextContent {
  characters: string;
  styleRanges: readonly TextStyleRange[];
}

/** Texts changed in more word pairs than this are taken as one replaced part, so that merging stays quick. */
const MAX_PAIRS = 4_000_000;

const isLow = (text: string, at: number): boolean => at > 0 && at < text.length && (text.charCodeAt(at) & 0xfc00) === 0xdc00;

/** The one part in which two texts differ, or null when they are the same. Never splits a character made of two units. */
function trimmed(before: string, after: string, offset = 0): TextHunk | null {
  if (before === after) return null;
  const limit = Math.min(before.length, after.length);
  let head = 0;
  while (head < limit && before[head] === after[head]) head++;
  if (isLow(before, head) || isLow(after, head)) head--;
  let tail = 0;
  while (tail < limit - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  if (tail > 0 && (isLow(before, before.length - tail) || isLow(after, after.length - tail))) tail--;
  return { at: offset + head, removed: before.length - head - tail, inserted: after.slice(head, after.length - tail) };
}

/** The parts of a word are looked at only where the two versions have at least this much of the shorter one in common: otherwise one word took another's place. */
const ALIKE = 0.8;

/** What changed between two rows of pieces, which begin at `at`: the pieces both have, in the longest run, stay. `kept` counts their characters. */
function changesBetween(a: readonly string[], b: readonly string[], at: number): { hunks: TextHunk[]; kept: number } {
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j] ? (table[(i + 1) * width + j + 1] as number) + 1 : Math.max(table[(i + 1) * width + j] as number, table[i * width + j + 1] as number);
    }
  }
  const hunks: TextHunk[] = [];
  let kept = 0;
  let i = 0;
  let j = 0;
  let removed = '';
  let inserted = '';
  const close = (): void => {
    if (removed || inserted) hunks.push({ at, removed: removed.length, inserted });
    at += removed.length;
    removed = '';
    inserted = '';
  };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      close();
      at += (a[i] as string).length;
      kept += (a[i] as string).length;
      i++;
      j++;
    } else if (j >= b.length || (i < a.length && (table[(i + 1) * width + j] as number) >= (table[i * width + j + 1] as number))) removed += a[i++];
    else inserted += b[j++];
  }
  close();
  return { hunks, kept };
}

/**
 * What changed between two texts, in order: found word by word, then within a
 * changed word letter by letter (letters put in at several places), or as the
 * one part that differs where another word took its place.
 */
export function textHunks(before: string, after: string): TextHunk[] {
  const whole = trimmed(before, after);
  if (!whole) return [];
  if (whole.removed === 0 || whole.inserted === '') return [whole];
  const words = (text: string): string[] => text.match(/\s+|[\p{L}\p{N}\p{M}_]+|[^\s\p{L}\p{N}\p{M}_]/gu) ?? [];
  const a = words(before.slice(whole.at, whole.at + whole.removed));
  const b = words(whole.inserted);
  if (a.length * b.length > MAX_PAIRS) return [whole];
  return changesBetween(a, b, whole.at).hunks.flatMap((hunk) => {
    const part = trimmed(before.slice(hunk.at, hunk.at + hunk.removed), hunk.inserted, hunk.at);
    if (!part) return [];
    if (part.removed === 0 || part.inserted === '' || part.removed * part.inserted.length > MAX_PAIRS) return [part];
    const letters = changesBetween([...before.slice(part.at, part.at + part.removed)], [...part.inserted], part.at);
    return letters.kept >= ALIKE * Math.min(part.removed, part.inserted.length) ? letters.hunks : [part];
  });
}

/** Where a place in a text is once the text has been changed. Text put in at that very place comes after it. */
export function moveOffset(hunks: readonly TextHunk[], offset: number): number {
  let shift = 0;
  for (const hunk of hunks) {
    if (hunk.at >= offset) break;
    const end = hunk.at + hunk.removed;
    if (end > offset) return hunk.at + shift + Math.min(offset - hunk.at, hunk.inserted.length);
    shift += hunk.inserted.length - hunk.removed;
  }
  return offset + shift;
}

type Style = Omit<TextStyleRange, 'start' | 'end'>;
interface StyleAt {
  style: Style;
  key: string;
}

/** The style each character has of its own (null for the layer's). */
function stylesOf(content: TextContent): (StyleAt | null)[] {
  const out = new Array<StyleAt | null>(content.characters.length).fill(null);
  for (const range of content.styleRanges) {
    const { start, end, ...style } = range;
    const held = { style, key: JSON.stringify(Object.entries(style).sort(([x], [y]) => (x < y ? -1 : 1))) };
    for (let i = Math.max(0, start); i < Math.min(end, out.length); i++) out[i] = held;
  }
  return out;
}

const same = (a: StyleAt | null | undefined, b: StyleAt | null | undefined): boolean => (a?.key ?? '') === (b?.key ?? '');

/**
 * `local` and `remote`, both made from `base`, as one text. A part whose style
 * only one of them changed gets that style; where both did, it is `local`'s.
 * With `resent`, `remote` may already hold some of what `local` has (it was
 * sent, but the answer never came): the same text put in at the same place by
 * both is then put in once.
 */
export function mergeTextContent(base: TextContent, local: TextContent, remote: TextContent, resent = false): { characters: string; styleRanges: TextStyleRange[] } {
  const ours = textHunks(base.characters, local.characters);
  const theirs = textHunks(base.characters, remote.characters);
  const baseStyles = stylesOf(base);
  const localStyles = stylesOf(local);
  const remoteStyles = stylesOf(remote);
  let characters = '';
  const styles: (StyleAt | null)[] = [];
  const put = (text: string, from: readonly (StyleAt | null)[], at: number): void => {
    characters += text;
    for (let i = 0; i < text.length; i++) styles.push(from[at + i] ?? null);
  };
  let o = 0;
  let t = 0;
  let localAt = 0;
  let remoteAt = 0;
  let oursGone = 0;
  let theirsGone = 0;
  for (let i = 0; i <= base.characters.length; i++) {
    const our = ours[o]?.at === i ? (ours[o++] as TextHunk) : null;
    const their = theirs[t]?.at === i ? (theirs[t++] as TextHunk) : null;
    let shared = 0;
    if (resent && our && their) while (shared < our.inserted.length && our.inserted[shared] === their.inserted[shared]) shared++;
    if (our) {
      put(our.inserted, localStyles, localAt);
      localAt += our.inserted.length;
      oursGone = i + our.removed;
    }
    if (their) {
      put(their.inserted.slice(shared), remoteStyles, remoteAt + shared);
      remoteAt += their.inserted.length;
      theirsGone = i + their.removed;
    }
    if (i === base.characters.length) break;
    const inLocal = i >= oursGone;
    const inRemote = i >= theirsGone;
    if (inLocal && inRemote) {
      characters += base.characters[i];
      const mine = localStyles[localAt];
      styles.push(same(mine, baseStyles[i]) ? (remoteStyles[remoteAt] ?? null) : (mine ?? null));
    }
    if (inLocal) localAt++;
    if (inRemote) remoteAt++;
  }
  const styleRanges: TextStyleRange[] = [];
  for (let i = 0; i < styles.length; ) {
    const held = styles[i] ?? null;
    let end = i + 1;
    while (end < styles.length && same(styles[end], held)) end++;
    if (held) styleRanges.push({ ...held.style, start: i, end } as TextStyleRange);
    i = end;
  }
  return { characters, styleRanges };
}
