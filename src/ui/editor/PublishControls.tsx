import { useState } from 'react';
import { pendingPublishChanges, publishLibrary, type Document, type NodeId } from '../../core';

const CHANGE_WORDS = { added: 'New', modified: 'Changed', removed: 'Removed' } as const;

/**
 * The publish button with what Figma shows before publishing: the list of
 * components and sets added, changed and removed since the last version
 * (each can be left out this time), and a note about the version, which is
 * kept with it for the files that use the library.
 */
export function PublishControls({ doc, disabled, label, onPublish }: { doc: Document; disabled: boolean; label: string; onPublish: (change: (d: Document) => Document) => void }) {
  const [notes, setNotes] = useState('');
  const [excluded, setExcluded] = useState<NodeId[]>([]);
  const changes = disabled ? [] : pendingPublishChanges(doc);
  return (
    <div className="flex flex-col gap-2">
      {changes.length > 0 && (
        <ul aria-label="Changes to publish" className="m-0 flex max-h-40 list-none flex-col gap-1 overflow-y-auto p-0">
          {changes.map((change) => (
            <li key={change.id}>
              <label className="flex min-h-6 cursor-pointer select-none items-center gap-2">
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 accent-[var(--ev-accent)]"
                  aria-label={`Publish ${change.name}`}
                  checked={!excluded.includes(change.id)}
                  disabled={change.change === 'removed'}
                  onChange={(event) => {
                    const on = event.currentTarget.checked;
                    setExcluded((list) => (on ? list.filter((id) => id !== change.id) : [...list, change.id]));
                  }}
                />
                <span className="w-16 flex-none text-[11px] text-dim">{CHANGE_WORDS[change.change]}</span>
                <span className="min-w-0 truncate">{change.name}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <textarea
          aria-label="Publish notes"
          className="ev-field !h-14 resize-none !py-1.5 placeholder:text-faint"
          placeholder="What changed in this version (optional)"
          value={notes}
          onChange={(event) => setNotes(event.currentTarget.value)}
          onKeyDown={(event) => event.stopPropagation()}
        />
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className="ev-button ev-button-primary !px-4"
          data-autofocus
          disabled={disabled || (changes.length > 0 && changes.every((change) => excluded.includes(change.id)))}
          onClick={() => {
            const options = { notes, ...(excluded.length > 0 ? { exclude: excluded } : {}) };
            onPublish((d) => publishLibrary(d, new Date().toISOString(), options));
            setNotes('');
            setExcluded([]);
          }}
        >
          {label}
        </button>
      </div>
    </div>
  );
}
