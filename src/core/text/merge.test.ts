import { describe, expect, it } from 'vitest';
import { mergeTextContent, moveOffset, textHunks } from './merge';

const plain = (characters: string) => ({ characters, styleRanges: [] });
const merged = (base: string, local: string, remote: string, resent = false): string => mergeTextContent(plain(base), plain(local), plain(remote), resent).characters;

describe('merging two changes to one text', () => {
  it('keeps what both typed', () => {
    expect(merged('report', 'Annual report', 'report 2026')).toBe('Annual report 2026');
    expect(merged('one two three', 'one three', 'one two three four')).toBe('one three four');
    expect(merged('', 'ab', 'cd')).toBe('abcd');
    expect(merged('Hi 👋', 'Hi 👋!', 'Hi 👍')).toContain('👍');
  });

  it('keeps both replacements of the same word side by side', () => {
    expect(merged('a red box', 'a blue box', 'a green box')).toMatch(/blue.*green/);
  });

  it('puts in once what was sent already', () => {
    expect(merged('Hello', 'Hello!?', 'Hello!', true)).toBe('Hello!?');
  });

  it('gives the same text whichever changes are taken in, for random edits', () => {
    let seed = 7;
    const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    const edit = (text: string, letter: string): string => {
      const at = random(text.length + 1);
      return random(3) === 0 ? text.slice(0, at) + text.slice(at + 2) : text.slice(0, at) + letter + text.slice(at);
    };
    for (let i = 0; i < 300; i++) {
      const base = 'the quick brown fox jumps';
      const local = edit(edit(base, 'X'), 'X');
      const remote = edit(edit(base, 'Y'), 'Y');
      const count = (text: string, letter: string): number => text.split(letter).length;
      const out = merged(base, local, remote);
      expect(count(out, 'X')).toBe(count(local, 'X'));
      expect(count(out, 'Y')).toBe(count(remote, 'Y'));
      expect(merged(base, local, base)).toBe(local);
      expect(merged(base, base, remote)).toBe(remote);
    }
  });

  it('merges styles by character', () => {
    const base = plain('red and blue');
    const local = { characters: 'red and blue', styleRanges: [{ start: 0, end: 3, fontWeight: 700 }] };
    const remote = { characters: 'so red and blue', styleRanges: [{ start: 11, end: 15, italic: true }] };
    expect(mergeTextContent(base, local as never, remote as never).styleRanges).toEqual([
      { start: 3, end: 6, fontWeight: 700 },
      { start: 11, end: 15, italic: true },
    ]);
  });

  it('keeps the caret with the characters it was at', () => {
    const hunks = textHunks('Hello world', 'Oh Hello big world');
    expect(moveOffset(hunks, 5)).toBe(8);
    expect(moveOffset(hunks, 11)).toBe(18);
  });
});
