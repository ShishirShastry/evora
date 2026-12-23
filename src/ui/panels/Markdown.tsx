import type { ReactNode } from 'react';
import { safeUrl } from '../../core';

/**
 * The Markdown a note or a component's description may use: **bold**,
 * *italic* (also _italic_), `code`, [links](https://…) (only addresses that
 * are safe to follow), lists of lines that start with "- " or "1. ", and
 * headings. Everything else is plain text: nothing is ever read as HTML.
 *
 * The text comes from files made by anyone, so every part of a pattern has a
 * longest length: a text of a million brackets takes no longer than another.
 */

const INLINE = /(\*\*[^*\n]{1,1000}\*\*|__[^_\n]{1,1000}__|\*[^*\s][^*\n]{0,1000}\*|(?<![\p{L}\p{N}_])_[^_\s][^_\n]{0,1000}_(?![\p{L}\p{N}_])|`[^`\n]{1,1000}`|\[[^[\]\n]{1,500}\]\([^()\s]{1,2000}\))/gu;

/** The most of a text that is read as Markdown and shown. */
const LONGEST = 20_000;

export function inlineMarkdown(text: string, keyPrefix = '', deep = 0): ReactNode[] {
  // Bold in a link, a link in bold: two levels, which is all anyone writes.
  const inside = (part: string, key: string): ReactNode => (deep < 2 ? inlineMarkdown(part, `${key}-`, deep + 1) : part);
  const out: ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(INLINE)) {
    const token = match[0];
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const key = `${keyPrefix}${index++}`;
    if (token.startsWith('**') || token.startsWith('__')) out.push(<strong key={key}>{inside(token.slice(2, -2), key)}</strong>);
    else if (token.startsWith('`')) out.push(<code key={key} className="rounded-[4px] bg-bg/60 px-1 font-mono text-[11px]">{token.slice(1, -1)}</code>);
    else if (token.startsWith('[')) {
      const close = token.indexOf('](');
      const label = inside(token.slice(1, close), key);
      const url = safeUrl(token.slice(close + 2, -1));
      out.push(url ? <a key={key} href={url} target="_blank" rel="noreferrer noopener" title={url} className="text-accent underline-offset-2 hover:underline">{label}</a> : <span key={key}>{label}</span>);
    } else out.push(<em key={key}>{inside(token.slice(1, -1), key)}</em>);
    last = at + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const BULLET = /^\s*[-*] /;
const NUMBER = /^\s*(\d{1,6})[.)] /;
const HEADING = /^#{1,6} /;

export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; start: number; items: string[] } | null = null;
  const flush = (): void => {
    if (!list) return;
    const at = blocks.length;
    const items = list.items.map((item, i) => <li key={i}>{inlineMarkdown(item, `${at}-${i}-`)}</li>);
    blocks.push(
      list.ordered ? (
        <ol key={`l${at}`} start={list.start} className="m-0 list-decimal pl-5">
          {items}
        </ol>
      ) : (
        <ul key={`l${at}`} className="m-0 list-disc pl-4">
          {items}
        </ul>
      ),
    );
    list = null;
  };
  for (const line of text.slice(0, LONGEST).split('\n')) {
    const number = NUMBER.exec(line);
    if (number || BULLET.test(line)) {
      const ordered = number !== null;
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, start: ordered ? Number(number[1]) : 1, items: [] };
      list.items.push(line.replace(ordered ? NUMBER : BULLET, ''));
      continue;
    }
    flush();
    if (HEADING.test(line)) blocks.push(<p key={`h${blocks.length}`} className="m-0 font-semibold">{inlineMarkdown(line.replace(HEADING, ''), `${blocks.length}-`)}</p>);
    else if (line.trim() !== '') blocks.push(<p key={`p${blocks.length}`} className="m-0">{inlineMarkdown(line, `${blocks.length}-`)}</p>);
  }
  flush();
  return <div className={className}>{blocks}</div>;
}

/** Whether a text is written with any of this, so that it looks different shown than typed. */
export function hasMarkdown(text: string): boolean {
  const read = text.slice(0, LONGEST);
  return read.search(INLINE) >= 0 || read.split('\n').some((line) => BULLET.test(line) || NUMBER.test(line) || HEADING.test(line));
}

/** The text without the signs, for places that show plain words only (tooltips, one-line lists). */
export function withoutMarkdown(text: string): string {
  const strip = (part: string, deep: number): string =>
    part.replace(INLINE, (token) => {
      const inner = token.startsWith('[') ? token.slice(1, token.indexOf('](')) : token.startsWith('**') || token.startsWith('__') ? token.slice(2, -2) : token.slice(1, -1);
      return deep < 2 && !token.startsWith('`') ? strip(inner, deep + 1) : inner;
    });
  return strip(text.slice(0, LONGEST), 0)
    .split('\n')
    .map((line) => line.replace(HEADING, ''))
    .join('\n');
}
