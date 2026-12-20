import type { ReactNode } from 'react';
import { safeUrl } from '../../core';

/**
 * The little Markdown a note may use: **bold**, *italic*, `code`,
 * [links](https://…) (only addresses that are safe to follow) and lists
 * of lines that start with "- ". Everything else is plain text: nothing in
 * a note is ever read as HTML.
 */

const INLINE = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

export function inlineMarkdown(text: string, keyPrefix = ''): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(INLINE)) {
    const token = match[0];
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const key = `${keyPrefix}${index++}`;
    if (token.startsWith('**')) out.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith('`')) out.push(<code key={key} className="rounded-[4px] bg-bg/60 px-1 font-mono text-[11px]">{token.slice(1, -1)}</code>);
    else if (token.startsWith('[')) {
      const close = token.indexOf('](');
      const label = token.slice(1, close);
      const url = safeUrl(token.slice(close + 2, -1));
      out.push(url ? <a key={key} href={url} target="_blank" rel="noreferrer noopener" className="text-accent underline-offset-2 hover:underline">{label}</a> : label);
    } else out.push(<em key={key}>{token.slice(1, -1)}</em>);
    last = at + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = (): void => {
    if (list.length === 0) return;
    const items = list;
    blocks.push(
      <ul key={`l${blocks.length}`} className="m-0 list-disc pl-4">
        {items.map((item, i) => (
          <li key={i}>{inlineMarkdown(item, `${blocks.length}-${i}-`)}</li>
        ))}
      </ul>,
    );
    list = [];
  };
  for (const line of text.split('\n')) {
    if (/^\s*[-*] /.test(line)) {
      list.push(line.replace(/^\s*[-*] /, ''));
      continue;
    }
    flush();
    if (line.trim() !== '') blocks.push(<p key={`p${blocks.length}`} className="m-0">{inlineMarkdown(line, `${blocks.length}-`)}</p>);
  }
  flush();
  return <div className={className}>{blocks}</div>;
}
