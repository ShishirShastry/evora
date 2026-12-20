import { useMemo, useState } from 'react';
import { formerInstanceCount, listDeletedComponents } from '../../core';
import { restoreListedComponent } from '../../state/componentActions';
import { useEditor, useEditorContext } from '../editor/EditorContext';

/**
 * "Deleted components", under the Components list: the main components
 * deleted from this file that are still gone (components/deletedComponents.ts),
 * each with Restore, even when every instance of it was deleted as well.
 */
export function DeletedComponentsList() {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const deleted = useMemo(() => listDeletedComponents(doc), [doc]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  if (deleted.length === 0) return null;
  return (
    <div className="flex-none border-t border-line px-1.5 py-1">
      <button type="button" className="ev-row flex h-7 w-full items-center gap-1 rounded-md border-0 bg-transparent px-2 text-left text-[11px] font-medium text-dim hover:bg-hover" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden>{open ? '▾' : '▸'}</span>
        Deleted components ({deleted.length})
      </button>
      {open && (
        <ul aria-label="Deleted components" className="m-0 max-h-40 list-none overflow-y-auto p-0">
          {deleted.map((entry) => {
            const former = formerInstanceCount(doc, entry.id);
            return (
              <li key={entry.id} className="ev-row flex h-7 items-center gap-1 rounded-md pl-2 pr-0.5 hover:bg-hover" title={former > 0 ? `${former} former instance${former === 1 ? '' : 's'} become${former === 1 ? 's' : ''} an instance again` : 'No instance of it is left'}>
                <span className="min-w-0 flex-1 truncate text-dim">{entry.name}</span>
                <button
                  type="button"
                  className="ev-button !h-6 !px-2"
                  aria-label={`Restore component ${entry.name}`}
                  disabled={busy !== null}
                  onClick={() => {
                    setBusy(entry.id);
                    void restoreListedComponent(store, entry.id).finally(() => setBusy(null));
                  }}
                >
                  Restore
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
