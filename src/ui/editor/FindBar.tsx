import { useEffect, useMemo, useRef, useState } from 'react';
import { findText, getPageIdOf, replaceMatches, type FindOptions, type TextMatch } from '../../core';
import { FIND_EVENT, zoomToSelection } from '../../state/commands';
import { useEditor, useEditorContext } from './EditorContext';

type Scope = 'FILE' | 'PAGE' | 'SELECTION';

/**
 * Find and replace in the text of the file (Ctrl+F): across every page, the
 * current page, or inside the selected layers; matching case, whole words or
 * a regular expression. Going to a match selects its layer, on its page, and
 * brings it into view. Replace all is one undo step and leaves locked layers
 * alone.
 */
export function FindBar() {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [scope, setScope] = useState<Scope>('FILE');
  const [index, setIndex] = useState(0);
  const [note, setNote] = useState('');
  const input = useRef<HTMLInputElement>(null);
  // The selection the search is scoped to is the one there was when the scope was chosen, not the match being shown.
  const [within, setWithin] = useState<readonly string[]>([]);

  useEffect(() => {
    const show = (): void => {
      setOpen(true);
      setTimeout(() => input.current?.select(), 0);
    };
    window.addEventListener(FIND_EVENT, show);
    return () => window.removeEventListener(FIND_EVENT, show);
  }, []);

  const options: FindOptions = { matchCase, wholeWord, regex, ...(scope === 'PAGE' ? { pageId } : {}), ...(scope === 'SELECTION' ? { within } : {}) };
  const matches = useMemo<TextMatch[]>(() => (open ? findText(doc, query, options) : []), [open, doc, query, matchCase, wholeWord, regex, scope, pageId, within]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = matches.length > 0 ? matches[Math.min(index, matches.length - 1)] : undefined;

  const go = (step: number): void => {
    if (matches.length === 0) return;
    const next = (index + step + matches.length) % matches.length;
    setIndex(next);
    const match = matches[next] as TextMatch;
    const page = getPageIdOf(store.getState().doc, match.id);
    if (page && page !== store.getState().pageId) store.getState().setPage(page);
    store.getState().setSelection([match.id]);
    zoomToSelection(store);
  };

  const replace = (all: boolean): void => {
    const chosen = all ? matches : current ? [current] : [];
    if (chosen.length === 0) return;
    let count = 0;
    store.getState().apply(all ? 'Replace all' : 'Replace', (d) => {
      const result = replaceMatches(d, chosen, replacement, query, options);
      count = result.count;
      return result.doc;
    });
    setNote(count < chosen.length ? `${count} replaced; ${chosen.length - count} in locked layers left as they are` : `${count} replaced`);
  };

  if (!open) return null;
  const toggle = 'ev-icon-button !w-7 text-[11px] aria-pressed:bg-accent/30';
  return (
    <div
      role="search"
      aria-label="Find and replace"
      className="absolute right-3 top-3 z-20 flex w-[340px] flex-col gap-1.5 rounded-md bg-panel p-2 shadow-lg ring-1 ring-black/20"
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') setOpen(false);
      }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex items-center gap-1">
        <input
          ref={input}
          aria-label="Find"
          className="ev-field min-w-0 flex-1"
          placeholder="Find text"
          value={query}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setIndex(0);
            setNote('');
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') go(event.shiftKey ? -1 : 1);
          }}
        />
        <span className="w-14 text-right text-[11px] text-dim" aria-live="polite">
          {query === '' ? '' : matches.length === 0 ? 'No results' : `${Math.min(index, matches.length - 1) + 1} of ${matches.length}`}
        </span>
        <button type="button" className={toggle} aria-label="Previous match" onClick={() => go(-1)}>
          ↑
        </button>
        <button type="button" className={toggle} aria-label="Next match" onClick={() => go(1)}>
          ↓
        </button>
        <button type="button" className={toggle} aria-label="Close find" onClick={() => setOpen(false)}>
          ×
        </button>
      </div>
      <div className="flex items-center gap-1">
        <input aria-label="Replace with" className="ev-field min-w-0 flex-1" placeholder="Replace with" value={replacement} onChange={(event) => setReplacement(event.currentTarget.value)} />
        <button type="button" className="ev-icon-button !w-auto px-2 text-[11px]" disabled={!current} onClick={() => replace(false)}>
          Replace
        </button>
        <button type="button" className="ev-icon-button !w-auto px-2 text-[11px]" disabled={matches.length === 0} onClick={() => replace(true)}>
          All
        </button>
      </div>
      <div className="flex items-center gap-1">
        <button type="button" className={toggle} aria-label="Match case" aria-pressed={matchCase} title="Match case" onClick={() => setMatchCase(!matchCase)}>
          Aa
        </button>
        <button type="button" className={toggle} aria-label="Whole words" aria-pressed={wholeWord} title="Whole words" onClick={() => setWholeWord(!wholeWord)}>
          ab
        </button>
        <button type="button" className={toggle} aria-label="Regular expression" aria-pressed={regex} title="Regular expression" onClick={() => setRegex(!regex)}>
          .*
        </button>
        <select
          aria-label="Search in"
          className="ev-field ml-auto"
          value={scope}
          onChange={(event) => {
            const next = event.currentTarget.value as Scope;
            setScope(next);
            if (next === 'SELECTION') setWithin(selection);
            setIndex(0);
          }}
        >
          <option value="FILE">All pages</option>
          <option value="PAGE">This page</option>
          <option value="SELECTION">Selection</option>
        </select>
      </div>
      {note && <div className="text-[11px] text-dim">{note}</div>}
    </div>
  );
}
