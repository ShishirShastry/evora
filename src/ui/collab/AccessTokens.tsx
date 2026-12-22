import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../../collab/api';
import { tokensApi as defaultApi, type AccessTokenInfo, type TokenScope, type TokensApi } from '../../collab/tokens';
import { Dialog } from '../components/Dialog';
import { dateLocale } from '../../i18n/translate';

/**
 * Account settings ▸ Access tokens: personal access tokens for the server's
 * developer API (docs/api.md, "Developer API"). A new token is shown once, to
 * copy; the list shows each token's name, scopes, last four characters, when
 * it was last used and when it expires, with Revoke.
 */

const day = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString(dateLocale(), { year: 'numeric', month: 'short', day: 'numeric' }) : '');

export function AccessTokensDialog({ onClose, api = defaultApi }: { onClose: () => void; api?: TokensApi }) {
  const [tokens, setTokens] = useState<AccessTokenInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<'read' | 'write'>('read');
  const [expiry, setExpiry] = useState<string>('90');
  const [made, setMade] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    api
      .list()
      .then(setTokens)
      .catch((cause: unknown) => setError(errorMessage(cause)));
  }, [api]);
  useEffect(refresh, [refresh]);

  const create = (): void => {
    if (!name.trim()) {
      setError('Give the token a name, such as the script that will use it.');
      return;
    }
    setBusy(true);
    setError(null);
    const scopes: TokenScope[] = scope === 'write' ? ['read', 'write'] : ['read'];
    api
      .create(name.trim(), scopes, expiry === 'never' ? null : Number(expiry))
      .then((token) => {
        setMade(token.token);
        setCopied(false);
        setName('');
        refresh();
      })
      .catch((cause: unknown) => setError(errorMessage(cause)))
      .finally(() => setBusy(false));
  };

  const revoke = (token: AccessTokenInfo): void => {
    setError(null);
    api
      .revoke(token.id)
      .then(refresh)
      .catch((cause: unknown) => setError(errorMessage(cause)));
  };

  return (
    <Dialog title="Access tokens" onClose={onClose} width={520}>
      <div className="flex flex-col gap-3 text-[13px] leading-relaxed">
        <p className="m-0 text-dim">
          A personal access token lets a script or another service use this server’s developer API as you: read your shared files as JSON, get pictures of their layers, read and post comments, and manage webhooks. Send it in the
          <code className="mx-1">X-Evora-Token</code>header. Anyone with a token can do what it allows, so keep it secret.
        </p>

        {made && (
          <div role="status" className="flex flex-col gap-2 rounded-[8px] bg-field p-2.5 shadow-[var(--ev-sunk)]">
            <span className="font-semibold text-ink">Copy your new token now: it will not be shown again.</span>
            <div className="flex items-center gap-2">
              <input className="ev-field min-w-0 flex-1 font-mono" readOnly aria-label="New token" value={made} onFocus={(event) => event.currentTarget.select()} />
              <button
                type="button"
                className="ev-button"
                onClick={() => {
                  void navigator.clipboard?.writeText(made).then(() => setCopied(true), () => undefined);
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        )}

        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <label className="flex min-w-[160px] flex-1 flex-col gap-1">
            <span className="text-dim">Name</span>
            <input className="ev-field" value={name} maxLength={100} placeholder="Build script" onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-dim">Scope</span>
            <select className="ev-field" aria-label="Scope" value={scope} onChange={(event) => setScope(event.target.value as 'read' | 'write')}>
              <option value="read">Read</option>
              <option value="write">Read and write</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-dim">Expires</span>
            <select className="ev-field" aria-label="Expires" value={expiry} onChange={(event) => setExpiry(event.target.value)}>
              <option value="7">In 7 days</option>
              <option value="30">In 30 days</option>
              <option value="90">In 90 days</option>
              <option value="365">In a year</option>
              <option value="never">Never</option>
            </select>
          </label>
          <button type="submit" className="ev-button ev-button-primary" disabled={busy}>
            Make token
          </button>
        </form>

        {error && (
          <p role="alert" className="m-0 text-danger">
            {error}
          </p>
        )}

        {tokens === null && !error && <p className="m-0 text-dim">Loading…</p>}
        {tokens && tokens.length === 0 && <p className="m-0 text-dim">You have no access tokens.</p>}
        {tokens && tokens.length > 0 && (
          <ul aria-label="Your access tokens" className="m-0 flex list-none flex-col gap-1 p-0">
            {tokens.map((token) => (
              <li key={token.id} className="flex items-center gap-2 rounded-[8px] bg-field px-2.5 py-2 shadow-[var(--ev-sunk)]">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-semibold text-ink">
                    {token.name} <span className="font-mono font-normal text-faint">…{token.hint}</span>
                  </span>
                  <span className="text-[12px] text-dim">
                    {token.scopes.includes('write') ? 'Read and write' : 'Read'} · made {day(token.createdAt)} · {token.lastUsedAt ? `last used ${day(token.lastUsedAt)}` : 'never used'} · {token.expiresAt ? `expires ${day(token.expiresAt)}` : 'never expires'}
                  </span>
                </div>
                <button type="button" className="ev-button" aria-label={`Revoke ${token.name}`} onClick={() => revoke(token)}>
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
