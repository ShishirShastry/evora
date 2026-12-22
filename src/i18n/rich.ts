import { createElement, Fragment, type ReactNode } from 'react';
import { lookUp, PLACE, type Forms } from './translate';

/** `translate` for text between tags, whose values can be elements. */
export function translateRich(text: string | Forms, ...values: ReactNode[]): ReactNode {
  const pieces: ReactNode[] = [];
  let from = 0;
  const found = lookUp(text, values);
  for (const match of found.matchAll(PLACE)) {
    if (Number(match[1]) >= values.length) continue;
    if (match.index > from) pieces.push(found.slice(from, match.index));
    pieces.push(values[Number(match[1])]);
    from = match.index + match[0].length;
  }
  if (from < found.length) pieces.push(found.slice(from));
  // Plain text stays plain text: an <option> can hold nothing else.
  if (pieces.every((piece) => piece === null || piece === undefined || typeof piece !== 'object')) {
    return pieces.map((piece) => (piece === null || piece === undefined || typeof piece === 'boolean' ? '' : String(piece))).join('');
  }
  return createElement(Fragment, null, ...pieces);
}
