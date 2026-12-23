/**
 * Domains of websites: a published site shown at the root of a domain of its
 * own (`https://www.example.com/`), as well as at `/site/<name>/`.
 *
 * - PUT    /api/documents/:id/site/domain  {domain} -> DomainInfo   asks for a domain; not used yet
 * - POST   /api/documents/:id/site/domain/check     -> DomainInfo   looks up the record that proves it, and uses it
 * - DELETE /api/documents/:id/site/domain           -> {}
 * - GET    /api/site-domains/check?domain=          -> 200 or 404, for a proxy that asks before it gets a certificate
 *
 * All but the last take an editor with an account.
 *
 * ## Whose domain it is
 *
 * A domain is used once its DNS has a TXT record, `_evora.<domain>`, with a
 * token made for that one file: only who runs the domain can add it. Anyone
 * may ask for any domain; until it is proved, asking changes nothing for
 * anybody. A proved domain belongs to one site: another file gets it only
 * with its own token there and the first one's gone (the domain was sold,
 * say).
 *
 * ## What such a domain can reach
 *
 * `siteAtHost` is asked before anything else is (server/app.ts). A request
 * for a proved domain is only ever answered with a file of its website, or
 * 404 (also when the site was taken down): never the app, the API or the live
 * connection. It is matched on the `Host` header alone, so a proxy in front
 * has to pass that on. The address of the app (EVORA_PUBLIC_URL) cannot be
 * asked for, and without one set there are no domains, since the server
 * would not know which name is its own.
 */
import { randomBytes } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import { canEdit } from '../src/collab/protocol.ts';
import type { ApiExtension } from './api.ts';
import { now, type Store } from './store.ts';

/** The TXT records of a name, each in the pieces DNS sends it in. */
export type TxtLookup = (name: string) => Promise<string[][]>;

export interface DomainOptions {
  /** The app's own origin (EVORA_PUBLIC_URL); null: no domains. */
  publicUrl: string | null;
  lookup?: TxtLookup;
}

export interface DomainInfo {
  domain: string;
  /** Whether it was proved, and is used. */
  verified: boolean;
  /** The TXT record that proves it. */
  record: { name: string; value: string };
}

interface DomainRow {
  doc_id: string;
  domain: string;
  token: string;
  verified_at: string | null;
}

export function setupDomains(store: Store): void {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS site_domains (
      doc_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
      domain TEXT NOT NULL,
      token TEXT NOT NULL,
      verified_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS site_domains_proved ON site_domains(domain) WHERE verified_at IS NOT NULL;
  `);
}

/** A domain as DNS and browsers write it, or null when it is not one a website can have. */
export function domainOf(text: string): string | null {
  const typed = text.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '').replace(/\.$/, '');
  if (typed === '' || /[\s/:@?#%\\]/.test(typed)) return null;
  const domain = domainToASCII(typed);
  if (domain.length > 240 || isIP(domain) || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(domain)) return null;
  // Names that only mean something on one computer or network.
  return /\.(localhost|local|internal|test|invalid|example|onion|arpa)$/.test(domain) ? null : domain;
}

/** The name in a `Host` header, without its port. */
export function hostName(header: string | undefined): string {
  return (header ?? '').trim().toLowerCase().replace(/:\d*$/, '').replace(/\.$/, '');
}

/** The file whose website a host name shows, whether the site is published now or not; null when the name is not a website's. */
export function siteAtHost(store: Store, header: string | undefined): string | null {
  const host = hostName(header);
  if (!host.includes('.')) return null;
  return store.one<{ doc_id: string }>('SELECT doc_id FROM site_domains WHERE domain = ? AND verified_at IS NOT NULL', host)?.doc_id ?? null;
}

const recordOf = (row: Pick<DomainRow, 'domain' | 'token'>): { name: string; value: string } => ({ name: `_evora.${row.domain}`, value: `evora-site=${row.token}` });

/** What an editor sees of a file's domain. */
export function domainInfo(store: Store, docId: string): DomainInfo | null {
  const row = store.one<DomainRow>('SELECT * FROM site_domains WHERE doc_id = ?', docId);
  return row ? { domain: row.domain, verified: row.verified_at !== null, record: recordOf(row) } : null;
}

const lookupTxt: TxtLookup = (name) => new Resolver({ timeout: 4000, tries: 2 }).resolveTxt(name);

export function domainRoutes(options: DomainOptions & { enabled: boolean }): ApiExtension {
  const lookup = options.lookup ?? lookupTxt;
  const own = options.publicUrl ? new URL(options.publicUrl).hostname.toLowerCase() : null;
  /** Whether a domain's DNS has a file's token; null when it could not be asked. */
  const proves = async (row: Pick<DomainRow, 'domain' | 'token'>): Promise<boolean | null> => {
    const { name, value } = recordOf(row);
    try {
      return (await lookup(name)).some((pieces) => pieces.join('').trim() === value);
    } catch (error) {
      return ['ENOTFOUND', 'ENODATA'].includes((error as { code?: string }).code ?? '') ? false : null;
    }
  };
  return (kit) => {
    const { store, route, HttpError } = kit;
    const editor = (ctx: Parameters<Parameters<typeof route>[2]>[0], id: string) => {
      const { doc, role } = kit.docOf(ctx, id);
      if (!canEdit(role)) throw new HttpError(403, 'Only people who can edit the file can choose the domain of its website');
      kit.requireUser(ctx);
      kit.requireChangeable(doc);
      return doc;
    };
    const available = (): string => {
      if (!options.enabled) throw new HttpError(403, 'Websites are turned off on this server');
      if (!own) throw new HttpError(403, 'Domains for websites need the address of this server to be set (EVORA_PUBLIC_URL)');
      return own;
    };
    return [
      route('PUT', '/api/documents/:id/site/domain', async (ctx, params) => {
        const doc = editor(ctx, params.id as string);
        const app = available();
        const { domain: typed } = await ctx.json();
        const domain = typeof typed === 'string' ? domainOf(typed) : null;
        if (!domain) throw new HttpError(400, 'That is not a domain name: write it like www.example.com');
        if (domain === app) throw new HttpError(400, 'That is the address of Evora itself: choose another for the website');
        const before = domainInfo(store, doc.id);
        if (before?.domain === domain) return before;
        store.run('INSERT INTO site_domains (doc_id, domain, token, verified_at) VALUES (?, ?, ?, NULL) ON CONFLICT(doc_id) DO UPDATE SET domain = excluded.domain, token = excluded.token, verified_at = NULL', doc.id, domain, randomBytes(20).toString('hex'));
        return domainInfo(store, doc.id);
      }),

      route('POST', '/api/documents/:id/site/domain/check', async (ctx, params) => {
        const doc = editor(ctx, params.id as string);
        available();
        const row = store.one<DomainRow>('SELECT * FROM site_domains WHERE doc_id = ?', doc.id);
        if (!row) throw new HttpError(404, 'This website has no domain');
        const proved = await proves(row);
        if (proved === null) throw new HttpError(502, 'The domain could not be looked up now: try again later');
        if (!proved) throw new HttpError(409, `There is no TXT record ${recordOf(row).name} with the value shown yet. A new record can take a while to be seen`);
        const other = store.one<DomainRow>('SELECT * FROM site_domains WHERE domain = ? AND verified_at IS NOT NULL AND doc_id <> ?', row.domain, doc.id);
        // Whoever proved it first keeps it for as long as their record is there.
        if (other && (await proves(other)) !== false) throw new HttpError(409, 'Another website has that domain');
        store.tx(() => {
          const current = store.one<DomainRow>('SELECT * FROM site_domains WHERE doc_id = ?', doc.id);
          if (current?.token !== row.token) throw new HttpError(409, 'The domain was changed in the meantime');
          if (other) store.run('UPDATE site_domains SET verified_at = NULL WHERE doc_id = ? AND token = ?', other.doc_id, other.token);
          if (store.one('SELECT doc_id FROM site_domains WHERE domain = ? AND verified_at IS NOT NULL AND doc_id <> ?', row.domain, doc.id)) throw new HttpError(409, 'Another website has that domain');
          store.run('UPDATE site_domains SET verified_at = ? WHERE doc_id = ?', now(), doc.id);
        });
        return domainInfo(store, doc.id);
      }),

      route('DELETE', '/api/documents/:id/site/domain', (ctx, params) => {
        const doc = editor(ctx, params.id as string);
        store.run('DELETE FROM site_domains WHERE doc_id = ?', doc.id);
        return {};
      }),

      route('GET', '/api/site-domains/check', (ctx) => {
        const domain = new URL(ctx.req.url ?? '/', 'http://localhost').searchParams.get('domain') ?? '';
        if (!options.enabled || siteAtHost(store, domain) === null) throw new HttpError(404, 'No website has that domain');
        return {};
      }),
    ];
  };
}
