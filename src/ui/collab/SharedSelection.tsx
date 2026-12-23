import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { errorMessage, type EvoraApi } from '../../collab/api';
import type { FileInfo, FilesApi } from '../../collab/files';
import { canEdit } from '../../collab/protocol';
import { Icon } from '../components/Icon';
import { MoveDialog } from '../files/FilePages';
import { Confirm, type FileSelection } from '../files/parts';

/**
 * Choosing several shared files at once in the file browser, as the files on
 * this device are chosen, and what can be done to them together. Each file is
 * its own request with its own rights, so some may be done and others refused:
 * what was not done is said by name with the reason, and stays chosen.
 */

/** How an action went over several files. */
export interface BatchResult {
  done: FileInfo[];
  failed: { file: FileInfo; reason: string }[];
}

/** Does something to each file, one after the other; one that fails does not stop the rest. */
export async function forEachFile(files: readonly FileInfo[], action: (file: FileInfo) => Promise<unknown>): Promise<BatchResult> {
  const result: BatchResult = { done: [], failed: [] };
  for (const file of files) {
    try {
      await action(file);
      result.done.push(file);
    } catch (cause) {
      result.failed.push({ file, reason: errorMessage(cause) });
    }
  }
  return result;
}

const MAX_NAMED = 5;

/** What to say when not everything worked: how many did, and each that did not, with why. Null when all did. */
export function failureText(result: BatchResult): string | null {
  const { done, failed } = result;
  if (failed.length === 0) return null;
  const named = failed.slice(0, MAX_NAMED).map(({ file, reason }) => `“${file.name}”: ${reason}`);
  if (failed.length > MAX_NAMED) named.push(`And ${failed.length - MAX_NAMED} more.`);
  return `Done for ${done.length} of ${done.length + failed.length} files. Not done: ${named.join(' ')}`;
}

/**
 * Which of the files listed are chosen: a click with Ctrl or Cmd adds or
 * removes one, Shift takes everything in between, Ctrl+A all, Escape none.
 */
export function useChosen(shown: readonly FileInfo[], onDelete: (chosen: FileInfo[]) => void) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const last = useRef<string | null>(null);
  // Only what is listed counts: a file filtered out, or gone, is not acted on unseen.
  const chosen = shown.filter((file) => selected.has(file.id));
  const toggle = (id: string, range: boolean): void => {
    const order = shown.map((file) => file.id);
    const next = new Set(chosen.map((file) => file.id));
    const from = last.current === null ? -1 : order.indexOf(last.current);
    if (range && from >= 0) {
      const to = order.indexOf(id);
      for (const entry of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(entry);
    } else if (!next.delete(id)) next.add(id);
    last.current = id;
    setSelected(next);
  };
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event) => {
    if (document.querySelector('[role="dialog"], [role="menu"]')) return;
    if (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable]')) return;
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.code === 'KeyA') setSelected(new Set(shown.map((file) => file.id)));
    else if (chosen.length === 0) return;
    else if (event.key === 'Escape') setSelected(new Set());
    else if (event.key === 'Delete' || event.key === 'Backspace') onDelete(chosen);
    else return;
    event.preventDefault();
  };
  // As soon as the list shows, so that no key pressed on it is lost.
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent): void => keys.current(event);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const selection: FileSelection = { has: (id) => selected.has(id), any: chosen.length > 0, toggle };
  return {
    chosen,
    selection,
    choose: (files: readonly FileInfo[]): void => setSelected(new Set(files.map((file) => file.id))),
    /** Whether a click on a file chose it, rather than being one that opens it. */
    clicked(event: MouseEvent, id: string): boolean {
      if (!event.ctrlKey && !event.metaKey && !event.shiftKey) return false;
      toggle(id, event.shiftKey);
      return true;
    },
  };
}

export interface BatchActions {
  api: EvoraApi;
  files: FilesApi;
  duplicate: (file: FileInfo) => Promise<void>;
  /** Something changed: the lists read again. */
  onChanged: () => void;
  onError: (message: string | null) => void;
  /** What was done, for `SharedNotice`. */
  onDone: (notice: string) => void;
}

/** Says what was done to the chosen files. It is the page's and not the bar's: deleting the last files takes the list and its bar away. */
export function SharedNotice({ notice, onGone }: { notice: string | null; onGone: () => void }) {
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => gone.current(), 8000);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[72px] z-30 flex justify-center px-3">
      <div role="status" className="ev-popover pointer-events-auto px-4 py-3 text-ink">
        {notice}
      </div>
    </div>
  );
}

const count = (n: number): string => `${n} ${n === 1 ? 'file' : 'files'}`;

/** The bar for the chosen files: what a person may do to only some of them is done to those, and it says so before it happens. */
export function SelectedSharedFiles({ actions, chosen, choose, deleting, setDeleting }: { actions: BatchActions; chosen: FileInfo[]; choose: (files: readonly FileInfo[]) => void; deleting: boolean; setDeleting: (on: boolean) => void }) {
  const { api, files, duplicate, onChanged, onError, onDone } = actions;
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);

  const movable = chosen.filter((file) => canEdit(file.role));
  const deletable = chosen.filter((file) => file.role === 'owner');
  const favorite = chosen.some((file) => !file.favorite);

  const run = async (targets: readonly FileInfo[], said: (many: number) => string, action: (file: FileInfo) => Promise<unknown>): Promise<void> => {
    if (busy) return;
    setBusy(true);
    onError(null);
    const result = await forEachFile(targets, action);
    setBusy(false);
    // What was not done stays chosen, to try again or to see which it was.
    choose(result.failed.map(({ file }) => file));
    if (result.done.length > 0) {
      onChanged();
      onDone(said(result.done.length));
    }
    onError(failureText(result));
  };

  const leftOut = (allowed: readonly FileInfo[], byOwners: boolean): ReactNode => {
    const left = chosen.length - allowed.length;
    if (left === 0) return null;
    return (
      <span className="mt-2 block">
        {byOwners
          ? `${left} of the ${chosen.length} chosen stay where they are: only the owner of a file can do this.`
          : `${left} of the ${chosen.length} chosen stay where they are: only the editors of a file can do this.`}
      </span>
    );
  };

  return (
    <>
      {chosen.length > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-30 flex justify-center px-3">
          <div role="toolbar" aria-label="Selected files" aria-busy={busy} className="ev-popover pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 p-1.5">
            <span className="px-2.5 font-medium text-ink">{chosen.length} selected</span>
            <button type="button" className="ev-button !h-7" disabled={busy} onClick={() => void run(chosen, (many) => (many === 1 ? 'File duplicated' : `${many} files duplicated`), duplicate)}>
              Duplicate
            </button>
            <button
              type="button"
              className="ev-button !h-7"
              disabled={busy}
              onClick={() =>
                void run(
                  chosen.filter((file) => file.favorite !== favorite),
                  favorite
                    ? (many) => (many === 1 ? 'File added to favorites' : `${many} files added to favorites`)
                    : (many) => (many === 1 ? 'File removed from favorites' : `${many} files removed from favorites`),
                  (file) => files.setFavorite(file.id, favorite),
                )
              }
            >
              {favorite ? 'Add to favorites' : 'Remove from favorites'}
            </button>
            <button type="button" className="ev-button !h-7" disabled={busy || movable.length === 0} title={movable.length === 0 ? 'Only editors of a file can move it' : undefined} onClick={() => setMoving(true)}>
              Move to…
            </button>
            <button
              type="button"
              className="ev-button ev-button-danger !h-7"
              disabled={busy || deletable.length === 0}
              title={deletable.length === 0 ? 'Only the owner of a file can delete it' : undefined}
              onClick={() => setDeleting(true)}
            >
              Move to trash…
            </button>
            <button type="button" className="ev-icon-button" aria-label="Clear the selection" title="Clear the selection" onClick={() => choose([])}>
              <Icon name="close" />
            </button>
          </div>
        </div>
      )}
      {moving && movable.length > 0 && (
        <MoveDialog
          api={api}
          files={files}
          moving={movable}
          note={leftOut(movable, false)}
          onClose={() => setMoving(false)}
          onMove={async (to) => {
            setMoving(false);
            await run(movable, (many) => (many === 1 ? 'File moved' : `${many} files moved`), (file) => files.moveFile(file.id, to));
          }}
        />
      )}
      {deleting && deletable.length > 0 && (
        <Confirm
          title="Delete shared files"
          action={deletable.length === 1 ? 'Delete file' : `Delete ${count(deletable.length)}`}
          onClose={() => setDeleting(false)}
          onConfirm={() => void run(deletable, (many) => (many === 1 ? 'Moved to the trash' : `${many} files moved to the trash`), (file) => files.trashFile(file.id))}
        >
          Move <strong className="font-semibold text-ink">{deletable.length === 1 ? deletable[0]?.name : count(deletable.length)}</strong> to the trash of the workspace? Nobody can open them there; they can be restored for 30 days.
          {leftOut(deletable, true)}
        </Confirm>
      )}
    </>
  );
}
