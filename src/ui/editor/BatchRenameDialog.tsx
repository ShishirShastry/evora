import { useEffect, useMemo, useState } from 'react';
import type { NodeId } from '../../core';
import { BATCH_RENAME_EVENT, DEFAULT_BATCH_RENAME, batchRename, previewBatchRename, type BatchRenameOptions } from '../../state/batchRename';
import { Dialog } from '../components/Dialog';
import { useEditor, useEditorContext } from './EditorContext';

/** Opens the batch rename dialog when asked (Ctrl+R with several layers selected). */
export function BatchRenameMount() {
  const { store } = useEditorContext();
  const [ids, setIds] = useState<NodeId[] | null>(null);
  useEffect(() => {
    const onOpen = (): void => {
      const { selection } = store.getState();
      if (selection.length > 0) setIds([...selection]);
    };
    window.addEventListener(BATCH_RENAME_EVENT, onOpen);
    return () => window.removeEventListener(BATCH_RENAME_EVENT, onOpen);
  }, [store]);
  return ids ? <BatchRenameDialog ids={ids} onClose={() => setIds(null)} /> : null;
}

/** Figma's "Rename layers": a name pattern, a find and replace, numbering, and a live preview. One undo step. */
export function BatchRenameDialog({ ids, onClose }: { ids: readonly NodeId[]; onClose: () => void }) {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const [options, setOptions] = useState<BatchRenameOptions>(DEFAULT_BATCH_RENAME);
  const { rows, error } = useMemo(() => previewBatchRename(doc, ids, options), [doc, ids, options]);
  const set = <K extends keyof BatchRenameOptions>(key: K, value: BatchRenameOptions[K]): void => setOptions((current) => ({ ...current, [key]: value }));
  const submit = (): void => {
    if (error) return;
    batchRename(store, ids, options);
    onClose();
  };
  const changed = rows.filter((row) => row.to !== row.from).length;
  const label = 'flex flex-col gap-1 text-[11px] text-dim';

  return (
    <Dialog
      title={`Rename ${rows.length} layers`}
      onClose={onClose}
      width={460}
      footer={
        <>
          <button type="button" className="ev-button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="ev-button ev-button-primary" disabled={!!error || changed === 0} onClick={submit}>
            Rename
          </button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className={label}>
          Rename to
          <input data-autofocus className="ev-field" aria-label="Rename to" value={options.renameTo} onChange={(event) => set('renameTo', event.currentTarget.value)} />
          <span className="text-[10px]">$&amp; current name · $n number · $nn, $nnn padded number · $N count</span>
        </label>
        <div className="flex gap-2">
          <label className={`${label} flex-1`}>
            Match
            <input className="ev-field" aria-label="Match" value={options.match} onChange={(event) => set('match', event.currentTarget.value)} />
          </label>
          <label className={`${label} flex-1`}>
            Replace with
            <input className="ev-field" aria-label="Replace with" value={options.replace} onChange={(event) => set('replace', event.currentTarget.value)} />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px]">
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={options.regex} onChange={(event) => set('regex', event.currentTarget.checked)} />
            Regular expression
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={options.matchCase} onChange={(event) => set('matchCase', event.currentTarget.checked)} />
            Match case
          </label>
        </div>
        <div className="flex gap-2">
          <label className={`${label} w-24`}>
            Start number
            <input
              className="ev-field"
              aria-label="Start number"
              type="number"
              value={options.start}
              onChange={(event) => {
                const value = Number.parseInt(event.currentTarget.value, 10);
                set('start', Number.isFinite(value) ? value : 0);
              }}
            />
          </label>
          <label className={`${label} flex-1`}>
            Order
            <select className="ev-field" aria-label="Order" value={options.order} onChange={(event) => set('order', event.currentTarget.value as BatchRenameOptions['order'])}>
              <option value="ascending">Ascending (top layer first)</option>
              <option value="descending">Descending (bottom layer first)</option>
            </select>
          </label>
        </div>
        {error && (
          <p role="alert" className="m-0 text-[11px] text-red-500">
            {error}
          </p>
        )}
        <ul aria-label="Preview" className="m-0 max-h-56 list-none overflow-y-auto rounded-md bg-field p-2" style={{ boxShadow: 'var(--ev-sunk)' }}>
          {rows.map((row) => (
            <li key={row.id} className="flex gap-2 py-0.5 text-[11px]">
              <span className="min-w-0 flex-1 truncate text-dim">{row.from}</span>
              <span aria-hidden="true">→</span>
              <span className={`min-w-0 flex-1 truncate ${row.to === row.from ? 'text-dim' : ''}`}>{row.to}</span>
            </li>
          ))}
        </ul>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
