import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Dialog, DialogOverCover } from '../components/Dialog';
import { Logo } from '../components/Icon';
import { AccessGate } from './AccessGate';
import { useCollab, useCollabState } from './CollabContext';

const changes = (count: number): string => (count === 1 ? '1 change' : `${count} changes`);

/**
 * Over the whole editor while its shared file may not be opened any more: the
 * file is not left standing there as if it were still open. The connection
 * goes on asking (src/collab/live.ts), and the cover goes when access is
 * given back. Someone who may only view from now on is told what of theirs
 * had not been saved.
 */
export function AccessCover({ signedIn, onExit }: { signedIn: boolean; onExit: () => void }) {
  const session = useCollab();
  const denied = useCollabState((s) => s.docId !== null && s.status === 'denied');
  const pending = useCollabState((s) => s.pending);
  const dropped = useCollabState((s) => s.dropped);
  const name = useCollabState((s) => s.info?.name ?? '');
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!denied) return;
    // The editor underneath takes neither the keyboard nor a screen reader meanwhile.
    const root = document.getElementById('root');
    root?.setAttribute('inert', '');
    box.current?.focus();
    return () => root?.removeAttribute('inert');
  }, [denied]);

  if (denied && session.docId !== null) {
    return createPortal(
      <div ref={box} role="alertdialog" aria-modal="true" aria-label="You no longer have access to this file" tabIndex={-1} className="fixed inset-0 z-[80] flex flex-col items-center justify-center gap-4 bg-bg p-6 text-center outline-none">
        <Logo size={40} />
        <div className="flex max-w-md flex-col gap-1.5 leading-relaxed">
          <h1 className="m-0 text-[16px] font-semibold">You no longer have access to this file</h1>
          <p className="m-0 text-dim">{name ? `“${name}” is no longer shared with you, or was deleted.` : 'It is no longer shared with you, or was deleted.'} If you are given access again, it opens here by itself.</p>
          {pending > 0 && (
            <p role="status" className="m-0">
              {`${changes(pending)} you made had not been saved yet. They are kept on this device and are sent if you can edit the file again.`}
            </p>
          )}
        </div>
        <DialogOverCover.Provider value>
          <AccessGate docId={session.docId} signedIn={signedIn} onUnlocked={() => window.location.reload()} />
        </DialogOverCover.Provider>
        <button type="button" className="ev-button" onClick={onExit}>
          Back to files
        </button>
      </div>,
      document.body,
    );
  }
  if (dropped > 0) {
    const close = (): void => session.store.setState({ dropped: 0 });
    return (
      <Dialog title="You can only view this file now" onClose={close} width={400}>
        <p className="m-0 leading-relaxed">{`${changes(dropped)} you had just made could not be saved, because your right to edit was taken away. The file shows what everyone else sees.`}</p>
        <button type="button" className="ev-button ev-button-primary mt-3" onClick={close}>
          OK
        </button>
      </Dialog>
    );
  }
  return null;
}
