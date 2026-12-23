import { useMemo, useState } from 'react';
import { sitesApi, type SiteDomain } from '../../collab/sites';
import { useCollab } from '../collab/CollabContext';
import { copyText } from '../collab/hooks';
import { Row } from './WebsiteFields';

/** A domain of its own for a website on the collaboration server: which one, and the DNS record that proves it. */
export function WebsiteDomain({ docId, domain, busy, act: doing, onChange }: { docId: string; domain: SiteDomain | null; busy: boolean; act: (what: string, action: () => Promise<string | null>) => void; onChange: (domain: SiteDomain | null) => void }) {
  const session = useCollab();
  const sites = useMemo(() => sitesApi(session.api), [session]);
  const [typed, setTyped] = useState(domain?.domain ?? '');
  const changed = typed.trim() !== '' && typed.trim().toLowerCase() !== domain?.domain;
  return (
    <section aria-label="Domain" className="flex flex-col gap-2 border-t border-line pt-2">
      <Row label="Domain">
        <input aria-label="Website domain" className="ev-field min-w-0 flex-1" value={typed} placeholder="www.example.com" maxLength={253} disabled={busy} spellCheck={false} onChange={(event) => setTyped(event.currentTarget.value)} />
        {changed && (
          <button
            type="button"
            className="ev-button"
            disabled={busy}
            onClick={() =>
              doing('Saving the domain…', async () => {
                const next = await sites.chooseDomain(docId, typed);
                onChange(next);
                setTyped(next.domain);
                return null;
              })
            }
          >
            Use domain
          </button>
        )}
        {domain && !changed && (
          <button
            type="button"
            className="ev-button"
            disabled={busy}
            onClick={() =>
              doing('Removing the domain…', async () => {
                await sites.dropDomain(docId);
                onChange(null);
                setTyped('');
                return 'The website no longer has a domain of its own.';
              })
            }
          >
            Remove domain
          </button>
        )}
      </Row>
      {domain && !changed && domain.verified && <p className="m-0 text-[11px] text-faint">The website is shown at {domain.domain} once the domain points to this server.</p>}
      {domain && !changed && !domain.verified && (
        <>
          <p className="m-0 text-[11px] text-faint">To show that the domain is yours, add this TXT record where you manage it, and point the domain to this server. Then check it: a new record can take a while to be seen.</p>
          <dl className="m-0 grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1 text-[11.5px]">
            {(
              [
                ['Name', domain.record.name],
                ['Value', domain.record.value],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-dim">{label}</dt>
                <dd className="m-0 min-w-0 select-all break-all font-mono">{value}</dd>
                <button type="button" className="ev-button" aria-label={`Copy the ${label.toLowerCase()} of the record`} onClick={() => void copyText(value)}>
                  Copy
                </button>
              </div>
            ))}
          </dl>
          <div className="flex justify-end">
            <button
              type="button"
              className="ev-button"
              disabled={busy}
              onClick={() =>
                doing('Looking up the domain…', async () => {
                  const next = await sites.checkDomain(docId);
                  onChange(next);
                  return `The website now has the domain ${next.domain}.`;
                })
              }
            >
              Check domain
            </button>
          </div>
        </>
      )}
    </section>
  );
}
