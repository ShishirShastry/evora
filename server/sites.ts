/**
 * Websites: a page of a shared file published at an address of this server,
 * `/site/<name>/`. The app makes the files (src/engine/export/website.ts)
 * and sends them as one ZIP archive; they are kept in the database, so a
 * site is replaced as a whole, is part of a backup, and is gone with its file.
 *
 * - GET    /api/documents/:id/site            -> {enabled, site: SiteInfo | null}   whoever may open the file
 * - PUT    /api/documents/:id/site?name=&title= -> SiteInfo   an editor with an account; the body is the ZIP
 * - DELETE /api/documents/:id/site            -> {}   an editor with an account
 *
 * With EVORA_PUBLIC_URL set, the first also says `domains: true` and, to an
 * editor, the `domain` of the site (server/site-domains.ts).
 *
 * A file has one site. Publishing it again replaces it; under another name
 * the old address stops working. A site of a file in the trash is not served.
 *
 * ## Why a published page cannot reach the app
 *
 * A site is served from the same host as the app, and its files are whatever
 * an editor sent. Its pages therefore carry `Content-Security-Policy: sandbox`
 * without `allow-same-origin`: the browser gives them an origin of their own,
 * so a script in one cannot read the app's storage (where the session is),
 * call the API as the visitor, or be seen by other pages as part of the app.
 * `connect-src 'none'` and `form-action 'none'` stop a page from sending what
 * a visitor types anywhere. A server that is not to hold websites is started
 * with EVORA_SITES=off.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { inflateRaw } from 'node:zlib';
import { canEdit, type UserRef } from '../src/collab/protocol.ts';
import { readZip } from '../src/core/files/zip.ts';
import type { ApiExtension } from './api.ts';
import { readBody, securityHeaders } from './http.ts';
import { domainInfo, domainRoutes, setupDomains, type DomainInfo, type TxtLookup } from './site-domains.ts';
import { TRASH_WORKSPACE, newId, now, userRef, type Store } from './store.ts';

export const SITE_PATH = '/site/';

/** The most files a site may have. */
export const MAX_SITE_FILES = 3000;

export interface SiteInfo {
  /** Its address on this server: /site/<name>/. */
  name: string;
  title: string;
  publishedAt: string;
  publishedBy: UserRef | null;
  /** Bytes, all files together. */
  size: number;
  files: number;
}

/** What a site may be made of; nothing else is taken, or served. */
const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
};

const FILE_PATH = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]{0,120}\/){0,3}[A-Za-z0-9_-][A-Za-z0-9._-]{0,120}$/;
const SITE_NAME = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;

function typeOf(path: string): string | undefined {
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  return extension === undefined || !Object.hasOwn(TYPES, extension) ? undefined : TYPES[extension];
}

export const SITE_CSP = [
  // Links to other sites open in ordinary windows of their own.
  'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation allow-top-navigation-to-custom-protocols',
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "frame-src 'self' data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

interface SiteRow {
  doc_id: string;
  name: string;
  title: string;
  publication: string;
  published_at: string;
  published_by: string;
  size: number;
  files: number;
}

export function setup(store: Store): void {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS sites (
      doc_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
      name TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      publication TEXT NOT NULL,
      published_at TEXT NOT NULL,
      published_by TEXT NOT NULL,
      size INTEGER NOT NULL,
      files INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS site_files (
      doc_id TEXT NOT NULL REFERENCES sites(doc_id) ON DELETE CASCADE,
      path TEXT NOT NULL,
      bytes BLOB NOT NULL,
      PRIMARY KEY (doc_id, path)
    );
  `);
  setupDomains(store);
}

const inflate = promisify(inflateRaw) as (bytes: Uint8Array, options: { maxOutputLength: number }) => Promise<Buffer>;

export interface SiteOptions {
  /** Whether sites may be published and are served (on by default). */
  enabled?: boolean;
  /** Looks up the TXT records that prove a domain; the system's DNS unless given. */
  lookupTxt?: TxtLookup;
}

export function extensionFor(options: SiteOptions = {}, publicUrl: string | null = null): ApiExtension {
  const enabled = options.enabled !== false;
  const domains = domainRoutes({ enabled, publicUrl, lookup: options.lookupTxt });
  return (kit) => {
    const { store, route, HttpError } = kit;

    const infoOf = (docId: string): SiteInfo | null => {
      const row = store.one<SiteRow>('SELECT * FROM sites WHERE doc_id = ?', docId);
      if (!row) return null;
      const by = store.userById(row.published_by);
      return { name: row.name, title: row.title, publishedAt: row.published_at, publishedBy: by ? userRef(by) : null, size: Number(row.size), files: Number(row.files) };
    };

    return [
      route('GET', '/api/documents/:id/site', (ctx, params) => {
        const { doc, role } = kit.docOf(ctx, params.id as string);
        const domain: { domains?: boolean; domain?: DomainInfo | null } = enabled && publicUrl ? { domains: true, domain: canEdit(role) && ctx.who.kind === 'user' ? domainInfo(store, doc.id) : null } : {};
        return { enabled, site: enabled ? infoOf(doc.id) : null, ...domain };
      }),

      route('PUT', '/api/documents/:id/site', async (ctx, params) => {
        const { doc, role } = kit.docOf(ctx, params.id as string);
        if (!canEdit(role)) throw new HttpError(403, 'Only people who can edit the file can publish its website');
        const user = kit.requireUser(ctx);
        kit.requireChangeable(doc);
        if (!enabled) throw new HttpError(403, 'Websites are turned off on this server');
        const query = new URL(ctx.req.url ?? '/', 'http://localhost').searchParams;
        const name = (query.get('name') ?? '').trim().toLowerCase();
        if (!SITE_NAME.test(name)) throw new HttpError(400, 'An address is 3 to 48 small letters, digits and hyphens');
        const title = (query.get('title') ?? '').trim().slice(0, 200) || doc.name;
        const taken = (): boolean => store.one('SELECT doc_id FROM sites WHERE name = ? AND doc_id <> ?', name, doc.id) !== undefined;
        const refuse = (): never => {
          throw new HttpError(409, 'That address is taken: choose another');
        };
        if (taken()) refuse();

        const body = await readBody(ctx.req, kit.maxUploadBytes);
        let entries;
        try {
          entries = await readZip(body, (bytes, limit) => inflate(bytes, { maxOutputLength: Math.max(1, limit ?? kit.maxUploadBytes) }), kit.maxUploadBytes);
        } catch {
          throw new HttpError(400, 'The website could not be read: it must be a ZIP archive within the upload limit');
        }
        if (entries.length > MAX_SITE_FILES) throw new HttpError(400, `A website may have at most ${MAX_SITE_FILES} files`);
        const files = new Map<string, Uint8Array>();
        for (const entry of entries) {
          if (!FILE_PATH.test(entry.name) || !typeOf(entry.name)) throw new HttpError(400, `A website may not have a file called "${entry.name.slice(0, 80)}"`);
          files.set(entry.name, entry.bytes);
        }
        if (!files.has('index.html')) throw new HttpError(400, 'A website needs a home page, index.html');
        const size = [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0);

        store.tx(() => {
          // What was true before the body was read may not be any more.
          const current = store.docById(doc.id);
          if (!current || current.workspace_id === TRASH_WORKSPACE) throw new HttpError(410, 'This file is in the trash');
          if (taken()) refuse();
          store.run('DELETE FROM sites WHERE doc_id = ?', doc.id);
          store.run('INSERT INTO sites (doc_id, name, title, publication, published_at, published_by, size, files) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', doc.id, name, title, newId(), now(), user.id, size, files.size);
          for (const [path, bytes] of files) store.run('INSERT INTO site_files (doc_id, path, bytes) VALUES (?, ?, ?)', doc.id, path, bytes);
        });
        return infoOf(doc.id) as SiteInfo;
      }),

      route('DELETE', '/api/documents/:id/site', (ctx, params) => {
        const { doc, role } = kit.docOf(ctx, params.id as string);
        if (!canEdit(role)) throw new HttpError(403, 'Only people who can edit the file can take its website down');
        kit.requireUser(ctx);
        store.run('DELETE FROM sites WHERE doc_id = ?', doc.id);
        return {};
      }),

      ...domains(kit),
    ];
  };
}

function plain(res: ServerResponse, status: number, text: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache', ...extra });
  res.end(text);
}

/** The part of a file a `Range` header asks for, when it is one plain range; null for the whole file. */
function rangeOf(header: string | undefined, size: number): { start: number; end: number } | 'none' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!match || (match[1] === '' && match[2] === '')) return null;
  const last = size - 1;
  const start = match[1] === '' ? Math.max(0, size - Number(match[2])) : Number(match[1]);
  const end = match[1] === '' || match[2] === '' ? last : Math.min(last, Number(match[2]));
  return start > end || start > last ? 'none' : { start, end };
}

/**
 * Answers a request under /site/ with a file of a published website, or, for
 * a domain of its own, with a file of the website of `docId`: nothing else is
 * ever answered there.
 */
export function serveSite(store: Store, options: SiteOptions, req: IncomingMessage, res: ServerResponse, docId?: string): void {
  securityHeaders(req, res);
  // An opener policy on a sandboxed page makes the browser refuse to show it; the page's origin is its own anyway.
  res.removeHeader('Cross-Origin-Opener-Policy');
  res.setHeader('Content-Security-Policy', SITE_CSP);
  // What else is at someone's domain is not for this server to decide.
  if (docId !== undefined) res.removeHeader('Strict-Transport-Security');
  if (req.method !== 'GET' && req.method !== 'HEAD') return plain(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
  const missing = (): void => plain(res, 404, 'There is no website here.');
  let path: string;
  try {
    path = decodeURIComponent((req.url ?? '/').split('?')[0] as string);
  } catch {
    return missing();
  }
  if (options.enabled === false) return missing();
  let file: string | undefined;
  let site: (SiteRow & { workspace_id: string }) | undefined;
  if (docId !== undefined) {
    file = path.replace(/^\//, '');
    site = store.one('SELECT sites.*, documents.workspace_id FROM sites JOIN documents ON documents.id = sites.doc_id WHERE sites.doc_id = ?', docId);
  } else {
    const match = /^\/site\/([^/]*)(?:\/(.*))?$/.exec(path);
    const name = match?.[1] ?? '';
    file = match?.[2];
    if (SITE_NAME.test(name)) site = store.one('SELECT sites.*, documents.workspace_id FROM sites JOIN documents ON documents.id = sites.doc_id WHERE sites.name = ?', name);
  }
  if (!site || site.workspace_id === TRASH_WORKSPACE) return missing();
  // The pages' links are relative, so the address of the site ends in a slash.
  if (file === undefined) return plain(res, 308, '', { Location: `${SITE_PATH}${site.name}/` });
  const wanted = file === '' ? 'index.html' : file;
  const type = typeOf(wanted);
  const row = type ? store.one<{ bytes: Uint8Array }>('SELECT bytes FROM site_files WHERE doc_id = ? AND path = ?', site.doc_id, wanted) : undefined;
  if (!row || !type) return missing();
  const bytes = Buffer.from(row.bytes.buffer, row.bytes.byteOffset, row.bytes.byteLength);
  const etag = `"${createHash('sha256').update(`${site.publication}/${wanted}`).digest('hex').slice(0, 32)}"`;
  const headers: Record<string, string | number> = {
    'Content-Type': type,
    ETag: etag,
    // Asked for again each time, so that a new publication shows at once; unchanged files answer 304.
    'Cache-Control': 'no-cache',
    'Accept-Ranges': 'bytes',
    // The pages have an origin of their own, to which their own fonts are another site's.
    'Access-Control-Allow-Origin': '*',
  };
  if (req.headers['if-none-match']?.split(',').some((tag) => tag.trim().replace(/^W\//, '') === etag)) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  const range = rangeOf(req.headers.range, bytes.length);
  if (range === 'none') return plain(res, 416, '', { 'Content-Range': `bytes */${bytes.length}` });
  const part = range ? bytes.subarray(range.start, range.end + 1) : bytes;
  if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${bytes.length}`;
  res.writeHead(range ? 206 : 200, { ...headers, 'Content-Length': part.length });
  res.end(req.method === 'HEAD' ? undefined : part);
}
