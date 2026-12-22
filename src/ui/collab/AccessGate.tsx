import { useEffect, useState, type FormEvent } from 'react';
import { api as defaultApi, errorMessage, type EvoraApi } from '../../collab/api';
import { sharingApi, type LinkStatus } from '../../collab/sharing';
import { AccountDialog } from './AccountDialog';

interface AccessGateProps {
  docId: string;
  api?: EvoraApi;
  /** Whether the person has an account (only an account can ask for access). */
  signedIn: boolean;
  /** Whether to offer signing in to someone without an account here; false where the screen has its own button for it. */
  offerSignIn?: boolean;
  /** Called once the password was given, or the person signed in: open the file again. */
  onUnlocked: () => void;
}

/**
 * What someone refused a shared file is offered: the link's password when it
 * needs one, word that the link has expired, or a request for access sent to
 * the file's owners. Shown under the refusal by the editor and the prototype.
 */
export function AccessGate({ docId, api = defaultApi, signedIn, offerSignIn = true, onUnlocked }: AccessGateProps) {
  const sharing = sharingApi(api);
  const [status, setStatus] = useState<LinkStatus | null>(null);
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [wanted, setWanted] = useState<'viewer' | 'editor'>('viewer');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    let current = true;
    sharing
      .linkStatus(docId)
      .then((result) => current && setStatus(result.available === false ? null : result))
      // No link to speak of: only a request for access is offered.
      .catch(() => current && setStatus(null));
    return () => {
      current = false;
    };
  }, [api, docId]);

  const unlock = (event: FormEvent): void => {
    event.preventDefault();
    if (!password) return;
    setBusy(true);
    setError(null);
    sharing
      .unlock(docId, password)
      .then(() => onUnlocked())
      .catch((cause: unknown) => setError(errorMessage(cause)))
      .finally(() => setBusy(false));
  };

  const ask = (event: FormEvent): void => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    sharing
      .requestAccess(docId, wanted, message.trim())
      .then(() => setSent(true))
      .catch((cause: unknown) => setError(errorMessage(cause)))
      .finally(() => setBusy(false));
  };

  return (
    <div aria-label="Access to this file" className="flex w-full max-w-sm flex-col gap-3 text-left">
      {status?.expired && (
        <p role="status" className="m-0 text-center text-dim">
          This link has expired. Ask the file’s owner for a new one, or for access.
        </p>
      )}
      {status && !status.expired && status.passwordRequired && !status.unlocked && (
        <form className="flex flex-col gap-2" onSubmit={unlock} aria-label="Link password">
          <p className="m-0 text-center text-dim">This link is protected with a password.</p>
          <input
            className="ev-field"
            type="password"
            aria-label="Password"
            placeholder="Password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button type="submit" className="ev-button ev-button-primary" disabled={busy || !password}>
            Continue
          </button>
        </form>
      )}
      {signedIn ? (
        sent ? (
          <p role="status" className="m-0 text-center text-success">
            Request sent. You’ll get a notification when the owner answers.
          </p>
        ) : (
          <form className="flex flex-col gap-2" onSubmit={ask} aria-label="Request access">
            <div className="flex items-center gap-2">
              <span className="flex-1 text-dim">Ask the owner for access</span>
              <select aria-label="Access to ask for" className="ev-field !h-7 !w-auto" value={wanted} onChange={(event) => setWanted(event.target.value as 'viewer' | 'editor')}>
                <option value="viewer">Can view</option>
                <option value="editor">Can edit</option>
              </select>
            </div>
            <input className="ev-field" aria-label="Message to the owner" placeholder="Add a note (optional)" maxLength={500} value={message} onChange={(event) => setMessage(event.target.value)} />
            <button type="submit" className="ev-button" disabled={busy}>
              Request access
            </button>
          </form>
        )
      ) : (
        <div className="flex flex-col items-center gap-2">
          <p className="m-0 text-center text-[11px] text-dim">Sign in to ask the owner for access.</p>
          {offerSignIn && (
            <button type="button" className="ev-button ev-button-primary !h-8 !px-4" onClick={() => setSigningIn(true)}>
              Sign in
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="m-0 text-center text-danger">
          {error}
        </p>
      )}
      {signingIn && <AccountDialog api={api} reason="Sign in with the account this file is shared with, or to ask its owner for access." onClose={() => setSigningIn(false)} onDone={onUnlocked} />}
    </div>
  );
}
