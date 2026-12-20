import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { PdfPasswordAsker } from '../../persistence/pdf';
import { Dialog } from './Dialog';

/** The dialog that asks for a protected PDF file's password. */
export function PdfPasswordDialog({ fileName, wrong, onDone }: { fileName: string; wrong: boolean; onDone: (password: string | null) => void }) {
  const [password, setPassword] = useState('');
  return (
    <Dialog
      title="Password needed"
      onClose={() => onDone(null)}
      footer={
        <>
          <button type="button" className="ev-button" onClick={() => onDone(null)}>
            Cancel
          </button>
          <button type="submit" form="ev-pdf-password" className="ev-button ev-button-primary" disabled={password === ''}>
            Open
          </button>
        </>
      }
    >
      <form
        id="ev-pdf-password"
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (password !== '') onDone(password);
        }}
      >
        <p className="m-0 text-[12px] leading-[1.5]">“{fileName}” is protected by a password. Enter it to import the file.</p>
        {wrong && (
          <p role="alert" className="m-0 text-[12px] text-danger">
            That password is not right. Try again.
          </p>
        )}
        <input data-autofocus type="password" aria-label="PDF password" className="ev-field w-full" autoComplete="off" value={password} onChange={(event) => setPassword(event.currentTarget.value)} />
      </form>
    </Dialog>
  );
}

/** Asks for a PDF file's password in a dialog of its own (on top of whatever is shown); resolves null when cancelled. */
export function askPdfPassword(fileName: string): PdfPasswordAsker {
  return (wrong) =>
    new Promise((resolve) => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      const done = (value: string | null): void => {
        // Unmounted after this event has finished, as React asks.
        setTimeout(() => {
          root.unmount();
          host.remove();
        }, 0);
        resolve(value);
      };
      root.render(<PdfPasswordDialog fileName={fileName} wrong={wrong} onDone={done} />);
    });
}
