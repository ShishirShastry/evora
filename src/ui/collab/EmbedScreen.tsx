import { useEffect, useState } from 'react';
import { setGuest } from '../../collab/account';
import { api as defaultApi, errorMessage, type EvoraApi } from '../../collab/api';
import { linkOrigin } from '../../collab/endpoint';
import { sharingApi, type EmbedMode } from '../../collab/sharing';
import type { DocumentStorage } from '../../persistence/storage';
import { Logo } from '../components/Icon';
import { EditorScreen } from '../editor/EditorScreen';
import { PrototypeScreen } from '../prototype/PrototypeScreen';
import { parsePresentHash, presentHash } from '../prototype/links';
import { useAccount, useGuest } from './hooks';

/** The name an embed's visitor is seen by, when they have neither an account nor a guest name on this device. */
export const EMBED_GUEST_NAME = 'Visitor';

interface EmbedScreenProps {
  storage: DocumentStorage;
  docId: string;
  mode: EmbedMode;
  api?: EvoraApi;
}

/**
 * `/embed/<id>?mode=prototype|file`: a shared file shown in another site's
 * page (the iframe of the Share dialog's embed code). The server lets only
 * the sites the file allows frame this address; here the file opens for
 * whom its link lets in, as a guest when the visitor has no account, and
 * "Open in Evora" opens it in a tab of its own.
 */
export function EmbedScreen({ storage, docId, mode, api = defaultApi }: EmbedScreenProps) {
  const account = useAccount();
  const guest = useGuest();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A file embed whose link opens the prototype only is taken to the prototype (SharingSync goes to its address).
  const [shown, setShown] = useState<EmbedMode>(mode);

  useEffect(() => {
    const onHash = (): void => {
      if (parsePresentHash(window.location.hash)) setShown('prototype');
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    let current = true;
    sharingApi(api)
      .embedAllowed(docId)
      .then((result) => current && setAllowed(result.embed))
      .catch((cause: unknown) => {
        if (!current) return;
        setAllowed(false);
        setError(errorMessage(cause));
      });
    return () => {
      current = false;
    };
  }, [api, docId]);

  useEffect(() => {
    if (!allowed || account || guest) return;
    api
      .createGuest(EMBED_GUEST_NAME)
      .then(setGuest)
      .catch((cause: unknown) => setError(errorMessage(cause)));
  }, [allowed, account, guest, api]);

  const openInEvora = (): void => {
    const origin = linkOrigin().replace(/embed\/[^/]*$/, '');
    window.open(`${origin}${mode === 'prototype' ? presentHash(docId) : `#/doc/${encodeURIComponent(docId)}`}`, '_blank', 'noopener');
  };

  if (allowed && (account || guest)) {
    return shown === 'prototype' ? (
      <PrototypeScreen source="shared" storage={storage} fileId={docId} api={api} onExit={openInEvora} onHome={openInEvora} exitLabel="Open in Evora" comments={false} />
    ) : (
      <EditorScreen source="shared" storage={storage} fileId={docId} onExit={openInEvora} />
    );
  }
  return (
    <main aria-label="Embedded file" className="flex h-full flex-col items-center justify-center gap-3 bg-bg p-6 text-center">
      <Logo size={32} />
      {allowed === null && !error && <p className="m-0 text-dim">Loading…</p>}
      {allowed === false && (
        <p role="alert" className="m-0 max-w-sm text-dim">
          {error ?? 'This file cannot be embedded. Its owner can turn embedding on in the Share dialog.'}
        </p>
      )}
      {allowed && error && (
        <p role="alert" className="m-0 max-w-sm text-danger">
          {error}
        </p>
      )}
    </main>
  );
}
