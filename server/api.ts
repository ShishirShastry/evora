/**
 * The HTTP API under /api, as listed in `src/collab/protocol.ts`, with the
 * permissions it states. Everything is free and unlimited: no plans, no seat
 * limits, no feature gates; any number of workspaces, members and documents.
 *
 * Who may do what in a document is the strongest of their own role in it,
 * their role in its workspace, and what its link gives anyone (guests too).
 *
 * Deleting a document (`DELETE /api/documents/:id`, or `POST
 * /api/documents/:id/trash`, the same) moves it to the trash; it is deleted
 * for good only from there (`DELETE /api/trash/:docId`, server/community.ts)
 * or after 30 days. Opening a file in the trash answers 410 "This file is in
 * the trash" to whoever could open it before, and 403/401 to anyone else.
 * A change to a merged branch is refused with 409 and the reason. Lists of
 * documents leave branches out and give each main file its open branches
 * (`ListedDoc`: `mainId` and `branches`).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { prototypeScope, type PrototypeScope } from './prototype-scope.ts';
import { isWithin, scopeOf, takesPart, threadInPrototype } from './sharing.ts';
import { isReaction } from '../src/collab/emoji.ts';
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  GOOGLE_RETURN_ROUTE,
  COMMENT_AREA_MAX,
  NOTIFY_LEVELS,
  canEdit,
  mentionsIn,
  type AuthResult,
  type DocInfo,
  type GuestResult,
  type Register,
  type Role,
} from '../src/collab/protocol.ts';
import { HttpError, clientAddress, match, readBody, readJson, route, securityHeaders, sendError, sendJson, uploadType, type Route } from './http.ts';
import { RateLimiter, decoyHash, hashPassword, hashToken, newToken, verifyPassword } from './auth.ts';
import {
  DocumentLockedError,
  IN_TRASH_MESSAGE,
  invalidRegisters,
  isLinkAccess,
  isRole,
  newId,
  normalizeEmail,
  now,
  personId,
  type BranchFields,
  type DocRow,
  type Identity,
  type Store,
  type ThreadRow,
  type UserRow,
  type WorkspaceRow,
} from './store.ts';
import type { Hub } from './hub.ts';
import {
  CALLBACK_PATH,
  DESKTOP_PAGE_CSP,
  DesktopFlows,
  GoogleError,
  STATE_COOKIE,
  STATE_TTL_MS,
  TICKET_TTL_MS,
  allowedOrigin,
  asOrigin,
  consentUrl,
  cookieValue,
  desktopReturnPage,
  desktopReturnUrl,
  desktopStart,
  fetchProfile,
  pkce,
  ticketKey,
  ticketKeyRange,
  ticketRedeemable,
  type GoogleConfig,
  type GoogleProfile,
} from './google.ts';
import { INVITE_DAYS, accountRoutes, ownerCheck } from './accounts.ts';
import { EmailService, emailRoutes } from './email.ts';
import { pictureRoutes } from './pictures.ts';
import type { Mailer } from './mail.ts';

export interface Limits {
  /** Wrong passwords allowed per address and email in a window. */
  loginFailures: number;
  /** Accounts that may be made from one address in a window. */
  signups: number;
  /** Guests that may be made from one address in a window. */
  guests: number;
  /** Requests to the routes that count something (plugin installs, Community copies) from one address in a window. */
  counted: number;
  /** Wrong passwords allowed per address in a window, whatever the email (against trying one password on many accounts). */
  loginAddressFailures: number;
  /** Comments (new threads, replies and edits) one person may post in a window. */
  comments: number;
  /** Invitations (by email or as links, to workspaces and documents) one account may make in a window. */
  invites: number;
  /** Images one person may upload in a window. */
  uploads: number;
  /** Links that confirm an email address one account may ask for again in a window (server/email.ts). */
  emailResends: number;
  /** Wrong, used or expired email links one address may try in a window. */
  emailTokenFailures: number;
  windowMs: number;
}

export const DEFAULT_LIMITS: Limits = {
  loginFailures: 10,
  signups: 100,
  guests: 200,
  counted: 300,
  loginAddressFailures: 100,
  comments: 600,
  invites: 300,
  uploads: 5000,
  emailResends: 5,
  emailTokenFailures: 50,
  windowMs: 15 * 60 * 1000,
};

/** A document in a list: its info, and its branches (a branch is listed only with its main file). */
export type ListedDoc = DocInfo & BranchFields;

export interface ApiOptions {
  version: string;
  /** The largest JSON body for most requests. */
  maxJsonBytes: number;
  /** The largest body for a new document's content and for an image. */
  maxUploadBytes: number;
  limits: Limits;
  /** Signing in with Google; off when not given. */
  google?: GoogleConfig | null;
  /** The app's public origin (EVORA_PUBLIC_URL), where Google sends people back to; otherwise only this computer's addresses are accepted. */
  publicUrl?: string | null;
  /** More routes, from the parts of the server built on this one (version history, plugins, community). */
  extensions?: ApiExtension[];
  /** Where email goes out (server/mail.ts); email is off when not given (server/email.ts says what changes). */
  mailer?: Mailer | null;
}

/**
 * What a part of the server built on the API gets to make its routes with:
 * the store and hub, and the API's own helpers for who is asking and what
 * they may do, so that every route checks access the same way.
 */
export interface ApiKit {
  store: Store;
  hub: Hub;
  route: typeof route<Ctx>;
  HttpError: typeof HttpError;
  /** An answer with a status other than 200: `new kit.Reply(201, body)`. */
  Reply: typeof Reply;
  /** Return this from a handler that has written the response itself. */
  HANDLED: typeof HANDLED;
  requireUser(ctx: Ctx): UserRow;
  requirePerson(ctx: Ctx): { id: string; guest: boolean };
  workspaceOf(ctx: Ctx, id: string, least?: Role): { workspace: WorkspaceRow; role: Role; user: UserRow };
  docOf(ctx: Ctx, id: string): { doc: DocRow; role: Role };
  info(doc: DocRow, who: Identity): DocInfo;
  /** Refuses (409, with the reason) a change to a document that may not be changed now: a merged branch. */
  requireChangeable(doc: DocRow): void;
  /**
   * Who to count once, for a route that counts takers (plugin installs,
   * Community copies): the account, or the guest, or for someone with
   * neither a keyed hash of their address (never the address itself).
   * Also limits how often one address may call such a route (429).
   */
  countedAs(ctx: Ctx): string;
  text(body: Record<string, unknown>, key: string, max: number): string;
  optionalText(body: Record<string, unknown>, key: string, max: number): string | undefined;
  maxUploadBytes: number;
  /**
   * Adds a check run by `docOf` once someone's role in a document is known
   * (server/sharing.ts: prototype-only links, viewers who may not copy); it
   * throws an HttpError to refuse. `ctx.route` says which route is asking.
   */
  guardDocs(guard: DocGuard): void;
}

/** A check of a request on a document, after access (see `ApiKit.guardDocs`). */
export type DocGuard = (ctx: Ctx, doc: DocRow, role: Role) => void;

/** A part of the server that adds routes. */
export type ApiExtension = (kit: ApiKit) => Route<Ctx>[];

export interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  who: Identity;
  /**
   * Why the credentials sent no longer work (a session that ended), or null.
   * Such a request is answered as if nobody in particular asked, so that
   * signing in again works; anything that needs to know who is asking is 401.
   */
  stale: string | null;
  ip: string;
  /** The route answering, as "METHOD /api/path/:param" (as the route table has it). */
  route: string;
  /** The JSON body, up to the usual limit unless another is given. */
  json(limit?: number): Promise<Record<string, unknown>>;
}

/** An answer with a status other than 200. */
class Reply {
  readonly status: number;
  readonly body: unknown;
  constructor(status: number, body: unknown) {
    this.status = status;
    this.body = body;
  }
}

/** Returned by a handler that has written the response itself. */
const HANDLED = Symbol('handled');

const EMAIL = /^[^\s@]+@[^\s@]+$/;
const ASSET_HASH = /^[0-9a-f]{64}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const ROLE_RANK: Record<Role, number> = { owner: 3, editor: 2, viewer: 1 };

// ------------------------------------------------------------------ checking what was sent

function text(body: Record<string, unknown>, key: string, max: number): string {
  const value = body[key];
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, `${key} is required`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new HttpError(400, `${key} is longer than ${max} characters`);
  return trimmed;
}

function optionalText(body: Record<string, unknown>, key: string, max: number): string | undefined {
  return body[key] === undefined ? undefined : text(body, key, max);
}

function email(body: Record<string, unknown>): string {
  const value = normalizeEmail(text(body, 'email', 254));
  if (!EMAIL.test(value)) throw new HttpError(400, 'That is not an email address');
  return value;
}

function role(body: Record<string, unknown>): Role {
  if (!isRole(body.role)) throw new HttpError(400, 'role must be owner, editor or viewer');
  return body.role;
}

function password(body: Record<string, unknown>): string {
  const value = body.password;
  if (typeof value !== 'string' || value.length < 8) throw new HttpError(400, 'The password must have at least 8 characters');
  if (value.length > 1024) throw new HttpError(400, 'The password is too long');
  return value;
}

function finite(body: Record<string, unknown>, key: string): number {
  const value = body[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new HttpError(400, `${key} must be a number`);
  return value;
}

function commentBody(body: Record<string, unknown>): string {
  const value = body.body;
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, 'A comment needs some text');
  if (value.length > 20_000) throw new HttpError(400, 'A comment is limited to 20,000 characters');
  return value.trim();
}

/** Different emoji one comment may have. */
const REACTIONS_PER_COMMENT = 50;

/** The size of a comment's area: undefined when none was sent, null for none (a pin). */
function areaSize(body: Record<string, unknown>): { width: number; height: number } | null | undefined {
  if (body.width === undefined && body.height === undefined) return undefined;
  if (body.width === null && body.height === null) return null;
  const size = { width: finite(body, 'width'), height: finite(body, 'height') };
  for (const side of Object.values(size)) if (!(side > 0 && side <= COMMENT_AREA_MAX)) throw new HttpError(400, `The sides of an area must be more than 0 and at most ${COMMENT_AREA_MAX}`);
  return size;
}

// ------------------------------------------------------------------ the API

/** The API: a request handler, with its routes (which the security tests walk, every one of them). */
export type ApiHandler = ((req: IncomingMessage, res: ServerResponse) => Promise<void>) & { readonly routes: readonly Route<Ctx>[] };

export function createApi(store: Store, hub: Hub, options: ApiOptions): ApiHandler {
  const limits: Limits = { ...DEFAULT_LIMITS, ...options.limits };
  const loginFailures = new RateLimiter(limits.loginFailures, limits.windowMs);
  const loginAddressFailures = new RateLimiter(limits.loginAddressFailures, limits.windowMs);
  const signups = new RateLimiter(limits.signups, limits.windowMs);
  const guests = new RateLimiter(limits.guests, limits.windowMs);
  /** Google sign-ins started by the desktop app, which end at evora://auth (server/google.ts). */
  const desktopFlows = new DesktopFlows();
  /** Desktop sign-ins one address may start in a window (as many as accounts), so that no one can push the flows under way out of desktopFlows. */
  const desktopStarts = new RateLimiter(limits.signups, limits.windowMs);
  const counted = new RateLimiter(limits.counted, limits.windowMs);
  const commentLimit = new RateLimiter(limits.comments, limits.windowMs);
  const inviteLimit = new RateLimiter(limits.invites, limits.windowMs);
  const uploadLimit = new RateLimiter(limits.uploads, limits.windowMs);
  /** Email: confirming addresses, invitations and mentions (server/email.ts); off without a mailer. */
  const emails = new EmailService({ store, mailer: options.mailer ?? null, publicUrl: options.publicUrl ?? null, limits });

  /** Whether whoever asks is the account's owner (server/accounts.ts); set once the kit is made. */
  let checkOwner: ReturnType<typeof ownerCheck>;

  /** Counts one more of something limited for `key`, refusing it (429) beyond the limit. */
  function limited(limiter: RateLimiter, key: string, message: string): void {
    if (!limiter.allowed(key)) throw new HttpError(429, message);
    limiter.hit(key);
  }

  /** Ends the sessions of an account (all, or all but `keep`) and closes the live connections made with them. */
  function endSessions(userId: string, keep: string | null): void {
    for (const session of store.all<{ token_hash: string }>(`SELECT token_hash FROM sessions WHERE user_id = ?`, userId)) {
      if (session.token_hash === keep) continue;
      store.run(`DELETE FROM sessions WHERE token_hash = ?`, session.token_hash);
      hub.endSession(session.token_hash);
    }
  }

  // -------------------------------------------------------------- who is asking

  function identify(req: IncomingMessage): { who: Identity; stale: string | null } {
    const authorization = req.headers.authorization;
    if (authorization) {
      const found = /^Bearer\s+(\S+)$/i.exec(authorization);
      const hash = found ? hashToken(found[1] as string) : '';
      const user = hash ? store.sessionUser(hash) : undefined;
      if (!user) return { who: { kind: 'anonymous' }, stale: 'Your session has ended: sign in again' };
      return { who: { kind: 'user', user, sessionHash: hash }, stale: null };
    }
    const guestToken = req.headers['x-evora-guest'];
    if (typeof guestToken === 'string' && guestToken) {
      const guest = store.guestByToken(hashToken(guestToken));
      if (!guest) return { who: { kind: 'anonymous' }, stale: 'This guest pass is no longer valid' };
      return { who: { kind: 'guest', guest }, stale: null };
    }
    return { who: { kind: 'anonymous' }, stale: null };
  }

  function requireUser(ctx: Ctx): UserRow {
    if (ctx.who.kind !== 'user') throw new HttpError(401, ctx.stale ?? 'Sign in first');
    return ctx.who.user;
  }

  /** Someone who can be named as an author: a user or a guest. */
  function requirePerson(ctx: Ctx): { id: string; guest: boolean } {
    if (ctx.who.kind === 'user') return { id: ctx.who.user.id, guest: false };
    if (ctx.who.kind === 'guest') return { id: ctx.who.guest.id, guest: true };
    throw new HttpError(401, ctx.stale ?? 'Sign in, or join as a guest, first');
  }

  // -------------------------------------------------------------- workspaces and documents, with access

  /** A workspace the person is a member of, with their role there; someone outside it is told it does not exist. */
  function workspaceOf(ctx: Ctx, id: string, least: Role = 'viewer'): { workspace: WorkspaceRow; role: Role; user: UserRow } {
    const user = requireUser(ctx);
    const workspace = store.workspaceById(id);
    const held = workspace ? store.workspaceRole(id, user.id) : null;
    if (!workspace || !held) throw new HttpError(404, 'There is no such workspace');
    if (ROLE_RANK[held] < ROLE_RANK[least]) throw new HttpError(403, least === 'owner' ? 'Only an owner of the workspace can do this' : 'Viewers cannot do this');
    return { workspace, role: held, user };
  }

  function access(ctx: Ctx, doc: DocRow): Role {
    if (ctx.stale) throw new HttpError(401, ctx.stale);
    const held = store.roleOn(doc, ctx.who);
    if (held) return held;
    // Someone who could open it before it went to the trash is told so; anyone else learns nothing more.
    if (store.trashedFor(doc, ctx.who)) throw new HttpError(410, IN_TRASH_MESSAGE);
    if (ctx.who.kind === 'anonymous') throw new HttpError(401, 'Sign in, or join as a guest, to open this document');
    throw new HttpError(403, 'You do not have access to this document');
  }

  const docGuards: DocGuard[] = [];

  function docOf(ctx: Ctx, id: string): { doc: DocRow; role: Role } {
    const doc = store.docById(id);
    if (!doc) throw new HttpError(404, 'There is no such document');
    const held = access(ctx, doc);
    for (const guard of docGuards) guard(ctx, doc, held);
    return { doc, role: held };
  }

  function info(doc: DocRow, who: Identity): DocInfo {
    return store.docDto(doc, store.roleOn(doc, who));
  }

  /** Documents as a list shows them: without branches, which come with their main file. */
  function listed(docs: DocRow[], who: Identity): ListedDoc[] {
    return docs.filter((doc) => !store.hiddenInLists(doc.id)).map((doc) => ({ ...info(doc, who), ...store.branchFields(doc, who) }));
  }

  function requireChangeable(doc: DocRow): void {
    const reason = store.lockReason(doc.id);
    if (reason) throw new HttpError(409, reason);
  }

  function countedAs(ctx: Ctx): string {
    if (!counted.allowed(ctx.ip)) throw new HttpError(429, 'Too many requests from here: try again later');
    counted.hit(ctx.ip);
    return personId(ctx.who) ?? `address:${store.hashAddress(ctx.ip)}`;
  }

  /**
   * Deleting a file moves it to the trash (`store.trashDoc`): only an owner
   * may, and whoever has it open is disconnected. It is deleted for good
   * from the trash (DELETE /api/trash/:docId) or after 30 days.
   */
  function trash(ctx: Ctx, id: string): Record<string, never> {
    const { doc, role: held } = docOf(ctx, id);
    const user = requireUser(ctx);
    if (held !== 'owner') throw new HttpError(403, 'Only an owner can delete the document');
    store.trashDoc(doc, user.id);
    hub.recheck([doc.id]);
    return {};
  }

  function workspaceDocIds(workspaceId: string): string[] {
    return store.docsInWorkspace(workspaceId).map((doc) => doc.id);
  }

  /** Changes to who may manage people need an account: a guest cannot share a document or change its link. */
  function requireAccountToShare(ctx: Ctx): UserRow {
    if (ctx.who.kind !== 'user') throw new HttpError(403, 'Sign in to change who has access');
    return ctx.who.user;
  }

  /** Keeps an invitation for an address until an account takes it up; true when it is new or now gives a stronger role. */
  function addPending(table: 'workspace_invites' | 'document_invites', column: 'workspace_id' | 'doc_id', id: string, address: string, wanted: Role, by: string): boolean {
    const held = store.one<{ role: Role }>(`SELECT role FROM ${table} WHERE ${column} = ? AND email = ?`, id, address);
    if (!held) store.run(`INSERT INTO ${table} (${column}, email, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?)`, id, address, wanted, by, now());
    else if (ROLE_RANK[wanted] > ROLE_RANK[held.role]) store.run(`UPDATE ${table} SET role = ? WHERE ${column} = ? AND email = ?`, wanted, id, address);
    else return false;
    return true;
  }

  /**
   * Makes an account with its own workspace, and takes up the invitations
   * waiting for its email: at once with email off (as before) or when Google
   * verified the address; with email on otherwise only once the address is
   * confirmed (server/email.ts). Run inside a transaction.
   */
  function createUser(address: string, name: string, hashed: string, googleSub: string | null): UserRow {
    const user: UserRow = {
      id: newId(),
      email: address,
      name,
      color: store.nextColor(),
      password: hashed,
      created_at: now(),
      google_sub: googleSub,
      // Made through Google, which only gives an address it has verified.
      email_verified: googleSub ? 1 : 0,
      mention_emails: 1,
    };
    store.run(
      `INSERT INTO users (id, email, name, color, password, created_at, google_sub, email_verified) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      user.id,
      user.email,
      user.name,
      user.color,
      user.password,
      user.created_at,
      googleSub,
      user.email_verified as number,
    );
    store.createWorkspace(`${name}'s workspace`, user.id);
    if (emails.takesInvites(user)) store.takeUpInvites(user);
    return user;
  }

  function startSession(user: UserRow): AuthResult {
    const token = newToken();
    store.createSession(user.id, token, hashToken(token));
    return { token, user: store.userDto(user) };
  }

  // -------------------------------------------------------------- comments

  function threadOf(ctx: Ctx, id: string): { thread: ThreadRow; doc: DocRow; role: Role } {
    const thread = store.threadById(id);
    const doc = thread ? store.docById(thread.doc_id) : undefined;
    if (!thread || !doc) throw new HttpError(404, 'There is no such comment thread');
    const role = access(ctx, doc);
    // With a prototype-only link the threads of others are not there, whoever told them the ID.
    if (inPrototype(ctx, doc, role) && !takesPart(store.threadDto(thread), ctx.who)) throw new HttpError(404, 'There is no such comment thread');
    return { thread, doc, role };
  }

  const inPrototype = (ctx: Ctx, doc: DocRow, role: Role): boolean => role === 'viewer' && scopeOf(store, doc, ctx.who, role) === 'prototype';

  /** What the prototype reaches, from the frame the request names too (`?start=`); kept for the next request while the file stays as it is. */
  const scopes = new Map<string, { seq: number; scope: PrototypeScope }>();
  function reachOf(ctx: Ctx, doc: DocRow): PrototypeScope {
    const start = new URL(ctx.req.url ?? '/', 'http://x').searchParams.get('start') ?? undefined;
    const key = `${doc.id} ${start ?? ''}`;
    const held = scopes.get(key);
    scopes.delete(key);
    const entry = held?.seq === doc.seq ? held : { seq: doc.seq, scope: prototypeScope(store.registersSince(doc.id, 0), start) };
    scopes.set(key, entry);
    for (const old of scopes.keys()) {
      if (scopes.size <= 8) break;
      scopes.delete(old);
    }
    return entry.scope;
  }

  function isAuthor(ctx: Ctx, author: { id: string; guest: boolean } | null): boolean {
    return !!author && author.id === personId(ctx.who) && author.guest === (ctx.who.kind === 'guest');
  }

  function publishThread(ctx: Ctx, doc: DocRow, threadId: string): ReturnType<Store['threadDto']> {
    const thread = store.threadDto(store.threadById(threadId) as ThreadRow);
    hub.comment(doc.id, { kind: 'thread', thread });
    return inPrototype(ctx, doc, access(ctx, doc)) ? threadInPrototype(thread, reachOf(ctx, doc)) : thread;
  }

  // -------------------------------------------------------------- routes

  const routes: Route<Ctx>[] = [
    route('GET', '/api/health', () => ({ ok: true, version: options.version })),

    // ---- accounts

    route('POST', '/api/auth/signup', async (ctx) => {
      const body = await ctx.json();
      const address = email(body);
      // With email on, an address mail cannot go to could never be confirmed (server/email.ts).
      if (!emails.usable(address)) throw new HttpError(400, 'Email cannot be sent to that address');
      const name = text(body, 'name', 100);
      const secret = password(body);
      if (!signups.allowed(ctx.ip)) throw new HttpError(429, 'Too many accounts made from here: try again later');
      signups.hit(ctx.ip);
      if (store.userByEmail(address)) throw new HttpError(409, 'There is already an account with this email');
      const hashed = await hashPassword(secret);
      const result = store.tx(() => {
        if (store.userByEmail(address)) throw new HttpError(409, 'There is already an account with this email');
        return startSession(createUser(address, name, hashed, null));
      });
      // With email on, a link to confirm the address (sent in the background).
      const made = store.userById(result.user.id);
      if (made) emails.sendVerification(made);
      return new Reply(201, result);
    }),

    route('POST', '/api/auth/login', async (ctx) => {
      const body = await ctx.json();
      const address = email(body);
      const secret = typeof body.password === 'string' ? body.password : '';
      const key = `${ctx.ip}|${address}`;
      if (!loginFailures.allowed(key) || !loginAddressFailures.allowed(ctx.ip)) throw new HttpError(429, 'Too many wrong attempts: try again later');
      const user = store.userByEmail(address);
      // An unknown email, or an account made with Google that has no password, is checked against a decoy,
      // so it takes as long as a wrong password and gets the same answer.
      const ok = (await verifyPassword(secret, user?.password ? user.password : await decoyHash())) && !!user?.password;
      if (!ok || !user) {
        loginFailures.hit(key);
        loginAddressFailures.hit(ctx.ip);
        throw new HttpError(401, 'Wrong email or password');
      }
      loginFailures.reset(key);
      return startSession(user);
    }),

    route('POST', '/api/auth/logout', (ctx) => {
      if (ctx.who.kind === 'user') {
        store.run(`DELETE FROM sessions WHERE token_hash = ?`, ctx.who.sessionHash);
        hub.endSession(ctx.who.sessionHash);
      }
      return {};
    }),

    // Signing out everywhere: every session of the account ends, this one too, and the live connections made with them are closed.
    route('POST', '/api/auth/logout-all', (ctx) => {
      endSessions(requireUser(ctx).id, null);
      return {};
    }),

    // ---- signing in with Google (the flow is described in server/google.ts)

    route('GET', '/api/auth/providers', () => ({ google: !!options.google, resetByEmail: emails.on })),

    route('GET', '/api/auth/google/start', (ctx) => {
      const google = options.google;
      if (!google) throw new HttpError(404, 'Signing in with Google is not set up on this server');
      const query = new URL(ctx.req.url ?? '/', 'http://localhost').searchParams;
      const origin = allowedOrigin(query.get('origin'), options.publicUrl);
      if (!origin) throw new HttpError(400, 'origin must be the address of the app: its public URL, or localhost');
      const mode = query.get('mode') === 'signup' ? 'signup' : 'login';
      // From the desktop app: the sign-in ends at evora://auth with this nonce, not in the web app,
      // and its ticket is bound to this PKCE challenge (server/google.ts).
      const desktop = desktopStart(query);
      if (desktop === 'invalid')
        throw new HttpError(400, 'desktop=1 needs a nonce of 22 to 128 letters, digits, - or _, and an S256 code_challenge (43 letters, digits, - or _)');
      if (desktop) limited(desktopStarts, ctx.ip, 'Too many sign-ins started from here: try again later');
      const invite = query.get('invite');
      const state = newToken();
      const { verifier, challenge } = pkce();
      const nowMs = Date.now();
      store.tx(() => {
        // A state is kept until it expires, a used one too, so that a second use is still answered on the right site.
        store.run(`DELETE FROM google_states WHERE expires_at <= ?`, nowMs - STATE_TTL_MS);
        store.run(
          `INSERT INTO google_states (state_hash, verifier, origin, mode, invite, expires_at) VALUES (?, ?, ?, ?, ?, ?)`,
          hashToken(state),
          verifier,
          origin,
          mode,
          invite && invite.length <= 200 ? invite : null,
          nowMs + STATE_TTL_MS,
        );
      });
      if (desktop) desktopFlows.begin(hashToken(state), desktop, nowMs);
      const secure = origin.startsWith('https:') ? '; Secure' : '';
      ctx.res.writeHead(302, {
        Location: consentUrl(google, `${origin}${CALLBACK_PATH}`, state, challenge),
        'Cache-Control': 'no-store',
        // Ties the sign-in to this browser: a callback brought from elsewhere (with someone else's code) is refused.
        'Set-Cookie': `${STATE_COOKIE}=${state}; Path=/api/auth/google; Max-Age=${STATE_TTL_MS / 1000}; HttpOnly; SameSite=Lax${secure}`,
        'Content-Length': 0,
      });
      ctx.res.end();
      return HANDLED;
    }),

    route('GET', CALLBACK_PATH, async (ctx) => {
      const query = new URL(ctx.req.url ?? '/', 'http://localhost').searchParams;
      const state = query.get('state') ?? '';
      const stateHash = hashToken(state);
      const found = state
        ? store.one<{ verifier: string; origin: string; invite: string | null; expires_at: number; used: number }>(
            `SELECT verifier, origin, invite, expires_at, used FROM google_states WHERE state_hash = ?`,
            stateHash,
          )
        : undefined;
      const back = (origin: string, params: Record<string, string>): typeof HANDLED => {
        ctx.res.writeHead(302, {
          Location: `${origin}/${GOOGLE_RETURN_ROUTE}?${new URLSearchParams(params).toString()}`,
          'Cache-Control': 'no-store',
          'Set-Cookie': `${STATE_COOKIE}=; Path=/api/auth/google; Max-Age=0; HttpOnly; SameSite=Lax`,
          'Content-Length': 0,
        });
        ctx.res.end();
        return HANDLED;
      };
      if (!found) {
        // Without a state given out here there is no telling which site to go back to: the public one, if it is known.
        const fallback = asOrigin(options.publicUrl);
        if (fallback) return back(fallback, { error: 'This sign-in link is not valid: try again' });
        throw new HttpError(400, 'This sign-in link is not valid: go back to Evora and try again');
      }
      // A sign-in the desktop app started ends at evora://auth, through a page that says so (server/google.ts).
      const desktop = desktopFlows.take(stateHash);
      const end = (params: { ticket: string } | { error: string }): typeof HANDLED => {
        if (!desktop) return back(found.origin, params);
        const page = desktopReturnPage(desktopReturnUrl(desktop.nonce, params), 'error' in params ? params.error : null);
        ctx.res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': Buffer.byteLength(page),
          'Cache-Control': 'no-store',
          'Content-Security-Policy': DESKTOP_PAGE_CSP,
          'Set-Cookie': `${STATE_COOKIE}=; Path=/api/auth/google; Max-Age=0; HttpOnly; SameSite=Lax`,
        });
        ctx.res.end(page);
        return HANDLED;
      };
      const fail = (message: string): typeof HANDLED => end({ error: message });
      // Used once only, whatever happens next.
      if (found.used || store.run(`UPDATE google_states SET used = 1 WHERE state_hash = ? AND used = 0`, stateHash) === 0)
        return fail('This sign-in was already used: try again');
      if (found.expires_at <= Date.now()) return fail('The sign-in took too long: try again');
      if (cookieValue(ctx.req.headers.cookie, STATE_COOKIE) !== state) return fail('The sign-in was started in another browser: try again');
      const google = options.google;
      if (!google) return fail('Signing in with Google is not set up on this server');
      const refused = query.get('error');
      if (refused) return fail(refused === 'access_denied' ? 'Signing in with Google was cancelled' : 'Google did not complete the sign-in');
      const code = query.get('code');
      if (!code) return fail('Google did not complete the sign-in');

      let profile: GoogleProfile;
      try {
        profile = await fetchProfile(google, code, found.verifier, `${found.origin}${CALLBACK_PATH}`);
      } catch (error) {
        if (error instanceof GoogleError) return fail(error.message);
        throw error;
      }
      if (!profile.emailVerified) return fail('Google has not verified this email address');
      const address = normalizeEmail(profile.email);
      if (!EMAIL.test(address) || address.length > 254) return fail('Google gave an email address that cannot be used');

      let user: UserRow;
      let linkedSessions: string[] = [];
      try {
        user = store.tx(() => {
          const bySub = store.userByGoogle(profile.sub);
          if (bySub) return bySub;
          const byEmail = store.userByEmail(address);
          if (byEmail) {
            if (byEmail.google_sub) throw new HttpError(409, 'The account with this email is linked to another Google account');
            // Google has verified that the address is theirs: the account is linked to this Google account.
            // That also confirms the address (server/email.ts): invitations waiting for it are taken up.
            store.run(`UPDATE users SET google_sub = ?, email_verified = 1 WHERE id = ?`, profile.sub, byEmail.id);
            store.takeUpInvites(byEmail);
            // Accounts are made without checking the email, so whoever made this one may not be the address's owner:
            // every session started before Google proved who owns it ends now (their live connections are closed below).
            linkedSessions = store.all<{ token_hash: string }>(`SELECT token_hash FROM sessions WHERE user_id = ?`, byEmail.id).map((row) => row.token_hash);
            store.run(`DELETE FROM sessions WHERE user_id = ?`, byEmail.id);
            return { ...byEmail, google_sub: profile.sub };
          }
          if (!signups.allowed(ctx.ip)) throw new HttpError(429, 'Too many accounts made from here: try again later');
          signups.hit(ctx.ip);
          // No password: one can be set later (PATCH /api/me); until then signing in with a password fails as a wrong one does.
          return createUser(address, profile.name, '', profile.sub);
        });
      } catch (error) {
        if (error instanceof HttpError) return fail(error.message);
        throw error;
      }
      for (const hash of linkedSessions) hub.endSession(hash);

      // Started from an invite link: joined at once, as accepting it does.
      if (found.invite) {
        const link = store.inviteLink(hashToken(found.invite));
        if (link && store.workspaceById(link.workspace_id)) {
          store.addWorkspaceMember(link.workspace_id, user.id, link.role);
          hub.recheck(workspaceDocIds(link.workspace_id));
        }
      }

      const ticket = newToken();
      const nowMs = Date.now();
      store.tx(() => {
        store.run(`DELETE FROM google_tickets WHERE expires_at <= ?`, nowMs);
        // A desktop ticket is kept with its PKCE challenge: only the app holding the verifier can redeem it.
        store.run(
          `INSERT INTO google_tickets (ticket_hash, user_id, expires_at) VALUES (?, ?, ?)`,
          ticketKey(hashToken(ticket), desktop?.challenge ?? null),
          user.id,
          nowMs + TICKET_TTL_MS,
        );
      });
      return end({ ticket });
    }),

    route('POST', '/api/auth/google/redeem', async (ctx) => {
      const body = await ctx.json();
      const hash = hashToken(text(body, 'ticket', 200));
      // The desktop app's PKCE verifier; a web ticket is redeemed only without one (server/google.ts).
      const verifier = body.verifier;
      const outcome = store.tx(() => {
        const [from, to] = ticketKeyRange(hash);
        const held = store.one<{ ticket_hash: string; user_id: string; expires_at: number }>(
          `SELECT ticket_hash, user_id, expires_at FROM google_tickets WHERE ticket_hash >= ? AND ticket_hash < ?`,
          from,
          to,
        );
        // Once only, whether or not it is redeemed: a desktop ticket brought without its verifier is burned too
        // (the refusals are returned, not thrown, so that this deletion is kept).
        if (held) store.run(`DELETE FROM google_tickets WHERE ticket_hash = ?`, held.ticket_hash);
        if (held && !ticketRedeemable(held.ticket_hash, verifier)) return 'unbound' as const;
        const user = held && held.expires_at > Date.now() ? store.userById(held.user_id) : undefined;
        if (!user) return 'gone' as const;
        // The session starts here, so its token is only ever in this answer, never in a URL.
        return startSession(user);
      });
      if (outcome === 'unbound') throw new HttpError(401, 'This sign-in can only be finished by the app that started it: try again');
      if (outcome === 'gone') throw new HttpError(401, 'This sign-in has expired or was already used: try again');
      return outcome;
    }),

    route('POST', '/api/guests', async (ctx) => {
      const body = await ctx.json();
      const name = text(body, 'name', 100);
      if (!guests.allowed(ctx.ip)) throw new HttpError(429, 'Too many guests from here: try again later');
      guests.hit(ctx.ip);
      const token = newToken();
      const guest = { id: newId(), name, color: store.nextColor(), created_at: now() };
      store.run(`INSERT INTO guests (id, token_hash, name, color, created_at) VALUES (?, ?, ?, ?, ?)`, guest.id, hashToken(token), name, guest.color, guest.created_at);
      const result: GuestResult = { guestToken: token, guest: store.guestDto(guest) };
      return result;
    }),

    route('GET', '/api/me', (ctx) => {
      const user = requireUser(ctx);
      return { user: store.userDto(user), workspaces: store.workspacesOf(user.id) };
    }),

    route('PATCH', '/api/me', async (ctx) => {
      const user = requireUser(ctx);
      const body = await ctx.json();
      const name = optionalText(body, 'name', 100);
      const color = body.color === undefined ? undefined : typeof body.color === 'string' && COLOR.test(body.color) ? body.color.toLowerCase() : null;
      if (color === null) throw new HttpError(400, 'color must be written as #rrggbb');
      const secret = body.password === undefined ? undefined : password(body);
      // Whoever finds a session left open cannot take the account over with a password of their own.
      if (secret !== undefined) await checkOwner(ctx, user, body.currentPassword, 'password');
      const hashed = secret === undefined ? undefined : await hashPassword(secret);
      store.tx(() => {
        if (name !== undefined) store.run(`UPDATE users SET name = ? WHERE id = ?`, name, user.id);
        if (color !== undefined) store.run(`UPDATE users SET color = ? WHERE id = ?`, color, user.id);
        if (hashed !== undefined) {
          store.run(`UPDATE users SET password = ? WHERE id = ?`, hashed, user.id);
          store.run(`DELETE FROM password_resets WHERE user_id = ?`, user.id);
        }
      });
      // A new password ends every other session: whoever knew the old one is signed out.
      if (hashed !== undefined && ctx.who.kind === 'user') endSessions(user.id, ctx.who.sessionHash);
      const updated = store.userById(user.id) as UserRow;
      if (name !== undefined || color !== undefined) hub.renamePerson(updated);
      return store.userDto(updated);
    }),

    // ---- workspaces

    route('GET', '/api/workspaces', (ctx) => store.workspacesOf(requireUser(ctx).id)),

    route('POST', '/api/workspaces', async (ctx) => {
      const user = requireUser(ctx);
      const name = text(await ctx.json(), 'name', 100);
      return new Reply(201, store.workspaceDto(store.createWorkspace(name, user.id), 'owner'));
    }),

    route('PATCH', '/api/workspaces/:id', async (ctx, params) => {
      const { workspace } = workspaceOf(ctx, params.id as string, 'owner');
      const name = text(await ctx.json(), 'name', 100);
      store.run(`UPDATE workspaces SET name = ? WHERE id = ?`, name, workspace.id);
      return store.workspaceDto({ ...workspace, name }, 'owner');
    }),

    route('DELETE', '/api/workspaces/:id', (ctx, params) => {
      const { workspace } = workspaceOf(ctx, params.id as string, 'owner');
      hub.recheck(store.deleteWorkspace(workspace.id));
      return {};
    }),

    route('GET', '/api/workspaces/:id/members', (ctx, params) => store.workspaceMembers(workspaceOf(ctx, params.id as string).workspace.id)),

    route('POST', '/api/workspaces/:id/members', async (ctx, params) => {
      const { workspace, role: mine, user } = workspaceOf(ctx, params.id as string, 'editor');
      const body = await ctx.json();
      const address = email(body);
      if (!emails.usable(address)) throw new HttpError(400, 'Email cannot be sent to that address');
      const wanted = role(body);
      if (wanted === 'owner' && mine !== 'owner') throw new HttpError(403, 'Only an owner can make owners');
      limited(inviteLimit, user.id, 'Too many invitations: try again later');
      // With email on, an account whose address is not confirmed yet gets the invitation once it is (server/email.ts).
      const found = store.userByEmail(address);
      const invitee = found && emails.takesInvites(found) ? found : undefined;
      const told = store.tx(() => {
        if (invitee) {
          const added = store.addWorkspaceMember(workspace.id, invitee.id, wanted) && invitee.id !== user.id;
          if (added) store.notify(invitee.id, 'invite', { id: user.id, guest: false }, workspace.name, { workspaceId: workspace.id });
          return added;
        }
        return addPending('workspace_invites', 'workspace_id', workspace.id, address, wanted, user.id);
      });
      if (invitee) hub.recheck(workspaceDocIds(workspace.id));
      if (told && address !== user.email) emails.invited(address, user, { kind: 'workspace', id: workspace.id, name: workspace.name }, wanted, !!invitee, !!found);
      return store.workspaceMembers(workspace.id);
    }),

    route('PATCH', '/api/workspaces/:id/members/:userId', async (ctx, params) => {
      const { workspace } = workspaceOf(ctx, params.id as string, 'owner');
      const wanted = role(await ctx.json());
      const target = params.userId as string;
      if (target.includes('@')) {
        // A pending invitation, by email.
        const changed = store.run(`UPDATE workspace_invites SET role = ? WHERE workspace_id = ? AND email = ?`, wanted, workspace.id, normalizeEmail(target));
        if (changed === 0) throw new HttpError(404, 'There is no such invitation');
        return store.workspaceMembers(workspace.id);
      }
      const held = store.workspaceRole(workspace.id, target);
      if (!held) throw new HttpError(404, 'That person is not a member of this workspace');
      if (held === 'owner' && wanted !== 'owner' && store.ownerCount(workspace.id) === 1) throw new HttpError(409, 'A workspace needs at least one owner');
      store.run(`UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?`, wanted, workspace.id, target);
      hub.recheck(workspaceDocIds(workspace.id));
      return store.workspaceMembers(workspace.id);
    }),

    route('DELETE', '/api/workspaces/:id/members/:userId', (ctx, params) => {
      const target = params.userId as string;
      if (target.includes('@')) {
        const { workspace } = workspaceOf(ctx, params.id as string, 'editor');
        if (store.run(`DELETE FROM workspace_invites WHERE workspace_id = ? AND email = ?`, workspace.id, normalizeEmail(target)) === 0)
          throw new HttpError(404, 'There is no such invitation');
        return {};
      }
      const { workspace, role: mine, user } = workspaceOf(ctx, params.id as string);
      if (target !== user.id && mine !== 'owner') throw new HttpError(403, 'Only an owner can remove members');
      const held = store.workspaceRole(workspace.id, target);
      if (!held) throw new HttpError(404, 'That person is not a member of this workspace');
      if (held === 'owner' && store.ownerCount(workspace.id) === 1) throw new HttpError(409, 'A workspace needs at least one owner');
      store.run(`DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?`, workspace.id, target);
      hub.recheck(workspaceDocIds(workspace.id));
      return {};
    }),

    route('POST', '/api/workspaces/:id/invites', async (ctx, params) => {
      const { workspace, role: mine, user } = workspaceOf(ctx, params.id as string, 'editor');
      const body = await ctx.json();
      const wanted = role(body);
      if (wanted === 'owner' && mine !== 'owner') throw new HttpError(403, 'Only an owner can make owners');
      const days = body.expiresInDays ?? null;
      if (days !== null && !INVITE_DAYS.includes(days as number)) throw new HttpError(400, `expiresInDays must be ${INVITE_DAYS.join(', ')} or null`);
      if (body.replace !== undefined && typeof body.replace !== 'boolean') throw new HttpError(400, 'replace must be true or false');
      limited(inviteLimit, user.id, 'Too many invitations: try again later');
      const token = newToken();
      const expires = days === null ? null : Date.now() + (days as number) * 24 * 60 * 60 * 1000;
      store.tx(() => {
        // Links that have expired are not kept; with `replace`, every other link of the workspace stops working.
        store.run(`DELETE FROM invite_links WHERE workspace_id = ? AND (expires_at <= ? OR ?)`, workspace.id, Date.now(), body.replace ? 1 : 0);
        store.run(`INSERT INTO invite_links (token_hash, workspace_id, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`, hashToken(token), workspace.id, wanted, user.id, now(), expires);
      });
      return { token, expiresAt: expires === null ? null : new Date(expires).toISOString() };
    }),

    route('GET', '/api/invites/:token', (_ctx, params) => {
      const link = store.inviteLink(hashToken(params.token as string));
      const workspace = link ? store.workspaceById(link.workspace_id) : undefined;
      if (!link || !workspace) throw new HttpError(404, 'This invite link is not valid');
      return { workspace: { id: workspace.id, name: workspace.name }, role: link.role, from: store.ref(link.created_by) };
    }),

    route('POST', '/api/invites/:token/accept', (ctx, params) => {
      const user = requireUser(ctx);
      const link = store.inviteLink(hashToken(params.token as string));
      const workspace = link ? store.workspaceById(link.workspace_id) : undefined;
      if (!link || !workspace) throw new HttpError(404, 'This invite link is not valid');
      store.addWorkspaceMember(workspace.id, user.id, link.role);
      hub.recheck(workspaceDocIds(workspace.id));
      return store.workspaceDto(workspace, store.workspaceRole(workspace.id, user.id) as Role);
    }),

    // ---- documents

    route('GET', '/api/workspaces/:id/documents', (ctx, params) => {
      const { workspace } = workspaceOf(ctx, params.id as string);
      return listed(store.docsInWorkspace(workspace.id), ctx.who);
    }),

    route('GET', '/api/shared', (ctx) => {
      const user = requireUser(ctx);
      return listed(
        store.all<DocRow>(
          `SELECT d.* FROM documents d JOIN document_members m ON m.doc_id = d.id WHERE m.user_id = ? AND d.owner_id != ? ORDER BY d.updated_at DESC, d.rowid DESC`,
          user.id,
          user.id,
        ),
        ctx.who,
      );
    }),

    route('POST', '/api/documents', async (ctx) => {
      const body = await ctx.json(options.maxUploadBytes);
      if (typeof body.workspaceId !== 'string') throw new HttpError(400, 'workspaceId is required');
      const { workspace, user } = workspaceOf(ctx, body.workspaceId, 'editor');
      const name = text(body, 'name', 200);
      const registers = body.registers === undefined ? [] : body.registers;
      const invalid = invalidRegisters(registers, Date.now());
      if (invalid) throw new HttpError(400, invalid);
      const doc = store.createDoc(workspace.id, name, user.id, registers as Register[]);
      return new Reply(201, info(doc, ctx.who));
    }),

    route('GET', '/api/documents/:id', (ctx, params) => {
      const { doc, role: held } = docOf(ctx, params.id as string);
      return store.docDto(doc, held);
    }),

    route('PATCH', '/api/documents/:id', async (ctx, params) => {
      const { doc, role: held } = docOf(ctx, params.id as string);
      if (!canEdit(held)) throw new HttpError(403, 'Viewers cannot change the document');
      const body = await ctx.json();
      const name = optionalText(body, 'name', 200);
      const linkAccess = body.linkAccess;
      if (linkAccess !== undefined) {
        if (!isLinkAccess(linkAccess)) throw new HttpError(400, 'linkAccess must be none, view or edit');
        requireAccountToShare(ctx);
      }
      if (name !== undefined && name !== doc.name) {
        requireChangeable(doc);
        // The name is a register of the document too, so open copies are renamed with everything else.
        const current = store.register(doc.id, 'd:name');
        const result = store.applyRegisters(doc.id, [{ k: 'd:name', v: name, c: store.serverClock(current?.c) }]);
        hub.serverOps(doc.id, result.seq, result.kept);
      }
      if (linkAccess !== undefined && linkAccess !== doc.link_access) {
        store.run(`UPDATE documents SET link_access = ? WHERE id = ?`, linkAccess, doc.id);
        hub.recheck([doc.id]);
      }
      return info(store.docById(doc.id) as DocRow, ctx.who);
    }),

    // Both move the file to the trash (see `trash`); no API call deletes a file at once.
    route('DELETE', '/api/documents/:id', (ctx, params) => trash(ctx, params.id as string)),
    route('POST', '/api/documents/:id/trash', (ctx, params) => trash(ctx, params.id as string)),

    route('GET', '/api/documents/:id/members', (ctx, params) => {
      const { doc } = docOf(ctx, params.id as string);
      requireAccountToShare(ctx);
      return store.docMembers(doc.id);
    }),

    route('POST', '/api/documents/:id/members', async (ctx, params) => {
      const { doc, role: mine } = docOf(ctx, params.id as string);
      const user = requireAccountToShare(ctx);
      if (!canEdit(mine)) throw new HttpError(403, 'Viewers cannot share the document');
      const body = await ctx.json();
      const address = email(body);
      if (!emails.usable(address)) throw new HttpError(400, 'Email cannot be sent to that address');
      const wanted = role(body);
      if (wanted === 'owner' && mine !== 'owner') throw new HttpError(403, 'Only an owner can make owners');
      limited(inviteLimit, user.id, 'Too many invitations: try again later');
      // With email on, an account whose address is not confirmed yet gets the invitation once it is (server/email.ts).
      const found = store.userByEmail(address);
      const invitee = found && emails.takesInvites(found) ? found : undefined;
      const told = store.tx(() => {
        if (invitee) {
          const added = store.addDocMember(doc.id, invitee.id, wanted) && invitee.id !== user.id;
          if (added) store.notify(invitee.id, 'shared', { id: user.id, guest: false }, doc.name, { docId: doc.id, workspaceId: doc.workspace_id });
          return added;
        }
        return addPending('document_invites', 'doc_id', doc.id, address, wanted, user.id);
      });
      if (invitee) hub.recheck([doc.id]);
      if (told && address !== user.email) emails.invited(address, user, { kind: 'file', id: doc.id, name: doc.name }, wanted, !!invitee, !!found);
      return store.docMembers(doc.id);
    }),

    route('PATCH', '/api/documents/:id/members/:userId', async (ctx, params) => {
      const { doc, role: mine } = docOf(ctx, params.id as string);
      requireAccountToShare(ctx);
      if (mine !== 'owner') throw new HttpError(403, 'Only an owner can change roles');
      const wanted = role(await ctx.json());
      const target = params.userId as string;
      if (target.includes('@')) {
        const changed = store.run(`UPDATE document_invites SET role = ? WHERE doc_id = ? AND email = ?`, wanted, doc.id, normalizeEmail(target));
        if (changed === 0) throw new HttpError(404, 'There is no such invitation');
        return store.docMembers(doc.id);
      }
      if (!store.docMemberRole(doc.id, target)) throw new HttpError(404, 'That person is not a member of this document');
      store.run(`UPDATE document_members SET role = ? WHERE doc_id = ? AND user_id = ?`, wanted, doc.id, target);
      hub.recheck([doc.id]);
      return store.docMembers(doc.id);
    }),

    route('DELETE', '/api/documents/:id/members/:userId', (ctx, params) => {
      const { doc, role: mine } = docOf(ctx, params.id as string);
      const user = requireAccountToShare(ctx);
      const target = params.userId as string;
      if (target.includes('@')) {
        if (!canEdit(mine)) throw new HttpError(403, 'Viewers cannot change invitations');
        if (store.run(`DELETE FROM document_invites WHERE doc_id = ? AND email = ?`, doc.id, normalizeEmail(target)) === 0)
          throw new HttpError(404, 'There is no such invitation');
        return {};
      }
      if (target !== user.id && mine !== 'owner') throw new HttpError(403, 'Only an owner can remove people');
      if (store.run(`DELETE FROM document_members WHERE doc_id = ? AND user_id = ?`, doc.id, target) === 0)
        throw new HttpError(404, 'That person is not a member of this document');
      hub.recheck([doc.id]);
      return {};
    }),

    route('GET', '/api/documents/:id/registers', (ctx, params) => {
      const { doc, role } = docOf(ctx, params.id as string);
      const registers = store.registersSince(doc.id, 0);
      if (scopeOf(store, doc, ctx.who, role) !== 'prototype') return { seq: doc.seq, registers };
      // Only what the prototype can reach, from the frame the link names too; as of 0, since it is not the whole document (see hub.ts).
      const start = new URL(ctx.req.url ?? '/', 'http://x').searchParams.get('start') ?? undefined;
      const scope = prototypeScope(registers, start);
      return { seq: 0, registers: registers.filter((register) => scope.has(register.k)) };
    }),

    // ---- images

    route('PUT', '/api/documents/:id/assets/:hash', async (ctx, params) => {
      const { doc, role: held } = docOf(ctx, params.id as string);
      if (!canEdit(held)) throw new HttpError(403, 'Viewers cannot add images');
      requireChangeable(doc);
      const hash = params.hash as string;
      if (!ASSET_HASH.test(hash)) throw new HttpError(400, 'An image is named by the SHA-256 of its bytes, in lowercase hex');
      limited(uploadLimit, personId(ctx.who) ?? ctx.ip, 'Too many images uploaded: try again later');
      const bytes = await readBody(ctx.req, options.maxUploadBytes);
      if (createHash('sha256').update(bytes).digest('hex') !== hash) throw new HttpError(400, 'The bytes do not match their hash');
      // Only image types are kept as they were declared: anything else is served as bytes, never as a page or a script.
      const type = uploadType(ctx.req.headers['content-type']);
      const path = store.assetPath(doc.id, hash);
      mkdirSync(dirname(path), { recursive: true });
      // Written beside it first and then renamed, so a reader never sees half a file.
      const partial = `${path}.${newId()}.part`;
      writeFileSync(partial, bytes);
      renameSync(partial, path);
      store.run(
        `INSERT INTO assets (doc_id, hash, content_type, size, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(doc_id, hash) DO UPDATE SET content_type = excluded.content_type, size = excluded.size`,
        doc.id,
        hash,
        type,
        bytes.length,
        now(),
      );
      return {};
    }),

    route('GET', '/api/documents/:id/assets/:hash', (ctx, params) => {
      const { doc } = docOf(ctx, params.id as string);
      const hash = params.hash as string;
      const asset = ASSET_HASH.test(hash)
        ? store.one<{ content_type: string; size: number }>(`SELECT content_type, size FROM assets WHERE doc_id = ? AND hash = ?`, doc.id, hash)
        : undefined;
      if (!asset) throw new HttpError(404, 'There is no such image in this document');
      ctx.res.writeHead(200, {
        // Rows kept before uploads were checked may hold any type: they are served by the same rule.
        'Content-Type': uploadType(asset.content_type),
        'Content-Length': Number(asset.size),
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        // Whatever was uploaded, it never runs as a page on this site.
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      createReadStream(store.assetPath(doc.id, hash))
        .on('error', () => ctx.res.destroy())
        .pipe(ctx.res);
      return HANDLED;
    }),

    // ---- comments

    route('GET', '/api/documents/:id/threads', (ctx, params) => {
      const { doc, role } = docOf(ctx, params.id as string);
      const threads = store.threadsOf(doc.id);
      if (!inPrototype(ctx, doc, role)) return threads;
      const reach = reachOf(ctx, doc);
      return threads.filter((thread) => takesPart(thread, ctx.who) && isWithin(thread, reach)).map((thread) => threadInPrototype(thread, reach));
    }),

    route('POST', '/api/documents/:id/threads', async (ctx, params) => {
      const { doc } = docOf(ctx, params.id as string);
      const author = requirePerson(ctx);
      limited(commentLimit, author.id, 'Too many comments: try again later');
      const body = await ctx.json();
      const pageId = text(body, 'pageId', 200);
      const x = finite(body, 'x');
      const y = finite(body, 'y');
      const nodeId = body.nodeId === undefined || body.nodeId === null ? null : text(body, 'nodeId', 200);
      const area = areaSize(body) ?? null;
      const words = commentBody(body);
      const threadId = newId();
      store.tx(() => {
        store.run(`INSERT INTO threads (id, doc_id, page_id, x, y, node_id, width, height, resolved, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`, threadId, doc.id, pageId, x, y, nodeId, area?.width ?? null, area?.height ?? null, now());
        const comment = store.addComment(threadId, author, words);
        store.notifyForComment(doc, threadId, comment, [], false);
      });
      return new Reply(201, publishThread(ctx, doc, threadId));
    }),

    route('POST', '/api/threads/:id/comments', async (ctx, params) => {
      const { thread, doc } = threadOf(ctx, params.id as string);
      const author = requirePerson(ctx);
      limited(commentLimit, author.id, 'Too many comments: try again later');
      const words = commentBody(await ctx.json());
      store.tx(() => {
        const comment = store.addComment(thread.id, author, words);
        store.notifyForComment(doc, thread.id, comment, [], true);
      });
      return publishThread(ctx, doc, thread.id);
    }),

    route('PATCH', '/api/threads/:id', async (ctx, params) => {
      const { thread, doc, role: held } = threadOf(ctx, params.id as string);
      requirePerson(ctx);
      const body = await ctx.json();
      if (body.resolved !== undefined && typeof body.resolved !== 'boolean') throw new HttpError(400, 'resolved must be true or false');
      const area = areaSize(body);
      const moving = body.x !== undefined || body.y !== undefined || area !== undefined;
      if (moving && !canEdit(held) && !isAuthor(ctx, store.threadAuthor(thread.id))) throw new HttpError(403, 'Only the comment’s author or an editor can move it');
      const x = body.x === undefined ? thread.x : finite(body, 'x');
      const y = body.y === undefined ? thread.y : finite(body, 'y');
      const resolved = body.resolved === undefined ? thread.resolved : body.resolved ? 1 : 0;
      // Dragging a pin may attach it to another layer, or to none (the page).
      const nodeId = body.nodeId === undefined ? thread.node_id : body.nodeId === null ? null : text(body, 'nodeId', 200);
      if (body.nodeId !== undefined && !moving) throw new HttpError(400, 'nodeId is changed only with x and y');
      const { width, height } = area === undefined ? thread : (area ?? { width: null, height: null });
      store.run(`UPDATE threads SET x = ?, y = ?, resolved = ?, node_id = ?, width = ?, height = ? WHERE id = ?`, x, y, resolved, nodeId, width, height, thread.id);
      return publishThread(ctx, doc, thread.id);
    }),

    route('DELETE', '/api/threads/:id', (ctx, params) => {
      const { thread, doc, role: held } = threadOf(ctx, params.id as string);
      requirePerson(ctx);
      if (!canEdit(held) && !isAuthor(ctx, store.threadAuthor(thread.id))) throw new HttpError(403, 'Only the comment’s author or an editor can delete it');
      store.run(`DELETE FROM threads WHERE id = ?`, thread.id);
      hub.comment(doc.id, { kind: 'deleted', threadId: thread.id });
      return {};
    }),

    // Emoji reactions: one route that adds a reaction, or takes it away when it is already there.
    route('POST', '/api/comments/:id/reactions', async (ctx, params) => {
      const comment = store.commentById(params.id as string);
      if (!comment) throw new HttpError(404, 'There is no such comment');
      const { thread, doc } = threadOf(ctx, comment.thread_id);
      const person = requirePerson(ctx);
      limited(commentLimit, person.id, 'Too many reactions: try again later');
      const body = await ctx.json();
      const emoji = typeof body.emoji === 'string' ? body.emoji : '';
      if (!isReaction(emoji)) throw new HttpError(400, 'That is not one of the reactions');
      if (store.reactionsFull(comment.id, emoji, REACTIONS_PER_COMMENT)) throw new HttpError(409, `A comment can have at most ${REACTIONS_PER_COMMENT} different reactions`);
      store.toggleReaction(comment.id, person, emoji);
      return publishThread(ctx, doc, thread.id);
    }),

    // Read and unread, per person: when each thread was last read.
    route('GET', '/api/documents/:id/reads', (ctx, params) => {
      const { doc } = docOf(ctx, params.id as string);
      return store.threadReads(doc.id, requirePerson(ctx).id);
    }),
    route('POST', '/api/threads/:id/read', (ctx, params) => {
      const { thread } = threadOf(ctx, params.id as string);
      store.setThreadRead(thread.id, requirePerson(ctx).id, true);
      return {};
    }),
    route('DELETE', '/api/threads/:id/read', (ctx, params) => {
      const { thread } = threadOf(ctx, params.id as string);
      store.setThreadRead(thread.id, requirePerson(ctx).id, false);
      return {};
    }),

    route('PATCH', '/api/comments/:id', async (ctx, params) => {
      const comment = store.commentById(params.id as string);
      if (!comment) throw new HttpError(404, 'There is no such comment');
      const { thread, doc } = threadOf(ctx, comment.thread_id);
      requirePerson(ctx);
      if (!isAuthor(ctx, { id: comment.author_id, guest: comment.author_guest === 1 })) throw new HttpError(403, 'Only its author can change a comment');
      limited(commentLimit, comment.author_id, 'Too many comments: try again later');
      const words = commentBody(await ctx.json());
      const before = JSON.parse(comment.mentions) as string[];
      store.tx(() => {
        store.run(`UPDATE comments SET body = ?, mentions = ?, edited_at = ? WHERE id = ?`, words, JSON.stringify(mentionsIn(words)), now(), comment.id);
        // Only people mentioned for the first time are told.
        store.notifyForComment(doc, thread.id, store.commentById(comment.id) as NonNullable<ReturnType<Store['commentById']>>, before, false, true);
      });
      return publishThread(ctx, doc, thread.id);
    }),

    route('DELETE', '/api/comments/:id', (ctx, params) => {
      const comment = store.commentById(params.id as string);
      if (!comment) throw new HttpError(404, 'There is no such comment');
      const { thread, doc } = threadOf(ctx, comment.thread_id);
      requirePerson(ctx);
      if (!isAuthor(ctx, { id: comment.author_id, guest: comment.author_guest === 1 })) throw new HttpError(403, 'Only its author can delete a comment');
      store.run(`DELETE FROM comments WHERE id = ?`, comment.id);
      const left = store.one<{ n: number }>(`SELECT COUNT(*) AS n FROM comments WHERE thread_id = ?`, thread.id);
      if (!left || Number(left.n) === 0) {
        store.run(`DELETE FROM threads WHERE id = ?`, thread.id);
        hub.comment(doc.id, { kind: 'deleted', threadId: thread.id });
        return {};
      }
      return publishThread(ctx, doc, thread.id);
    }),

    // ---- notifications

    // What someone is told of a file's comments, in the app and by email: their own setting, for a file they can open whole.
    route('GET', '/api/documents/:id/notify', (ctx, params) => {
      const { doc } = docOf(ctx, params.id as string);
      return store.notifySetting(doc.id, requirePerson(ctx).id);
    }),

    route('PUT', '/api/documents/:id/notify', async (ctx, params) => {
      const { doc } = docOf(ctx, params.id as string);
      const person = requirePerson(ctx);
      const { level } = await ctx.json();
      const chosen = NOTIFY_LEVELS.find((known) => known === level);
      if (!chosen) throw new HttpError(400, 'level must be all, mentions or none');
      store.setNotifyLevel(doc.id, person, chosen);
      return store.notifySetting(doc.id, person.id);
    }),

    route('GET', '/api/notifications', (ctx) => store.notificationsOf(requirePerson(ctx).id)),

    route('POST', '/api/notifications/read', async (ctx) => {
      const person = requirePerson(ctx);
      const body = await ctx.json();
      if (!Array.isArray(body.ids) || !body.ids.every((id) => typeof id === 'string')) throw new HttpError(400, 'ids must be a list of notification IDs');
      store.tx(() => {
        for (const id of body.ids as string[]) store.run(`UPDATE notifications SET read = 1 WHERE id = ? AND recipient_id = ?`, id, person.id);
      });
      return {};
    }),
  ];

  // The routes of the parts built on the API.
  const kit: ApiKit = {
    store,
    hub,
    route: route<Ctx>,
    HttpError,
    Reply,
    HANDLED,
    requireUser,
    requirePerson,
    workspaceOf,
    docOf,
    info,
    requireChangeable,
    countedAs,
    text,
    optionalText,
    maxUploadBytes: options.maxUploadBytes,
    guardDocs: (guard) => void docGuards.push(guard),
  };
  checkOwner = ownerCheck(kit, emails);
  for (const extension of options.extensions ?? []) routes.push(...extension(kit));
  // Email: confirming addresses and the mention setting (server/email.ts); the routes exist with email off too.
  routes.push(...emailRoutes(kit, emails));
  routes.push(...pictureRoutes(kit));
  // Forgotten passwords, deleting an account, and ending invite links (server/accounts.ts).
  routes.push(
    ...accountRoutes(kit, { emails, publicUrl: options.publicUrl ?? null, windowMs: limits.windowMs, tokenFailures: limits.emailTokenFailures, endSessions, checkedPassword: password }, checkOwner),
  );

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    securityHeaders(req, res);
    const url = new URL(req.url ?? '/', 'http://localhost');
    try {
      const found = match(routes, req.method ?? 'GET', url.pathname);
      if (found === null) throw new HttpError(404, 'Not found');
      if (found === 'method') throw new HttpError(405, 'Method not allowed');
      const { who, stale } = identify(req);
      const ctx: Ctx = {
        req,
        res,
        who,
        stale,
        ip: clientAddress(req),
        route: `${found.route.method} /${found.route.parts.join('/')}`,
        json: (limit = options.maxJsonBytes) => readJson(req, limit),
      };
      const result = await found.route.handler(ctx, found.params);
      if (result === HANDLED) return;
      if (result instanceof Reply) sendJson(res, result.status, result.body);
      else sendJson(res, 200, result);
    } catch (error) {
      if (error instanceof HttpError) {
        // A body too large is not read to its end: the connection is closed after the answer.
        if (error.status === 413) res.setHeader('Connection', 'close');
        sendError(res, error.status, error.message);
      } else if (error instanceof DocumentLockedError) {
        // A change that reached a document that may not be changed (a merged branch).
        sendError(res, 409, error.message);
      } else {
        console.error(error);
        sendError(res, 500, 'Something went wrong on the server');
      }
    }
  };
  return Object.assign(handler, { routes: routes as readonly Route<Ctx>[] });
}
