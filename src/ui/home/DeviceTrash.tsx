import { useState } from 'react';
import { daysLeft, TRASH_DAYS, type DeviceFolders } from '../../persistence/deviceFolders';
import type { FileSummary } from '../../persistence/storage';
import { timeAgo } from '../collab/hooks';
import { Icon } from '../components/Icon';
import { Confirm, Glyph } from '../files/parts';

interface DeviceTrashProps {
  /** The files in the trash, or null while they are read. */
  files: FileSummary[] | null;
  folders: DeviceFolders;
  onRestore: (files: FileSummary[]) => void;
  onDelete: (files: FileSummary[]) => void;
}

/** The trash of this device: files to restore, or to delete for good; each goes by itself after 30 days. */
export function DeviceTrash({ files, folders, onRestore, onDelete }: DeviceTrashProps) {
  const [deleting, setDeleting] = useState<FileSummary[] | null>(null);
  const now = Date.now();
  const items = files === null ? null : [...files].sort((a, b) => ((folders.trash[a.id] ?? '') < (folders.trash[b.id] ?? '') ? 1 : -1));
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="min-w-[240px] flex-1">
          <h2 className="m-0 mb-1 text-[18px] font-semibold tracking-[-0.015em] text-ink">Trash</h2>
          <p className="m-0 text-dim">Files deleted from this device. Each is deleted for good {TRASH_DAYS} days after it was moved here.</p>
        </div>
        {items !== null && items.length > 0 && (
          <button type="button" className="ev-button ev-button-danger" onClick={() => setDeleting(items)}>
            Empty trash…
          </button>
        )}
      </div>
      {items === null && <p className="m-0 text-dim">Loading…</p>}
      {items !== null && items.length === 0 && <p className="m-0 rounded-[12px] bg-panel px-6 py-8 text-center text-dim shadow-[var(--ev-shadow-panel)]">The trash is empty.</p>}
      {items !== null && items.length > 0 && (
        <ul aria-label="Deleted files" className="m-0 flex list-none flex-col overflow-hidden rounded-[12px] bg-panel p-0 shadow-[var(--ev-shadow-panel)]">
          {items.map((file) => {
            const at = folders.trash[file.id] ?? '';
            const left = daysLeft(at, now);
            return (
              <li key={file.id} className="flex flex-wrap items-center gap-3 border-b border-line/60 px-3 py-2 last:border-b-0">
                <span aria-hidden="true" className="flex h-7 w-7 flex-none items-center justify-center rounded-[7px] bg-field text-dim shadow-[var(--ev-sunk)]">
                  <Icon name="file" size={14} />
                </span>
                <div className="flex min-w-[160px] flex-1 flex-col">
                  <span className="truncate text-[12.5px] font-medium text-ink">{file.name}</span>
                  <span className="truncate text-[11px] text-dim">
                    Deleted {timeAgo(at, now)} · gone for good in {left} {left === 1 ? 'day' : 'days'}
                  </span>
                </div>
                <button type="button" className="ev-button !h-7" aria-label={`Restore ${file.name}`} onClick={() => onRestore([file])}>
                  <Glyph name="restore" size={14} />
                  Restore
                </button>
                <button type="button" className="ev-button ev-button-danger !h-7" aria-label={`Delete ${file.name} forever`} onClick={() => setDeleting([file])}>
                  Delete forever…
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {deleting && (
        <Confirm title="Delete forever" action="Delete forever" onClose={() => setDeleting(null)} onConfirm={() => onDelete(deleting)}>
          {deleting.length === 1 ? (
            <>
              Delete <strong className="font-semibold text-ink">{deleting[0]?.name}</strong> for good? This cannot be undone.
            </>
          ) : (
            <>Delete all {deleting.length} files in the trash for good? This cannot be undone.</>
          )}
        </Confirm>
      )}
    </>
  );
}
