import { useMemo, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { actionIndex, loadRecentActions, rememberAction, searchActions } from './actions';
import { GROUP_TITLES } from './menus';
import { useEditorContext } from './EditorContext';

const LIMIT = 60;

/**
 * The Actions menu (Ctrl+K): type to find any command, plugin, component or
 * page, and press Enter to run it. Arrow keys move, Escape closes. The five
 * most recent come first. A combobox for screen readers.
 */
export function ActionsPalette({ onClose }: { onClose: () => void }) {
  const { store, app } = useEditorContext();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const recent = useMemo(() => loadRecentActions(), []);
  const entries = useMemo(() => actionIndex({ store, app }, store.getState()), [store, app]);
  const results = useMemo(() => searchActions(entries, query, recent).slice(0, LIMIT), [entries, query, recent]);
  const current = Math.min(active, Math.max(0, results.length - 1));

  const run = (index: number): void => {
    const entry = results[index];
    if (!entry || entry.disabled) return;
    rememberAction(entry.id);
    onClose();
    // After the dialog is gone, so a command that opens another dialog or moves the focus is not undone by its closing.
    queueMicrotask(entry.run);
  };

  return (
    <Dialog title="Actions" onClose={onClose} width={560}>
      <div className="flex flex-col gap-2">
        <input
          data-autofocus
          role="combobox"
          aria-expanded="true"
          aria-controls="ev-actions-list"
          aria-activedescendant={results[current] ? `ev-action-${current}` : undefined}
          aria-label="Search actions"
          placeholder="Search commands, plugins, components, pages…"
          className="ev-input-shell !h-9 w-full px-2 text-[13px]"
          value={query}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActive((current + 1) % Math.max(1, results.length));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((current - 1 + results.length) % Math.max(1, results.length));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              run(current);
            }
          }}
        />
        <ul id="ev-actions-list" role="listbox" aria-label="Actions" className="m-0 max-h-[360px] list-none overflow-auto p-0">
          {results.length === 0 && <li className="px-2 py-1.5 text-dim">Nothing matches.</li>}
          {results.map((entry, index) => (
            <li
              key={entry.id}
              id={`ev-action-${index}`}
              role="option"
              aria-selected={index === current}
              aria-disabled={entry.disabled || undefined}
              className={`flex h-8 cursor-default items-center gap-2 rounded-md px-2 ${index === current ? 'bg-selected' : ''} ${entry.disabled ? 'opacity-50' : ''}`}
              onPointerMove={() => setActive(index)}
              onClick={() => run(index)}
            >
              <span className="w-3 flex-none text-center">{entry.checked ? '✓' : ''}</span>
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              <span className="flex-none text-[11px] text-dim">{recent.includes(entry.id) && query === '' ? 'Recent' : (GROUP_TITLES[entry.section] ?? entry.section)}</span>
              {entry.shortcut && <kbd className="flex-none rounded border border-line bg-field px-1.5 py-0.5 font-sans text-[11px] text-dim">{entry.shortcut}</kbd>}
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}
