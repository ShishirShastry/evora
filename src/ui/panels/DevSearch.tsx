import { useDeferredValue, useMemo, useState } from 'react';
import { variableCodeName, type Document } from '../../core';
import { DEV_SEARCH_KINDS, devResultPlace, goToDevResult, goToLayer, layersUsing, searchDev, styleLines, variableLines, type DevSearchKind, type DevSearchResult } from '../../state/devSearch';
import { Icon } from '../components/Icon';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { copyText, NOTE, WELL } from './inspectParts';
import { Markdown } from './Markdown';
import { RowsInView } from './RowsInView';

const ROW = 38;
const KIND_LABELS: Record<DevSearchKind, string> = { READY: 'Ready', COMPONENT: 'Component', LAYER: 'Layer', STYLE: 'Style', VARIABLE: 'Variable', ANNOTATION: 'Annotation' };

/**
 * The search over the Inspect tab: layers, components, styles, variables,
 * what is marked ready and notes, across the file. A layer is gone to; a
 * style or variable is shown with its values and the layers that use it.
 */
export function DevSearch() {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<DevSearchKind | null>(null);
  const [active, setActive] = useState(-1);
  const [token, setToken] = useState<DevSearchResult | null>(null);
  // In a large file the list may take longer than a key press: the field does not wait for it.
  const asked = useDeferredValue(query);
  const askedOf = useDeferredValue(doc);
  const open = query.trim() !== '' || kind !== null;
  const results = useMemo(() => (open ? searchDev(askedOf, asked, kind) : []), [open, askedOf, asked, kind]);
  const choose = (index: number): void => {
    const result = results[index];
    if (!result) return;
    setActive(index);
    if (result.kind === 'STYLE' || result.kind === 'VARIABLE') setToken(result);
    else {
      setToken(null);
      goToDevResult(store, result);
    }
  };
  const close = (): void => {
    setQuery('');
    setKind(null);
    setActive(-1);
    setToken(null);
  };
  return (
    <div role="search" aria-label="Search in Developer Mode" className="flex flex-col gap-2 border-b border-line px-3 py-2.5">
      <div className="flex items-center gap-1.5">
        <input
          type="search"
          aria-label="Search the file"
          className="ev-field min-w-0 flex-1 placeholder:text-faint"
          placeholder="Layers, components, variables, notes"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setActive(-1);
            setToken(null);
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setActive(Math.max(0, Math.min(results.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1))));
            } else if (event.key === 'Enter') choose(Math.max(0, active));
            else if (event.key === 'Escape') close();
          }}
        />
        {open && (
          <button type="button" className="ev-icon-button flex-none" aria-label="Clear the search" title="Clear (Esc)" onClick={close}>
            <Icon name="close" />
          </button>
        )}
      </div>
      <div role="group" aria-label="What to search for" className="flex flex-wrap gap-1">
        {DEV_SEARCH_KINDS.map((entry) => (
          <button
            key={entry.kind}
            type="button"
            aria-pressed={kind === entry.kind}
            aria-label={`Only ${entry.label.toLowerCase()}`}
            className={`ev-button !h-6 !px-2 text-[11px] ${kind === entry.kind ? '!text-accent' : 'opacity-80'}`}
            onClick={() => {
              setKind(kind === entry.kind ? null : entry.kind);
              setActive(-1);
              setToken(null);
            }}
          >
            {entry.label}
          </button>
        ))}
      </div>
      {open && (
        <>
          <p role="status" aria-label="Search results" className="m-0 text-[11px] text-dim">
            {results.length === 0 ? (kind === 'LAYER' && query.trim() === '' ? 'Type a layer’s name or text' : 'Nothing found') : `${results.length} ${results.length === 1 ? 'result' : 'results'}`}
          </p>
          {results.length > 0 && (
            <RowsInView
              label="Found in the file"
              count={results.length}
              rowHeight={ROW}
              maxHeight={ROW * 7}
              active={active}
              className="-mx-1.5"
              row={(index) => {
                const result = results[index] as DevSearchResult;
                return (
                  <button type="button" aria-current={index === active ? 'true' : undefined} className={`flex h-full w-full flex-col justify-center rounded-[6px] border-0 px-1.5 text-left text-ink ${index === active ? 'bg-selected' : 'bg-transparent hover:bg-hover'}`} onClick={() => choose(index)}>
                    <span className="flex w-full items-center gap-2">
                      <span className="min-w-0 flex-1 truncate">{result.title}</span>
                      <span className="flex-none text-[10.5px] text-dim">{KIND_LABELS[result.kind]}</span>
                    </span>
                    <span className="block w-full truncate text-[10.5px] text-faint">{devResultPlace(doc, result)}</span>
                  </button>
                );
              }}
            />
          )}
          {token && <TokenCard key={token.id} doc={doc} result={token} />}
        </>
      )}
    </div>
  );
}

/** A found style or variable: what it says, its value in each mode, its name in code, and the layers that use it, one after the other. */
function TokenCard({ doc, result }: { doc: Document; result: DevSearchResult }) {
  const { store } = useEditorContext();
  const [at, setAt] = useState(-1);
  const kind = result.kind === 'STYLE' ? 'STYLE' : 'VARIABLE';
  const variable = kind === 'VARIABLE' ? doc.variables[result.id] : undefined;
  const style = kind === 'STYLE' ? doc.styles[result.id] : undefined;
  const users = useMemo(() => layersUsing(doc, kind, result.id), [doc, kind, result.id]);
  const token = variable ?? style;
  if (!token) return null;
  const lines = variable ? variableLines(doc, variable) : style ? styleLines(style) : [];
  const code = variable ? variableCodeName(variable, 'WEB') : null;
  const step = (by: number): void => {
    if (users.length === 0) return;
    const next = (at + by + users.length) % users.length;
    setAt(next);
    goToLayer(store, users[next] as string);
  };
  return (
    <div role="group" aria-label={`${kind === 'STYLE' ? 'Style' : 'Variable'} ${token.name}`} className={`flex flex-col gap-1.5 px-2.5 py-2 ${WELL}`}>
      <strong className="break-words font-medium">{token.name}</strong>
      {token.description && <Markdown text={token.description} className="break-words text-[11px] text-dim" />}
      <dl className="m-0 flex flex-col gap-0.5 text-[11px]">
        {lines.map((line, index) => (
          <div key={index} className="flex items-center gap-1.5">
            <dt className="w-[76px] flex-none truncate text-dim">{line.label}</dt>
            <dd className="m-0 flex min-w-0 flex-1 items-center gap-1.5">
              {line.swatch && <span aria-hidden="true" className="h-3 w-3 flex-none rounded-[3px] border border-line" style={{ background: line.swatch }} />}
              <span className="min-w-0 select-text break-words">{line.value}</span>
            </dd>
          </div>
        ))}
      </dl>
      {code && (
        <button type="button" title="Copy" aria-label={`Copy ${code}`} className="cursor-copy self-start break-all border-0 bg-transparent p-0 text-left font-mono text-[11px] text-accent" onClick={() => copyText(code, () => undefined)}>
          {code}
        </button>
      )}
      <div className="flex items-center gap-1.5">
        <p className={`${NOTE} flex-1 text-[11px]`}>{users.length === 0 ? 'No layer uses it.' : at < 0 ? `Used by ${users.length} ${users.length === 1 ? 'layer' : 'layers'}` : `${at + 1} of ${users.length}`}</p>
        {users.length > 0 && (
          <>
            <button type="button" className="ev-icon-button flex-none" aria-label="Previous layer that uses it" onClick={() => step(at < 0 ? 0 : -1)}>
              <Icon name="chevronLeft" />
            </button>
            <button type="button" className="ev-icon-button flex-none" aria-label="Next layer that uses it" onClick={() => step(1)}>
              <Icon name="chevronRight" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
