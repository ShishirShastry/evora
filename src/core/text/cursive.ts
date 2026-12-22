import { graphemes } from './layout';

/**
 * Letters that join to their neighbours, for where text is drawn a letter at
 * a time (along a path). A letter by itself would take the form it has alone;
 * a zero-width joiner on a side makes the font draw it as if joined there.
 */

const JOINER = '\u200d';
/** Put after a text to measure it as if a letter it joins to came next. The mark keeps the joiner in the right-to-left text it follows. */
export const JOINS_NEXT = '\u200d\u200f';
/** Scripts whose letters change with what is beside them, so that a font's plain glyph for each character is not enough. */
const COMPLEX = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Nko}\p{Script=Mongolian}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Lao}]/u;
const JOINING = /^[\p{Script=Arabic}\u0640]/u;
/** Arabic letters that never join (hamza, digits, signs), and those that join only to the letter before. */
const NEVER = /^[\u0600-\u061f\u0621\u0660-\u066d\u0674\u06d4\u06dd\u06de\u06e5\u06e6\u06e9\u06f0-\u06f9\u06fd\u06fe\ufb50-\ufdff\ufe70-\ufefc]/u;
const ONLY_BEFORE = /^[\u0622-\u0625\u0627\u0629\u062f-\u0632\u0648\u0671-\u0673\u0675-\u0677\u0688-\u0699\u06c0\u06c3-\u06cb\u06cd\u06cf\u06d2\u06d3\u06d5\u06ee\u06ef\u0759-\u075b\u076b\u076c\u0771\u0773\u0774\u0778\u0779]/u;

/** Whether a text needs its font's shaping rules to be drawn right. */
export const needsLetterForms = (text: string): boolean => COMPLEX.test(text);

const joinsBefore = (letter: string | undefined): boolean => letter !== undefined && JOINING.test(letter) && !NEVER.test(letter);
const joinsAfter = (letter: string | undefined): boolean => joinsBefore(letter) && !ONLY_BEFORE.test(letter as string) && !(LAM.test(letter as string) && ALEF.test((letter as string).replace(/^.\p{M}*/u, '')));

/** Lam followed by an alef, which fonts draw as one. */
const LAM = /^\u0644/u;
const ALEF = /^[\u0622\u0623\u0625\u0627]/u;

/**
 * The letters of a text one at a time, each as it has to be written to keep
 * the form it has in the text, and whether it joins to the one after it.
 */
export function lettersAlone(text: string): { letter: string; shown: string; joined: boolean }[] {
  const letters: string[] = [];
  for (const letter of graphemes(text)) {
    const last = letters[letters.length - 1];
    if (last !== undefined && LAM.test(last) && ALEF.test(letter)) letters[letters.length - 1] = last + letter;
    else letters.push(letter);
  }
  return letters.map((letter, i) => {
    const before = joinsBefore(letter) && joinsAfter(letters[i - 1]);
    const after = joinsAfter(letter) && joinsBefore(letters[i + 1]);
    return { letter, joined: after, shown: `${before ? JOINER : ''}${letter}${after ? JOINER : ''}` };
  });
}
