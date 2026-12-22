import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import {
  applyLibrarySwap,
  applyLibraryUpdate,
  copyTokens,
  createExtendedCollection,
  deleteCollection,
  extendedVariables,
  findLibraryUpdates,
  importTokensFromDocument,
  isInstance,
  libraryOf,
  libraryUpdateDetails,
  listLibraries,
  parseFileText,
  parseTokenClip,
  pasteTokens,
  planLibrarySwap,
  setExtendedValue,
  syncExtendedModes,
  tokenClipText,
  updateInstanceOnly,
  variableValueIn,
  type Document,
  type LibraryItemChange,
  type LibraryRef,
  type NodeId,
  type Publication,
  type SwapKind,
  type Variable,
  type VariableValue,
  type EasingValue,
} from '../../core';
import type { LibraryUpdates } from '../../collab/libraries';
import { Dialog } from '../components/Dialog';
import { EasingEditor } from '../motion/EasingEditor';
import { ComponentThumbnail } from '../components/ComponentPicker';
import { useEditor, useEditorContext } from './EditorContext';

/**
 * Library workflows of 1.1, each in its own dialog: the per-item Updates list
 * with Review (side by side or overlaid), Swap library, copying styles and
 * variables between files, and extended collections. The work is done by the
 * core (`libraryWorkflows.ts`, `librarySwap.ts`, `tokenTransfer.ts`,
 * `tokens/extended.ts`); these only show and choose.
 */

type Source = { id: string; name: string; publication: Publication };
type Fetched = { library: Source; fetched: string[] };
export type LibraryTool =
  | { kind: 'review'; libraryId: string }
  | { kind: 'swap'; libraryId: string; candidates: { id: string; name: string; source: 'device' | 'team' }[] }
  | { kind: 'tokens' }
  | { kind: 'extended' }
  | { kind: 'updateInstance'; instanceId: NodeId };

const NOTE = 'm-0 leading-[1.5] text-faint';
const WELL = 'rounded-[12px] bg-bg/50 shadow-[var(--ev-sunk)]';

/** Fetches the newest version of a library the file uses (or any library, given its source). */
function useFetched(updates: LibraryUpdates, libraryId: string | null, given?: { source: 'device' | 'team'; name: string }): { got: Fetched | null; problem: string } {
  const doc = useEditor((s) => s.doc);
  const latest = useStore(updates.store, (s) => s.latest);
  const [state, setState] = useState<{ got: Fetched | null; problem: string }>({ got: null, problem: '' });
  const entry = useMemo(() => (libraryId && latest ? findLibraryUpdates(listLibraries(doc), latest).find((u) => u.id === libraryId) : undefined), [doc, latest, libraryId]);
  // Kept once known: after the update is taken there is no newer version, but the dialog still shows what it fetched.
  const known = useRef<{ source: 'device' | 'team'; name: string } | null>(null);
  if (given) known.current = given;
  else if (entry) known.current = { source: entry.latest.source, name: entry.name };
  const source = known.current?.source;
  const name = known.current?.name ?? '';
  useEffect(() => {
    if (!libraryId) return;
    if (!source) {
      setState({ got: null, problem: 'This library has no newer version just now.' });
      return;
    }
    let current = true;
    setState({ got: null, problem: '' });
    void updates.fetchSource(libraryId, source, name).then(({ library, note, fetched }) => {
      if (current) setState(library ? { got: { library, fetched }, problem: note } : { got: null, problem: note || 'The library could not be read.' });
    });
    return () => {
      current = false;
    };
    // Fetched once per library and source.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libraryId, source]);
  return state;
}

/** A value shown in words and, for a colour, a swatch. */
function ValueView({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="text-faint">—</span>;
  if (typeof value === 'object' && value !== null && 'alias' in value) return <span>→ alias</span>;
  if (typeof value === 'object' && value !== null && 'r' in value) {
    const c = value as { r: number; g: number; b: number; a?: number };
    const css = `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${c.a ?? 1})`;
    return <span aria-label={css} title={css} className="inline-block h-4 w-4 rounded-[4px] align-middle shadow-[var(--ev-sunk)]" style={{ background: css }} />;
  }
  return <span>{String(value)}</span>;
}

/** What an item is, small: a component's picture, a style's colours, a variable's first value, a collection's modes. */
function ItemPreview({ item, doc, side }: { item: LibraryItemChange; doc: Document; side: 'before' | 'after' }) {
  const value = item[side];
  if (value === null) return <span className="text-faint">{side === 'before' ? 'New' : 'Removed'}</span>;
  if (item.kind === 'component') return doc.nodes[item.localId] ? <ComponentThumbnail doc={doc} id={item.localId} size={40} /> : <span className="text-faint">—</span>;
  if (item.kind === 'style') {
    const style = value as { paints?: { type: string; color?: unknown }[]; type: string };
    const solid = style.paints?.find((paint) => paint.type === 'SOLID');
    return solid ? <ValueView value={solid.color} /> : <span>{style.type.toLowerCase()}</span>;
  }
  if (item.kind === 'variable') {
    const variable = value as Variable;
    return <ValueView value={Object.values(variable.valuesByMode)[0]} />;
  }
  return <span>{(value as { modes: { name: string }[] }).modes.map((mode) => mode.name).join(', ')}</span>;
}

/** Review of one component: what it was and what it becomes, side by side or one over the other. */
function Review({ item, before, after }: { item: LibraryItemChange; before: Document; after: Document }) {
  const [view, setView] = useState<'side' | 'overlay'>('side');
  const [mix, setMix] = useState(50);
  return (
    <section aria-label={`Review ${item.name}`} className={`flex flex-col gap-2 p-3 ${WELL}`}>
      <div className="flex items-center gap-2">
        <strong className="flex-1 text-ink">{item.name}</strong>
        <div role="radiogroup" aria-label="Review view" className="flex gap-1">
          {(['side', 'overlay'] as const).map((mode) => (
            <button key={mode} type="button" role="radio" aria-checked={view === mode} className={`ev-button !h-7 !px-2 ${view === mode ? 'ev-button-primary' : ''}`} onClick={() => setView(mode)}>
              {mode === 'side' ? 'Side by side' : 'Overlay'}
            </button>
          ))}
        </div>
      </div>
      {view === 'side' ? (
        <div className="flex gap-4">
          <figure className="m-0 flex flex-col items-center gap-1">
            {before.nodes[item.localId] ? <ComponentThumbnail doc={before} id={item.localId} size={140} /> : <span className="text-faint">New</span>}
            <figcaption className="text-dim">Before</figcaption>
          </figure>
          <figure className="m-0 flex flex-col items-center gap-1">
            {after.nodes[item.localId] ? <ComponentThumbnail doc={after} id={item.localId} size={140} /> : <span className="text-faint">Removed</span>}
            <figcaption className="text-dim">After</figcaption>
          </figure>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <div className="relative h-[140px] w-[140px]">
            <span className="absolute inset-0" style={{ opacity: 1 - mix / 100 }}>
              {before.nodes[item.localId] && <ComponentThumbnail doc={before} id={item.localId} size={140} />}
            </span>
            <span className="absolute inset-0" style={{ opacity: mix / 100 }}>
              {after.nodes[item.localId] && <ComponentThumbnail doc={after} id={item.localId} size={140} />}
            </span>
          </div>
          <label className="flex items-center gap-2 text-dim">
            Before
            <input type="range" min={0} max={100} value={mix} aria-label="Before or after" onChange={(event) => setMix(Number(event.currentTarget.value))} />
            After
          </label>
        </div>
      )}
    </section>
  );
}

const KIND_LABEL: Record<LibraryItemChange['kind'], string> = { component: 'Component', style: 'Style', variable: 'Variable', collection: 'Collection' };

/** The Updates list of one library: each change, with Update one, Update selected, Update all and Review. */
export function LibraryReviewDialog({ updates, libraryId, onClose, given }: { updates: LibraryUpdates; libraryId: string; onClose: () => void; given?: Fetched }) {
  const doc = useEditor((s) => s.doc);
  const fetched = useFetched(updates, given ? null : libraryId);
  const got = given ?? fetched.got;
  const details = useMemo(() => (got ? libraryUpdateDetails(doc, got.library) : []), [doc, got]);
  const after = useMemo(() => (got ? applyLibraryUpdate(doc, got.library) : doc), [doc, got]);
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [reviewing, setReviewing] = useState<string | null>(null);
  const take = (chosen?: string[]): void => {
    if (!got) return;
    updates.change(chosen && chosen.length === 1 ? 'Update library item' : 'Update library', (d) => applyLibraryUpdate(d, got.library, chosen), got.fetched);
  };
  const selected = details.filter((item) => !unchecked.has(item.localId)).map((item) => item.localId);
  const reviewed = details.find((item) => item.localId === reviewing && item.kind === 'component');
  return (
    <Dialog title={got ? `Updates: ${got.library.name}` : 'Updates'} onClose={onClose} width={620}>
      <div className="flex flex-col gap-3">
        {!got && <p role="status" className={NOTE}>{fetched.problem || 'Reading the library…'}</p>}
        {got && details.length === 0 && <p role="status" className={NOTE}>This file has everything this version of the library brings.</p>}
        {got && got.library.publication.notes && <p className={NOTE}>Notes of version {got.library.publication.version}: {got.library.publication.notes}</p>}
        {details.length > 0 && (
          <ul aria-label="Changes" className={`m-0 flex list-none flex-col divide-y divide-line/60 p-1 ${WELL}`}>
            {details.map((item) => (
              <li key={`${item.kind}:${item.localId}`} className="flex items-center gap-2 px-2 py-1.5">
                <input
                  type="checkbox"
                  aria-label={`Choose ${item.name}`}
                  checked={!unchecked.has(item.localId)}
                  onChange={(event) => {
                    const next = new Set(unchecked);
                    if (event.currentTarget.checked) next.delete(item.localId);
                    else next.add(item.localId);
                    setUnchecked(next);
                  }}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-ink">{item.name}</div>
                  <div className="text-[11px] text-dim">
                    {KIND_LABEL[item.kind]} · {item.change}
                  </div>
                </div>
                <span className="flex items-center gap-1.5" aria-label={`${item.name} before and after`}>
                  <ItemPreview item={item} doc={doc} side="before" />
                  <span aria-hidden="true" className="text-faint">→</span>
                  <ItemPreview item={item} doc={after} side="after" />
                </span>
                {item.kind === 'component' && (
                  <button type="button" className="ev-button !h-7 !px-2" aria-label={`Review ${item.name}`} onClick={() => setReviewing(reviewing === item.localId ? null : item.localId)}>
                    Review
                  </button>
                )}
                <button type="button" className="ev-button !h-7 !px-2" aria-label={`Update ${item.name}`} onClick={() => take([item.localId])}>
                  Update
                </button>
              </li>
            ))}
          </ul>
        )}
        {reviewed && <Review item={reviewed} before={doc} after={after} />}
        {details.length > 0 && (
          <div className="flex justify-end gap-2">
            <button type="button" className="ev-button" disabled={selected.length === 0 || selected.length === details.length} onClick={() => take(selected)}>
              Update selected ({selected.length})
            </button>
            <button type="button" className="ev-button ev-button-primary" onClick={() => take()}>
              Update all
            </button>
          </div>
        )}
        <p className={NOTE}>Taking only some changes keeps the file at the version it has, so the rest is still offered. To update one instance only, right-click it and choose “Update instance only”.</p>
      </div>
    </Dialog>
  );
}

/** Swap library: the target, the matches by name (to review), the unmatched with a choice by hand, and one undo step. */
export function SwapLibraryDialog({ updates, from, candidates, onClose }: { updates: LibraryUpdates; from: LibraryRef; candidates: { id: string; name: string; source: 'device' | 'team' }[]; onClose: () => void }) {
  const doc = useEditor((s) => s.doc);
  const [targetId, setTargetId] = useState('');
  const target = candidates.find((entry) => entry.id === targetId);
  const fetched = useFetched(updates, target ? target.id : null, target ? { source: target.source, name: target.name } : undefined);
  const plan = useMemo(() => (fetched.got ? planLibrarySwap(doc, from.id, fetched.got.library) : null), [doc, from.id, fetched.got]);
  const [choices, setChoices] = useState<Record<string, string | null>>({});
  const [removeOld, setRemoveOld] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <Dialog title={`Swap library: ${from.name}`} onClose={onClose} width={600}>
      <div className="flex flex-col gap-3">
        <label className="flex items-center gap-2">
          <span className="text-dim">Swap to</span>
          <select aria-label="Library to swap to" className="ev-field flex-1" value={targetId} onChange={(event) => setTargetId(event.currentTarget.value)}>
            <option value="">Choose a library…</option>
            {candidates
              .filter((entry) => entry.id !== from.id)
              .map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
          </select>
        </label>
        {target && !plan && <p role="status" className={NOTE}>{fetched.problem || 'Reading the library…'}</p>}
        {plan && (
          <>
            <section aria-label="Matched" className="flex flex-col gap-1">
              <h3 className="ev-section-title">Matched by name ({plan.matched.length})</h3>
              <ul className={`m-0 list-none p-2 ${WELL}`}>
                {plan.matched.map((item) => (
                  <li key={item.fromId} className="flex gap-2">
                    <span className="w-20 flex-none text-dim">{KIND_LABEL[item.kind]}</span>
                    <span className="flex-1 truncate">
                      {item.fromName} → {item.toName}
                    </span>
                    {item.score < 1 && <span className="text-faint">{Math.round(item.score * 100)}%</span>}
                  </li>
                ))}
              </ul>
            </section>
            <section aria-label="Not matched" className="flex flex-col gap-1">
              <h3 className="ev-section-title">Not matched ({plan.unmatched.length})</h3>
              {plan.unmatched.length === 0 && <p className={NOTE}>Everything found a match.</p>}
              {plan.unmatched.map((item) => (
                <label key={item.fromId} className="flex items-center gap-2">
                  <span className="w-20 flex-none text-dim">{KIND_LABEL[item.kind]}</span>
                  <span className="flex-1 truncate">{item.fromName}</span>
                  <select
                    aria-label={`Swap ${item.fromName} to`}
                    className="ev-field w-48"
                    value={choices[item.fromId] ?? ''}
                    onChange={(event) => setChoices({ ...choices, [item.fromId]: event.currentTarget.value || null })}
                  >
                    <option value="">Keep as it is</option>
                    {plan.targets[item.kind as SwapKind].map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </section>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={removeOld} onChange={(event) => setRemoveOld(event.currentTarget.checked)} />
              Remove “{from.name}” from this file afterwards
            </label>
            {done && <p role="status" className={NOTE}>Swapped. Undo puts everything back in one step.</p>}
            <div className="flex justify-end">
              <button
                type="button"
                className="ev-button ev-button-primary"
                onClick={() => {
                  const got = fetched.got as Fetched;
                  setDone(updates.change('Swap library', (d) => applyLibrarySwap(d, from.id, got.library, choices, { removeOld }), got.fetched));
                }}
              >
                Swap library
              </button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Copying styles and variable collections: to and from the clipboard, or chosen in another file. */
export function TokenTransferDialog({ onClose, readClipboard, writeClipboard }: { onClose: () => void; readClipboard?: () => Promise<string>; writeClipboard?: (text: string) => Promise<void> }) {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const [source, setSource] = useState<Document | null>(null);
  const shown = source ?? doc;
  const [styles, setStyles] = useState<Set<string>>(new Set());
  const [collections, setCollections] = useState<Set<string>>(new Set());
  const [said, setSaid] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const read = readClipboard ?? (() => navigator.clipboard.readText());
  const write = writeClipboard ?? ((text: string) => navigator.clipboard.writeText(text));
  const toggle = (set: Set<string>, id: string, on: boolean): Set<string> => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };
  const choice = { styles: [...styles], collections: [...collections] };
  return (
    <Dialog title={source ? `Import from ${source.name}` : 'Copy styles and variables'} onClose={onClose} width={520}>
      <div className="flex flex-col gap-3">
        <section aria-label="Styles" className="flex flex-col gap-1">
          <h3 className="ev-section-title">Styles</h3>
          {Object.values(shown.styles).length === 0 && <p className={NOTE}>No styles.</p>}
          {Object.values(shown.styles)
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((style) => (
              <label key={style.id} className="flex items-center gap-2">
                <input type="checkbox" checked={styles.has(style.id)} onChange={(event) => setStyles(toggle(styles, style.id, event.currentTarget.checked))} />
                {style.name} <span className="text-faint">{style.type.toLowerCase()}</span>
              </label>
            ))}
        </section>
        <section aria-label="Variable collections" className="flex flex-col gap-1">
          <h3 className="ev-section-title">Variable collections</h3>
          {Object.values(shown.variableCollections).length === 0 && <p className={NOTE}>No variable collections.</p>}
          {Object.values(shown.variableCollections)
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((collection) => (
              <label key={collection.id} className="flex items-center gap-2">
                <input type="checkbox" checked={collections.has(collection.id)} onChange={(event) => setCollections(toggle(collections, collection.id, event.currentTarget.checked))} />
                {collection.name} <span className="text-faint">{Object.values(shown.variables).filter((v) => v.collectionId === collection.id).length} variables</span>
              </label>
            ))}
        </section>
        {said && <p role="status" className={NOTE}>{said}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {source ? (
            <>
              <button type="button" className="ev-button" onClick={() => setSource(null)}>
                Back
              </button>
              <button
                type="button"
                className="ev-button ev-button-primary"
                disabled={styles.size + collections.size === 0}
                onClick={() => {
                  store.getState().apply('Import styles and variables', (d) => importTokensFromDocument(d, source, choice));
                  setSaid(`Imported from ${source.name}.`);
                  setSource(null);
                  setStyles(new Set());
                  setCollections(new Set());
                }}
              >
                Import
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="ev-button"
                disabled={styles.size + collections.size === 0}
                onClick={() => {
                  write(tokenClipText(copyTokens(doc, choice))).then(
                    () => setSaid('Copied. Paste with Ctrl+V (or Paste here) in another file.'),
                    () => setSaid('The clipboard could not be written.'),
                  );
                }}
              >
                Copy
              </button>
              <button
                type="button"
                className="ev-button"
                onClick={() => {
                  read().then(
                    (text) => {
                      const clip = parseTokenClip(text);
                      if (!clip) return setSaid('The clipboard holds no styles or variables.');
                      let counts = { styles: 0, collections: 0, variables: 0 };
                      store.getState().apply('Paste styles and variables', (d) => {
                        const out = pasteTokens(d, clip);
                        counts = out;
                        return out.doc;
                      });
                      setSaid(`Pasted ${counts.styles} styles and ${counts.collections} collections (${counts.variables} variables).`);
                    },
                    () => setSaid('The clipboard could not be read.'),
                  );
                }}
              >
                Paste
              </button>
              <button type="button" className="ev-button" onClick={() => file.current?.click()}>
                Import from file…
              </button>
            </>
          )}
          <input
            ref={file}
            type="file"
            hidden
            aria-label="File to import from"
            accept=".evora,.opendesign,.json,application/json"
            onChange={(event) => {
              const chosen = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (!chosen) return;
              void chosen.text().then((text) => {
                try {
                  setSource(parseFileText(text).file.document);
                  setStyles(new Set());
                  setCollections(new Set());
                  setSaid('');
                } catch (error) {
                  setSaid(error instanceof Error ? error.message : 'This file could not be read.');
                }
              });
            }}
          />
        </div>
      </div>
    </Dialog>
  );
}

const hex = (c: { r: number; g: number; b: number }): string => `#${[c.r, c.g, c.b].map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0')).join('')}`;
const fromHex = (text: string): { r: number; g: number; b: number } => ({ r: parseInt(text.slice(1, 3), 16) / 255, g: parseInt(text.slice(3, 5), 16) / 255, b: parseInt(text.slice(5, 7), 16) / 255 });

/** One value of an extension: the effective value, editable; an override is marked and can be reset. */
function OverrideCell({ extensionId, variable, modeId }: { extensionId: string; variable: Variable; modeId: string }) {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const overridden = doc.variableCollections[extensionId]?.overrides?.[variable.id]?.[modeId] !== undefined;
  const value = variableValueIn(doc, variable, modeId);
  const set = (next: VariableValue | null): void => store.getState().apply(next === null ? 'Reset override' : 'Override value', (d) => setExtendedValue(d, extensionId, variable.id, modeId, next));
  const label = `${variable.name} in ${doc.variableCollections[extensionId]?.modes.find((m) => m.id === modeId)?.name ?? ''}`;
  let input;
  if (typeof value === 'object' && value !== null && 'alias' in value) input = <span className="text-faint">alias</span>;
  else if (variable.type === 'COLOR') input = <input type="color" aria-label={label} value={hex(value as { r: number; g: number; b: number })} onChange={(event) => set(fromHex(event.currentTarget.value))} />;
  else if (variable.type === 'FLOAT') input = <input type="number" aria-label={label} className="ev-field w-20" value={Number(value ?? 0)} onChange={(event) => set(Number(event.currentTarget.value))} />;
  else if (variable.type === 'TIMING') input = <input type="number" min={0} aria-label={label} className="ev-field w-20" value={Number(value ?? 0)} onChange={(event) => set(Math.max(0, Number(event.currentTarget.value)))} />;
  else if (variable.type === 'EASING') input = <EasingEditor label={label} value={value as EasingValue} onChange={set} />;
  else if (variable.type === 'STRING') input = <input type="text" aria-label={label} className="ev-field w-28" value={String(value ?? '')} onChange={(event) => set(event.currentTarget.value)} />;
  else input = <input type="checkbox" aria-label={label} checked={value === true} onChange={(event) => set(event.currentTarget.checked)} />;
  return (
    <td className={`px-2 py-1 ${overridden ? 'font-semibold text-ink' : 'text-dim'}`}>
      <span className="flex items-center gap-1">
        {input}
        {overridden && (
          <button type="button" className="ev-button !h-6 !px-1.5" aria-label={`Reset ${label}`} title="Back to the parent's value" onClick={() => set(null)}>
            ↺
          </button>
        )}
      </span>
    </td>
  );
}

/** Extended collections: make one from a collection (the file's or a library's) and override values per mode. */
export function ExtendedCollectionsDialog({ onClose }: { onClose: () => void }) {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const all = Object.values(doc.variableCollections).sort((a, b) => a.name.localeCompare(b.name));
  const extensions = all.filter((collection) => collection.extends);
  const [parent, setParent] = useState('');
  return (
    <Dialog title="Extended collections" onClose={onClose} width={680}>
      <div className="flex flex-col gap-4">
        <p className={NOTE}>An extended collection keeps the variables of the collection it extends, and their updates from its library, and overrides the values you choose per mode: one design system, several brands. Choose its mode on a frame in the Variables section, under the parent collection.</p>
        <div className="flex items-center gap-2">
          <select aria-label="Collection to extend" className="ev-field flex-1" value={parent} onChange={(event) => setParent(event.currentTarget.value)}>
            <option value="">Choose a collection to extend…</option>
            {all.map((collection) => (
              <option key={collection.id} value={collection.id}>
                {collection.name}
                {collection.remote ? ' (library)' : ''}
              </option>
            ))}
          </select>
          <button type="button" className="ev-button ev-button-primary" disabled={!parent || readOnly} onClick={() => store.getState().apply('Extend collection', (d) => createExtendedCollection(d, parent)?.doc ?? d)}>
            Extend
          </button>
        </div>
        {extensions.length === 0 && <p className={NOTE}>No extended collection yet.</p>}
        {extensions.map((extension) => {
          const variables = extendedVariables(doc, extension.id);
          const parentName = doc.variableCollections[extension.extends?.collectionId ?? '']?.name ?? 'a collection that is gone';
          return (
            <section key={extension.id} aria-label={extension.name} className={`flex flex-col gap-2 p-3 ${WELL}`}>
              <div className="flex items-center gap-2">
                <strong className="flex-1 text-ink">
                  {extension.name} <span className="font-normal text-dim">extends {parentName}</span>
                </strong>
                <button type="button" className="ev-button !h-7 !px-2" disabled={readOnly} onClick={() => store.getState().apply('Sync modes', (d) => syncExtendedModes(d, extension.id))}>
                  Sync modes
                </button>
                <button type="button" className="ev-button ev-button-danger !h-7 !px-2" disabled={readOnly} onClick={() => store.getState().apply('Delete extended collection', (d) => deleteCollection(d, extension.id))}>
                  Delete
                </button>
              </div>
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="px-2 text-left font-normal text-dim">Variable</th>
                    {extension.modes.map((mode) => (
                      <th key={mode.id} className="px-2 text-left font-normal text-dim">
                        {mode.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {variables.map((variable) => (
                    <tr key={variable.id}>
                      <td className="px-2 py-1">{variable.name}</td>
                      {extension.modes.map((mode) => (
                        <OverrideCell key={mode.id} extensionId={extension.id} variable={variable} modeId={mode.id} />
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          );
        })}
      </div>
    </Dialog>
  );
}

/** Right-click "Update instance only": fetches the newest version of the instance's library and updates that instance. */
export function UpdateInstanceRunner({ updates, instanceId, onClose }: { updates: LibraryUpdates; instanceId: NodeId; onClose: () => void }) {
  const doc = useEditor((s) => s.doc);
  const node = doc.nodes[instanceId];
  const library = isInstance(node) && node.componentId ? libraryOf(doc, node.componentId) : null;
  const fetched = useFetched(updates, library?.id ?? null);
  const [said, setSaid] = useState('');
  const ran = useRef(false);
  useEffect(() => {
    if (!fetched.got || ran.current) return;
    ran.current = true;
    const got = fetched.got;
    updates.change('Update instance only', (d) => updateInstanceOnly(d, got.library, instanceId), got.fetched);
    setSaid(`This instance now shows version ${got.library.publication.version} of “${got.library.name}”. The other instances follow when the update is taken.`);
  }, [fetched.got, updates, instanceId]);
  const message = !library ? 'This layer is not an instance of a library component.' : said || fetched.problem || 'Reading the library…';
  return (
    <Dialog title="Update instance only" onClose={onClose} width={420}>
      <p role="status" className={NOTE}>
        {message}
      </p>
    </Dialog>
  );
}

/** Whichever library tool is open. */
export function LibraryToolHost({ tool, updates, onClose }: { tool: LibraryTool; updates: LibraryUpdates; onClose: () => void }) {
  const doc = useEditor((s) => s.doc);
  if (tool.kind === 'review') return <LibraryReviewDialog updates={updates} libraryId={tool.libraryId} onClose={onClose} />;
  if (tool.kind === 'swap') {
    const from = listLibraries(doc).find((library) => library.id === tool.libraryId);
    return from ? <SwapLibraryDialog updates={updates} from={from} candidates={tool.candidates} onClose={onClose} /> : null;
  }
  if (tool.kind === 'tokens') return <TokenTransferDialog onClose={onClose} />;
  if (tool.kind === 'extended') return <ExtendedCollectionsDialog onClose={onClose} />;
  return <UpdateInstanceRunner updates={updates} instanceId={tool.instanceId} onClose={onClose} />;
}
