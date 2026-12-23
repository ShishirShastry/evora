/**
 * Sharing controls of a shared file, as Figma has them, on the self-hosted
 * server: free, for every file.
 *
 * - **Prototype-only links.** A link that lets anyone view can open the
 *   prototype only (`linkScope: 'prototype'`): someone whose only access is
 *   that link may read what the prototype needs (the registers of what it can
 *   reach, see prototype-scope.ts, its images, and the comment threads they
 *   wrote in themselves) and nothing else that goes through `docOf`
 *   (versions, branches, the developer API, exports, copies, the library);
 *   the app opens the file for them straight into presentation.
 * - **Passwords.** A link can need a password (kept as a scrypt hash, like
 *   account passwords). Someone gives it once (`POST …/unlock`, a guest or an
 *   account); wrong attempts are limited per person and per address. A new
 *   password locks out everyone who gave the old one. Members never need it.
 * - **Expiry.** A link can stop working at a time; open connections that hold
 *   their access only through it are closed then.
 * - **Embeds.** `/embed/<id>?mode=file|prototype` is the app, framed by the
 *   sites the file allows (`embed: 'off' | 'any' | 'listed'` with
 *   `embedOrigins`): the server sends `frame-ancestors` for it.
 * - **Requests for access.** Someone with an account and no (or too little)
 *   access asks; the file's owners are notified and grant (a role) or deny;
 *   the person asking is told either way.
 * - **Transferring ownership** to someone who is in the file or its
 *   workspace: they become its owner, the former owner an editor.
 * - **Viewers may not copy, export or use Dev Mode** (`restrictViewers`):
 *   the developer API (files, nodes, rendered images) and duplicating are
 *   refused to viewers; the app hides copy, export and Dev Mode for them.
 *
 * Routes (JSON under /api):
 * - GET    /documents/:id/sharing                -> SharingInfo           (anyone who can open it; settings for editors)
 * - PATCH  /documents/:id/sharing  {linkScope?, password?, expiresAt?, embed?, embedOrigins?, restrictViewers?} -> SharingInfo (owner, editor; an account)
 * - GET    /documents/:id/link                   -> LinkStatus            (anyone: only for a file whose link is on)
 * - POST   /documents/:id/unlock  {password}     -> {ok: true}            (a guest or an account; limited)
 * - POST   /documents/:id/access-requests {role?, message?} -> AccessRequest (201) (an account)
 * - GET    /documents/:id/access-requests        -> AccessRequest[]       (owner, editor)
 * - POST   /access-requests/:id/grant {role?}    -> AccessRequest         (owner, editor; only an owner grants owner)
 * - POST   /access-requests/:id/deny             -> AccessRequest         (owner, editor)
 * - POST   /documents/:id/transfer {userId}      -> DocInfo               (owner)
 * - GET    /embed/:id                            -> {embed: boolean}      (anyone)
 */
import type { DocInfo, Role, Thread, UserRef } from '../src/collab/protocol.ts';
import type { PrototypeScope } from './prototype-scope.ts';
import { RateLimiter, hashPassword, verifyPassword } from './auth.ts';
import type { ApiExtension, Ctx } from './api.ts';
import { newId, now, personId, TRASH_WORKSPACE, userRef, type DocRow, type Identity, type Store } from './store.ts';

export type LinkScope = 'file' | 'prototype';
export type EmbedSetting = 'off' | 'any' | 'listed';

/** The settings of a file, as its editors see them (never the password itself or its hash). */
export interface SharingSettings {
  linkScope: LinkScope;
  hasPassword: boolean;
  expiresAt: string | null;
  embed: EmbedSetting;
  embedOrigins: string[];
  restrictViewers: boolean;
}

/** What GET …/sharing says to someone who can open the file. */
export interface SharingInfo {
  /** What they may open: the whole file, or its prototype only. */
  scope: LinkScope;
  /** Whether copying, exporting and Dev Mode are off for them (a viewer of a file that restricts viewers). */
  copyRestricted: boolean;
  /** Whether they may change these settings. */
  canManage: boolean;
  /** For those who may change them. */
  settings: SharingSettings | null;
}

/** What GET …/link says, to anyone, about a file whose link is on. */
export interface LinkStatus {
  /** False when the file has no link anyone can open (or there is no such file). */
  available: boolean;
  passwordRequired: boolean;
  /** Whether the person asking has given the password (always true without one). */
  unlocked: boolean;
  expired: boolean;
  scope: LinkScope;
}

export interface AccessRequestInfo {
  id: string;
  docId: string;
  user: UserRef & { email?: string };
  role: Role;
  message: string;
  status: 'pending' | 'granted' | 'denied';
  createdAt: string;
}

interface SettingsRow {
  doc_id: string;
  link_scope: LinkScope;
  password_hash: string | null;
  password_version: string | null;
  expires_at: string | null;
  embed: EmbedSetting;
  embed_origins: string;
  restrict_viewers: number;
  updated_at: string;
}

interface RequestRow {
  id: string;
  doc_id: string;
  user_id: string;
  role: Role;
  message: string;
  status: 'pending' | 'granted' | 'denied';
  created_at: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS share_settings (
  doc_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  link_scope TEXT NOT NULL DEFAULT 'file',
  password_hash TEXT,
  password_version TEXT,
  expires_at TEXT,
  embed TEXT NOT NULL DEFAULT 'off',
  embed_origins TEXT NOT NULL DEFAULT '[]',
  restrict_viewers INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS share_unlocks (
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL,
  version TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (doc_id, person_id)
);
CREATE TABLE IF NOT EXISTS access_requests (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT
);
CREATE INDEX IF NOT EXISTS access_requests_doc ON access_requests (doc_id, status);
`;

/** At most this many origins may frame a file. */
export const MAX_EMBED_ORIGINS = 20;
/** Wrong passwords one person may give for one file, and one address for any, in LIMIT_WINDOW_MS. */
export const UNLOCK_FAILURES_PER_PERSON = 10;
export const UNLOCK_FAILURES_PER_ADDRESS = 50;
export const LIMIT_WINDOW_MS = 15 * 60 * 1000;
/** Requests for access one account may make in LIMIT_WINDOW_MS. */
export const ACCESS_REQUESTS_PER_WINDOW = 30;

/**
 * What a prototype-only viewer may reach through `docOf`: reading the file to
 * play it, its images, its comments, and answering its polls. Everything else is refused.
 */
export const PROTOTYPE_ROUTES: ReadonlySet<string> = new Set([
  'GET /api/documents/:id',
  'GET /api/documents/:id/registers',
  'GET /api/documents/:id/assets/:hash',
  'GET /api/documents/:id/threads',
  'POST /api/documents/:id/threads',
  'GET /api/documents/:id/reads',
  'GET /api/documents/:id/branch',
  'GET /api/documents/:id/sharing',
  // Someone watching a slide show answers its polls (server/polls.ts); they are told the totals and their own answer.
  'PUT /api/documents/:id/polls/:layerId/answer',
  'PUT /api/favorites/:docId',
  'POST /api/recents/:docId',
]);

/** What a viewer of a file that restricts viewers may not do: read it through the developer API, export it, or copy it. */
export const RESTRICTED_ROUTES: ReadonlySet<string> = new Set([
  'GET /api/v1/files/:key',
  'GET /api/v1/files/:key/nodes',
  'GET /api/v1/images/:key',
  'GET /api/v1/images/:key/:nodeId',
  'POST /api/documents/:id/duplicate',
  'POST /api/documents/:id/versions/:versionId/duplicate',
]);

const ORIGIN = /^https?:\/\/(?:[A-Za-z0-9-]+\.)*[A-Za-z0-9-]+(?::\d{1,5})?$/;

const hooked = new WeakSet<Store>();

export function setup(store: Store): void {
  store.db.exec(SCHEMA);
  if (hooked.has(store)) return;
  hooked.add(store);
  store.linkGate = (doc, who) => linkWorks(store, doc, who);
  store.seesAll = (doc, who) => scopeOf(store, doc, who) === 'file';
}

function settingsOf(store: Store, docId: string): SettingsRow | undefined {
  return store.one<SettingsRow>(`SELECT * FROM share_settings WHERE doc_id = ?`, docId);
}

function expired(row: SettingsRow | undefined, at = Date.now()): boolean {
  return !!row?.expires_at && Date.parse(row.expires_at) <= at;
}

function unlocked(store: Store, row: SettingsRow, who: Identity): boolean {
  if (!row.password_hash) return true;
  const id = personId(who);
  if (!id) return false;
  const held = store.one<{ version: string }>(`SELECT version FROM share_unlocks WHERE doc_id = ? AND person_id = ?`, row.doc_id, id);
  return !!held && held.version === row.password_version;
}

/** Whether a file's link gives anything to someone now: not after it expired, nor before they gave its password. */
export function linkWorks(store: Store, doc: DocRow, who: Identity): boolean {
  if (doc.link_access === 'none') return true;
  const row = settingsOf(store, doc.id);
  if (!row) return true;
  if (expired(row)) return false;
  return unlocked(store, row, who);
}

/** Whether someone may open a file only as its prototype: a viewer whose only access is a prototype-only link. */
export function scopeOf(store: Store, doc: DocRow, who: Identity, role: Role | null = store.roleOn(doc, who)): LinkScope | null {
  if (role === null) return null;
  if (role !== 'viewer') return 'file';
  const row = settingsOf(store, doc.id);
  if (!row || row.link_scope !== 'prototype' || doc.link_access !== 'view') return 'file';
  if (who.kind === 'user' && (store.docMemberRole(doc.id, who.user.id) || store.workspaceRole(doc.workspace_id, who.user.id))) return 'file';
  return 'prototype';
}

/** Whether someone wrote in a comment thread: those who may open only a file's prototype get no other threads. */
export function takesPart(thread: Thread, who: Identity): boolean {
  const id = personId(who);
  return id !== null && thread.comments.some((comment) => comment.author.id === id && !!comment.author.guest === (who.kind === 'guest'));
}

/** A name without the address in it, for those who may not see addresses. */
const withoutAddress = (name: string): string => name.replace(/([^\s@]+)@[^\s@]+/g, '$1');

/** Whether a thread is on something the prototype can reach. */
export function isWithin(thread: Thread, scope: PrototypeScope): boolean {
  return scope.pages.has(thread.pageId) || (thread.nodeId !== null && scope.nodes.has(thread.nodeId));
}

/**
 * A thread as someone who may open only the prototype gets it: without the ID of a page or layer the prototype does not
 * reach (which could be used to ask for it), and without addresses that people have as their names.
 */
export function threadInPrototype(thread: Thread, scope: PrototypeScope): Thread {
  const person = (ref: UserRef): UserRef => ({ ...ref, name: withoutAddress(ref.name) });
  return {
    ...thread,
    pageId: scope.nodes.has(thread.pageId) ? thread.pageId : '',
    nodeId: thread.nodeId !== null && scope.nodes.has(thread.nodeId) ? thread.nodeId : null,
    comments: thread.comments.map((comment) => ({
      ...comment,
      author: person(comment.author),
      body: comment.body.replace(/@\[([^\]]*)\]\(/g, (_, name: string) => `@[${withoutAddress(name)}](`),
      ...(comment.reactions ? { reactions: comment.reactions.map((reaction) => ({ ...reaction, people: reaction.people.map(person) })) } : {}),
    })),
  };
}

function settingsDto(row: SettingsRow | undefined): SharingSettings {
  return {
    linkScope: row?.link_scope ?? 'file',
    hasPassword: !!row?.password_hash,
    expiresAt: row?.expires_at ?? null,
    embed: row?.embed ?? 'off',
    embedOrigins: row ? (JSON.parse(row.embed_origins) as string[]) : [],
    restrictViewers: !!row?.restrict_viewers,
  };
}

/**
 * The `frame-ancestors` of `/embed/<id>…`: the file's allowed sites when
 * embedding is on for it and its link is on, and `'none'` otherwise. The
 * page itself still opens the file only for whom its link lets in.
 */
export function frameAncestors(store: Store, path: string): string {
  const id = /^\/embed\/([0-9A-Za-z_-]{1,64})\/?$/.exec(path)?.[1];
  const doc = id ? store.docById(id) : undefined;
  if (!doc || doc.workspace_id === TRASH_WORKSPACE || doc.link_access === 'none') return "'none'";
  const row = settingsOf(store, doc.id);
  if (!row || row.embed === 'off' || expired(row)) return "'none'";
  if (row.embed === 'any') return '*';
  const origins = (JSON.parse(row.embed_origins) as string[]).filter((origin) => ORIGIN.test(origin));
  return origins.length > 0 ? `'self' ${origins.join(' ')}` : "'none'";
}

/** Reads an origin list: `https://site.example` or `http://host:port`, each once, at most MAX_EMBED_ORIGINS. */
export function cleanOrigins(value: unknown): string[] | string {
  if (!Array.isArray(value)) return 'embedOrigins must be a list of origins';
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return 'embedOrigins must be a list of origins';
    const origin = item.trim().replace(/\/+$/, '').toLowerCase();
    if (!origin) continue;
    if (!ORIGIN.test(origin)) return `${item.slice(0, 80)} is not an origin (like https://example.com)`;
    if (!out.includes(origin)) out.push(origin);
  }
  if (out.length > MAX_EMBED_ORIGINS) return `At most ${MAX_EMBED_ORIGINS} sites may embed a file`;
  return out;
}

export const extension: ApiExtension = (kit) => {
  const { store, hub, route, HttpError, Reply, docOf, requireUser, requirePerson } = kit;
  const unlockPerson = new RateLimiter(UNLOCK_FAILURES_PER_PERSON, LIMIT_WINDOW_MS);
  const unlockAddress = new RateLimiter(UNLOCK_FAILURES_PER_ADDRESS, LIMIT_WINDOW_MS);
  const requestLimit = new RateLimiter(ACCESS_REQUESTS_PER_WINDOW, LIMIT_WINDOW_MS);
  /** Links that will expire: those who hold access only through them are disconnected then. */
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  function scheduleExpiry(docId: string, at: string | null): void {
    const old = timers.get(docId);
    if (old) clearTimeout(old);
    timers.delete(docId);
    if (!at) return;
    const wait = Date.parse(at) - Date.now();
    if (!(wait > 0)) return;
    const timer = setTimeout(
      () => {
        timers.delete(docId);
        if (Date.parse(at) <= Date.now()) hub.recheck([docId]);
        else scheduleExpiry(docId, at);
      },
      Math.min(wait + 50, 2 ** 31 - 1),
    );
    timer.unref?.();
    timers.set(docId, timer);
  }
  for (const row of store.all<{ doc_id: string; expires_at: string }>(`SELECT doc_id, expires_at FROM share_settings WHERE expires_at IS NOT NULL`)) scheduleExpiry(row.doc_id, row.expires_at);

  kit.guardDocs((ctx: Ctx, doc: DocRow, role: Role) => {
    if (role !== 'viewer') return;
    const row = settingsOf(store, doc.id);
    if (!row) return;
    if (row.link_scope === 'prototype' && !PROTOTYPE_ROUTES.has(ctx.route) && scopeOf(store, doc, ctx.who, role) === 'prototype')
      throw new HttpError(403, 'This link opens the prototype only');
    if (row.restrict_viewers && RESTRICTED_ROUTES.has(ctx.route)) throw new HttpError(403, 'Viewers of this file may not copy or export it');
  });

  function requireAccount(ctx: Ctx) {
    if (ctx.who.kind !== 'user') throw new HttpError(ctx.who.kind === 'guest' ? 403 : 401, 'Sign in to change who has access');
    return ctx.who.user;
  }

  function info(doc: DocRow, ctx: Ctx, role: Role): SharingInfo {
    const row = settingsOf(store, doc.id);
    const manage = role !== 'viewer' && ctx.who.kind === 'user';
    return {
      scope: scopeOf(store, doc, ctx.who, role) ?? 'file',
      copyRestricted: role === 'viewer' && !!row?.restrict_viewers,
      canManage: manage,
      settings: manage ? settingsDto(row) : null,
    };
  }

  /** A file found by ID that is not in the trash, or 404. */
  function liveDoc(id: string): DocRow {
    const doc = store.docById(id);
    if (!doc || doc.workspace_id === TRASH_WORKSPACE) throw new HttpError(404, 'There is no such document');
    return doc;
  }

  function requestDto(row: RequestRow, withEmail: boolean): AccessRequestInfo {
    const user = store.userById(row.user_id);
    return {
      id: row.id,
      docId: row.doc_id,
      user: { ...(user ? userRef(user) : { id: row.user_id, name: 'Someone', color: '#888888' }), ...(withEmail && user ? { email: user.email } : {}) },
      role: row.role,
      message: row.message,
      status: row.status,
      createdAt: row.created_at,
    };
  }

  /** The people told about a request for access: the file's owner and its other owners. */
  function ownersOf(doc: DocRow): string[] {
    const ids = new Set<string>([doc.owner_id]);
    for (const row of store.all<{ user_id: string }>(`SELECT user_id FROM document_members WHERE doc_id = ? AND role = 'owner'`, doc.id)) ids.add(row.user_id);
    return [...ids].filter((id) => !!store.userById(id));
  }

  function decide(ctx: Ctx, id: string, grant: boolean, wanted: unknown) {
    const row = store.one<RequestRow>(`SELECT * FROM access_requests WHERE id = ?`, id);
    if (!row) throw new HttpError(404, 'There is no such request');
    const { doc, role: mine } = docOf(ctx, row.doc_id);
    const user = requireAccount(ctx);
    if (mine === 'viewer') throw new HttpError(403, 'Viewers cannot give access');
    if (row.status !== 'pending') throw new HttpError(409, 'This request has already been answered');
    let role: Role = row.role;
    if (wanted !== undefined) {
      if (wanted !== 'viewer' && wanted !== 'editor' && wanted !== 'owner') throw new HttpError(400, 'role must be owner, editor or viewer');
      role = wanted;
    }
    if (grant && role === 'owner' && mine !== 'owner') throw new HttpError(403, 'Only an owner can make owners');
    store.tx(() => {
      store.run(`UPDATE access_requests SET status = ?, role = ?, decided_at = ?, decided_by = ? WHERE id = ?`, grant ? 'granted' : 'denied', role, now(), user.id, row.id);
      if (grant) store.addDocMember(doc.id, row.user_id, role);
      store.notify(row.user_id, grant ? 'access-granted' : 'access-denied', { id: user.id, guest: false }, doc.name, grant ? { docId: doc.id, workspaceId: doc.workspace_id } : {});
    });
    if (grant) hub.recheck([doc.id]);
    return requestDto(store.one<RequestRow>(`SELECT * FROM access_requests WHERE id = ?`, row.id) as RequestRow, true);
  }

  return [
    route('GET', '/api/documents/:id/sharing', (ctx, params) => {
      const { doc, role } = docOf(ctx, params.id as string);
      return info(doc, ctx, role);
    }),

    route('PATCH', '/api/documents/:id/sharing', async (ctx, params) => {
      const { doc, role } = docOf(ctx, params.id as string);
      if (role === 'viewer') throw new HttpError(403, 'Viewers cannot change how the file is shared');
      requireAccount(ctx);
      const body = await ctx.json();
      const row = settingsOf(store, doc.id);
      const next = {
        link_scope: row?.link_scope ?? 'file',
        password_hash: row?.password_hash ?? null,
        password_version: row?.password_version ?? null,
        expires_at: row?.expires_at ?? null,
        embed: row?.embed ?? 'off',
        embed_origins: row?.embed_origins ?? '[]',
        restrict_viewers: row?.restrict_viewers ?? 0,
      };
      if (body.linkScope !== undefined) {
        if (body.linkScope !== 'file' && body.linkScope !== 'prototype') throw new HttpError(400, 'linkScope must be file or prototype');
        next.link_scope = body.linkScope;
      }
      if (body.password !== undefined) {
        if (body.password === null || body.password === '') {
          next.password_hash = null;
          next.password_version = null;
        } else {
          if (typeof body.password !== 'string' || body.password.length < 4) throw new HttpError(400, 'A link password needs at least 4 characters');
          if (body.password.length > 256) throw new HttpError(400, 'The password is too long');
          next.password_hash = await hashPassword(body.password);
          next.password_version = newId();
        }
      }
      if (body.expiresAt !== undefined) {
        if (body.expiresAt === null || body.expiresAt === '') next.expires_at = null;
        else {
          const at = typeof body.expiresAt === 'string' ? Date.parse(body.expiresAt) : NaN;
          if (!Number.isFinite(at)) throw new HttpError(400, 'expiresAt must be a date and time');
          if (at <= Date.now()) throw new HttpError(400, 'The link would expire in the past');
          if (at > Date.now() + 10 * 365 * 24 * 3600 * 1000) throw new HttpError(400, 'A link may last at most ten years');
          next.expires_at = new Date(at).toISOString();
        }
      }
      if (body.embed !== undefined) {
        if (body.embed !== 'off' && body.embed !== 'any' && body.embed !== 'listed') throw new HttpError(400, 'embed must be off, any or listed');
        next.embed = body.embed;
      }
      if (body.embedOrigins !== undefined) {
        const origins = cleanOrigins(body.embedOrigins);
        if (typeof origins === 'string') throw new HttpError(400, origins);
        next.embed_origins = JSON.stringify(origins);
      }
      if (body.restrictViewers !== undefined) {
        if (typeof body.restrictViewers !== 'boolean') throw new HttpError(400, 'restrictViewers must be true or false');
        next.restrict_viewers = body.restrictViewers ? 1 : 0;
      }
      store.run(
        `INSERT INTO share_settings (doc_id, link_scope, password_hash, password_version, expires_at, embed, embed_origins, restrict_viewers, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(doc_id) DO UPDATE SET link_scope = excluded.link_scope, password_hash = excluded.password_hash, password_version = excluded.password_version,
           expires_at = excluded.expires_at, embed = excluded.embed, embed_origins = excluded.embed_origins, restrict_viewers = excluded.restrict_viewers, updated_at = excluded.updated_at`,
        doc.id,
        next.link_scope,
        next.password_hash,
        next.password_version,
        next.expires_at,
        next.embed,
        next.embed_origins,
        next.restrict_viewers,
        now(),
      );
      // Those let in by the old password give the new one again.
      if (next.password_version !== (row?.password_version ?? null)) store.run(`DELETE FROM share_unlocks WHERE doc_id = ?`, doc.id);
      scheduleExpiry(doc.id, next.expires_at);
      hub.recheck([doc.id]);
      return info(store.docById(doc.id) as DocRow, ctx, role);
    }),

    route('GET', '/api/documents/:id/link', (ctx, params) => {
      const doc = store.docById(params.id as string);
      // No link to speak of (or no such file: the same answer, so a file's existence is not told): null, not an error, so a refused visitor's page shows no failed request.
      if (!doc || doc.workspace_id === TRASH_WORKSPACE || doc.link_access === 'none') return { available: false, passwordRequired: false, unlocked: false, expired: false, scope: 'file' } satisfies LinkStatus;
      const row = settingsOf(store, doc.id);
      return {
        available: true,
        passwordRequired: !!row?.password_hash,
        unlocked: row ? unlocked(store, row, ctx.who) : true,
        expired: expired(row),
        scope: row?.link_scope === 'prototype' && doc.link_access === 'view' ? 'prototype' : 'file',
      } satisfies LinkStatus;
    }),

    route('POST', '/api/documents/:id/unlock', async (ctx, params) => {
      const person = requirePerson(ctx);
      const doc = store.docById(params.id as string);
      if (!doc || doc.workspace_id === TRASH_WORKSPACE || doc.link_access === 'none') throw new HttpError(404, 'There is no such link');
      const row = settingsOf(store, doc.id);
      if (!row?.password_hash) throw new HttpError(400, 'This link needs no password');
      if (expired(row)) throw new HttpError(410, 'This link has expired');
      const key = `${doc.id}:${person.id}`;
      if (!unlockPerson.allowed(key) || !unlockAddress.allowed(ctx.ip)) throw new HttpError(429, 'Too many wrong passwords: try again later');
      const body = await ctx.json();
      const given = typeof body.password === 'string' ? body.password.slice(0, 256) : '';
      if (!given || !(await verifyPassword(given, row.password_hash))) {
        unlockPerson.hit(key);
        unlockAddress.hit(ctx.ip);
        throw new HttpError(403, 'That password is not right');
      }
      store.run(
        `INSERT INTO share_unlocks (doc_id, person_id, version, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(doc_id, person_id) DO UPDATE SET version = excluded.version, created_at = excluded.created_at`,
        doc.id,
        person.id,
        row.password_version as string,
        now(),
      );
      return { ok: true };
    }),

    route('POST', '/api/documents/:id/access-requests', async (ctx, params) => {
      const user = requireUser(ctx);
      if (ctx.stale) throw new HttpError(401, ctx.stale);
      const doc = liveDoc(params.id as string);
      const body = await ctx.json();
      const wanted = body.role === undefined ? 'viewer' : body.role;
      if (wanted !== 'viewer' && wanted !== 'editor') throw new HttpError(400, 'role must be viewer or editor');
      const message = typeof body.message === 'string' ? body.message.trim().slice(0, 500) : '';
      const held = store.roleOn(doc, ctx.who);
      const rank = (role: Role | null): number => (role === 'owner' ? 3 : role === 'editor' ? 2 : role === 'viewer' ? 1 : 0);
      if (rank(held) >= rank(wanted) && scopeOf(store, doc, ctx.who, held) === 'file') throw new HttpError(409, 'You already have this access');
      if (!requestLimit.allowed(user.id)) throw new HttpError(429, 'Too many requests for access: try again later');
      requestLimit.hit(user.id);
      const pending = store.one<RequestRow>(`SELECT * FROM access_requests WHERE doc_id = ? AND user_id = ? AND status = 'pending'`, doc.id, user.id);
      const id = pending?.id ?? newId();
      store.tx(() => {
        if (pending) store.run(`UPDATE access_requests SET role = ?, message = ?, created_at = ? WHERE id = ?`, wanted, message, now(), id);
        else store.run(`INSERT INTO access_requests (id, doc_id, user_id, role, message, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)`, id, doc.id, user.id, wanted, message, now());
        // The file's name is not said to the person asking; the owners are told who asks, for what.
        for (const owner of ownersOf(doc)) {
          if (owner !== user.id) store.notify(owner, 'access-request', { id: user.id, guest: false }, message || `${wanted === 'editor' ? 'Edit' : 'View'} access to “${doc.name}”`, { docId: doc.id, workspaceId: doc.workspace_id });
        }
      });
      const saved = requestDto(store.one<RequestRow>(`SELECT * FROM access_requests WHERE id = ?`, id) as RequestRow, false);
      return new Reply(201, { id: saved.id, role: saved.role, status: saved.status });
    }),

    route('GET', '/api/documents/:id/access-requests', (ctx, params) => {
      const { doc, role } = docOf(ctx, params.id as string);
      requireAccount(ctx);
      if (role === 'viewer') throw new HttpError(403, 'Viewers cannot see requests for access');
      return store.all<RequestRow>(`SELECT * FROM access_requests WHERE doc_id = ? AND status = 'pending' ORDER BY created_at, rowid`, doc.id).map((row) => requestDto(row, true));
    }),

    route('POST', '/api/access-requests/:id/grant', async (ctx, params) => {
      const body = await ctx.json();
      return decide(ctx, params.id as string, true, body.role);
    }),

    route('POST', '/api/access-requests/:id/deny', (ctx, params) => decide(ctx, params.id as string, false, undefined)),

    route('POST', '/api/documents/:id/transfer', async (ctx, params) => {
      const { doc, role } = docOf(ctx, params.id as string);
      const user = requireAccount(ctx);
      if (role !== 'owner') throw new HttpError(403, 'Only an owner can transfer the file');
      const body = await ctx.json();
      if (typeof body.userId !== 'string' || !body.userId) throw new HttpError(400, 'userId is required');
      const target = store.userById(body.userId);
      if (!target) throw new HttpError(404, 'There is no such person');
      if (target.id === doc.owner_id) throw new HttpError(409, 'They already own this file');
      if (!store.docMemberRole(doc.id, target.id) && !store.workspaceRole(doc.workspace_id, target.id)) throw new HttpError(400, 'Invite them to the file first');
      const former = doc.owner_id;
      store.tx(() => {
        store.run(`UPDATE documents SET owner_id = ? WHERE id = ?`, target.id, doc.id);
        if (store.docMemberRole(doc.id, target.id)) store.run(`UPDATE document_members SET role = 'owner' WHERE doc_id = ? AND user_id = ?`, doc.id, target.id);
        else store.addDocMember(doc.id, target.id, 'owner');
        if (store.docMemberRole(doc.id, former) === 'owner') store.run(`UPDATE document_members SET role = 'editor' WHERE doc_id = ? AND user_id = ?`, doc.id, former);
        store.notify(target.id, 'ownership', { id: user.id, guest: false }, doc.name, { docId: doc.id, workspaceId: doc.workspace_id });
      });
      hub.recheck([doc.id]);
      const after = store.docById(doc.id) as DocRow;
      return store.docDto(after, store.roleOn(after, ctx.who)) satisfies DocInfo;
    }),

    route('GET', '/api/embed/:id', (_ctx, params) => {
      const doc = store.docById(params.id as string);
      if (!doc || doc.workspace_id === TRASH_WORKSPACE) throw new HttpError(404, 'There is no such document');
      return { embed: frameAncestors(store, `/embed/${doc.id}`) !== "'none'" };
    }),
  ];
};
