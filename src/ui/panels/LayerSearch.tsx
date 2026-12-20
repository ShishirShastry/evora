import { useEffect, useMemo, useRef, useState } from 'react';
import { LAYER_KINDS, LAYER_SEARCH_EVENT, searchLayers, selectResults, type LayerKind, type LayerSearchResult } from '../../state/layerSearch';
import { Icon } from '../components/Icon';
import { useEditor, useEditorContext } from '../editor/EditorContext';

/** Results shown at most; "Select all" still takes every match. */
const SHOWN = 500;

function SearchGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M10.5 10.5L13.5 13.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

/**
 * The layers panel's search: a button in its header, and over the layer tree
 * while open a field, filters and the list of matches. Ctrl+Alt+F opens it.
 */
export function LayerSearch() {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'PAGE' | 'FILE'>('PAGE');
  const [kinds, setKinds] = useState<LayerKind[]>([]);
  const [textContent, setTextContent] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // Each request to open (the button, Ctrl+Alt+F) focuses the field once it is on screen: after
  // React has drawn it, not in an animation frame that can come before the search is rendered.
  const [focusRequest, setFocusRequest] = useState(0);
  useEffect(() => {
    if (focusRequest === 0) return;
    input.current?.focus();
    input.current?.select();
  }, [focusRequest]);

  useEffect(() => {
    const onOpen = (): void => {
      setOpen(true);
      setFocusRequest((count) => count + 1);
    };
    window.addEventListener(LAYER_SEARCH_EVENT, onOpen);
    return () => window.removeEventListener(LAYER_SEARCH_EVENT, onOpen);
  }, []);

  const results = useMemo<LayerSearchResult[]>(
    () => (open ? searchLayers(doc, query, { scope, pageId, kinds, textContent, matchCase }) : []),
    [open, doc, query, scope, pageId, kinds, textContent, matchCase],
  );
  const current = Math.min(active, Math.max(0, results.length - 1));

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);

  const close = (): void => {
    setOpen(false);
    setActive(0);
  };
  const choose = (result: LayerSearchResult | undefined): void => {
    if (result) selectResults(store, [result]);
  };

  if (!open) {
    return (
      <button
        type="button"
        className="ev-icon-button ml-auto"
        aria-label="Search layers"
        title="Search layers (Ctrl+Alt+F)"
        onClick={() => {
          setOpen(true);
          setFocusRequest((count) => count + 1);
        }}
      >
        <SearchGlyph />
      </button>
    );
  }

  const chip = 'ev-icon-button !h-6 !w-auto px-2 text-[11px] aria-pressed:bg-accent/30';
  return (
    <div
      role="search"
      aria-label="Search layers"
      className="absolute inset-0 z-10 flex flex-col gap-1.5 bg-panel px-2 pt-1.5"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
      }}
    >
      <div className="flex items-center gap-1">
        <input
          ref={input}
          aria-label="Find layers"
          className="ev-field min-w-0 flex-1"
          placeholder={textContent ? 'Find layers and text' : 'Find layers'}
          value={query}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActive(Math.min(results.length - 1, current + 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive(Math.max(0, current - 1));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              if (event.ctrlKey || event.metaKey) selectResults(store, results);
              else choose(results[current]);
            }
          }}
        />
        <button type="button" className="ev-icon-button" aria-label="Close search" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <select aria-label="Search in" className="ev-field" value={scope} onChange={(event) => setScope(event.currentTarget.value as 'PAGE' | 'FILE')}>
          <option value="PAGE">This page</option>
          <option value="FILE">All pages</option>
        </select>
        <button type="button" className={chip} aria-pressed={textContent} title="Also find text inside text layers" onClick={() => setTextContent(!textContent)}>
          Text content
        </button>
        <button type="button" className={chip} aria-pressed={matchCase} aria-label="Match case" title="Match case" onClick={() => setMatchCase(!matchCase)}>
          Aa
        </button>
      </div>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Layer types">
        {LAYER_KINDS.map(({ kind, label }) => {
          const on = kinds.includes(kind);
          return (
            <button
              key={kind}
              type="button"
              className={chip}
              aria-pressed={on}
              onClick={() => {
                setKinds(on ? kinds.filter((k) => k !== kind) : [...kinds, kind]);
                setActive(0);
              }}
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className="flex h-6 items-center justify-between text-[11px] text-dim">
        <span aria-live="polite">{query === '' && kinds.length === 0 ? 'Type a name or pick a type' : results.length === 0 ? 'No layers found' : `${results.length} ${results.length === 1 ? 'layer' : 'layers'}`}</span>
        <button type="button" className="ev-icon-button !h-6 !w-auto px-2 text-[11px]" disabled={results.length === 0} title="Select all matches (Ctrl+Enter)" onClick={() => selectResults(store, results)}>
          Select all
        </button>
      </div>
      <div ref={list} role="listbox" aria-label="Layer search results" className="-mx-0.5 min-h-0 flex-1 overflow-y-auto pb-3">
        {results.slice(0, SHOWN).map((result, index) => (
          <div
            key={result.id}
            role="option"
            data-index={index}
            aria-selected={index === current}
            className={`cursor-default rounded-md px-2 py-1 ${index === current ? 'bg-selected' : 'hover:bg-selected/40'}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setActive(index);
              choose(result);
            }}
          >
            <div className="truncate text-[11px]">
              {result.name}
              {result.matchedIn === 'text' && <span className="ml-1 text-dim">(text)</span>}
            </div>
            <div className="truncate text-[10px] text-dim">{[...(scope === 'FILE' ? [result.pageName] : []), ...result.path].join(' / ') || result.pageName}</div>
          </div>
        ))}
        {results.length > SHOWN && <div className="px-2 py-1 text-[11px] text-dim">{results.length - SHOWN} more; narrow the search to see them</div>}
      </div>
    </div>
  );
}
