/**
 * A person's own account: a new password, a password forgotten, deleting the
 * account; and the links that invite people to a workspace.
 *
 * A forgotten password is set anew with a one-time link. A server that sends
 * email (server/email.ts) sends it to the account's address; on any other the
 * server's owner makes one on the command line (server/reset-link.ts) and
 * gives it to the person. As with the links that confirm an address, only the
 * token's hash is kept, it works once, it expires (an hour by email, a day
 * from the command line), a newer link replaces it, wrong tokens are limited
 * per client address, and links sent to one address are limited per day.
 * Asking for a link is answered the same whether or not there is an account
 * with the address, and before anything is looked up. A password set with a
 * link ends every session of the account.
 *
 * Deleting an account takes the password (or, for an account without one, a
 * sign-in in the last few minutes). What becomes of its things:
 * - workspaces nobody else is in are deleted with every file in them, those
 *   in their trash too, and so are the websites published from those files;
 * - a workspace with other people in it must have another owner first: the
 *   deletion is refused (409) until someone is made one or it is deleted;
 * - files made in workspaces that stay belong to an owner of the workspace;
 * - comments and versions stay, by "Someone";
 * - the profile picture, Community resources, plugins, access tokens, webhooks, notifications,
 *   reactions and invite links of the account go.
 *
 * Routes:
 * - GET    /api/me/deletion                     -> {workspaces: {id, name, files}[], blocked: {id, name}[], password: boolean}
 * - DELETE /api/me {password?}                  -> {}; 403 for a wrong password, 409 while a workspace needs another owner
 * - POST   /api/auth/forgot-password {email}    -> {sent: true}, always; 409 with email off, 429 too often from one address
 * - POST   /api/auth/reset-password {token, password} -> {email}; 400 for a token that is wrong, used or expired
 * - GET    /api/workspaces/:id/invites          -> {role, createdAt, expiresAt}[], the links that work now, newest first (editors)
 * - DELETE /api/workspaces/:id/invites          -> {}: every invite link of the workspace stops working (editors)
 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { ApiKit, Ctx } from './api.ts';
import { RateLimiter, hashPassword, hashToken, newToken, verifyPassword } from './auth.ts';
import { composeMessage, type EmailService } from './email.ts';
import type { Route } from './http.ts';
import { removePicture } from './pictures.ts';
import { isMailAddress } from './mail.ts';
import { normalizeEmail, type Store, type UserRow } from './store.ts';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** How long a link sent by email works, and one made on the command line (it has to be passed on by hand). */
export const RESET_TTL_MS = HOUR_MS;
export const OWNER_RESET_TTL_MS = DAY_MS;
/** Links one address may be sent in a day, whoever asks. */
export const RESET_EMAILS_PER_ADDRESS = 5;
/** Links one client address may ask for in a window. */
export const RESET_REQUESTS = 20;

/** How long an invite link may be made to work, in days. */
export const INVITE_DAYS = [1, 7, 30];

/**
 * Makes a link's token for an account, replacing any earlier one, and returns
 * it; only its hash is kept. `mailed`: it goes to the account's address, so
 * using it proves the address as well.
 */
export function newResetToken(store: Pick<Store, 'run' | 'tx'>, user: Pick<UserRow, 'id' | 'email'>, ttlMs: number, mailed: boolean, nowMs = Date.now()): string {
  const token = newToken();
  store.tx(() => {
    store.run(`DELETE FROM password_resets WHERE user_id = ? OR expires_at <= ?`, user.id, nowMs);
    store.run(`INSERT INTO password_resets (token_hash, user_id, email, mailed, expires_at) VALUES (?, ?, ?, ?, ?)`, hashToken(token), user.id, user.email, mailed ? 1 : 0, nowMs + ttlMs);
  });
  return token;
}

export interface AccountRoutesOptions {
  emails: EmailService;
  /** The app's public origin, for the link in the message. */
  publicUrl: string | null;
  windowMs: number;
  tokenFailures: number;
  /** Ends the account's sessions but `keep`, with the live connections made with them. */
  endSessions(userId: string, keep: string | null): void;
  checkedPassword(body: Record<string, unknown>): string;
}

/**
 * Proof that whoever asks is the account's owner and not someone at a session
 * left open: the current password, or for an account without one a recent sign-in.
 */
export function ownerCheck(kit: ApiKit, emails: EmailService): (ctx: Ctx, user: UserRow, given: unknown, what: 'delete' | 'password') => Promise<void> {
  const wrong = new RateLimiter(10, 15 * 60 * 1000);
  return async (ctx, user, given, what) => {
    // Whole sentences, so that each can be translated.
    if (!user.password) {
      if (ctx.who.kind !== 'user' || !emails.signedInRecently(ctx.who.sessionHash)) throw new kit.HttpError(403, what === 'delete' ? 'Sign in with Google again to delete your account' : 'Sign in with Google again to change your password');
      return;
    }
    if (!wrong.allowed(user.id)) throw new kit.HttpError(429, 'Too many wrong attempts: try again later');
    if (typeof given !== 'string' || !(await verifyPassword(given, user.password))) {
      wrong.hit(user.id);
      throw new kit.HttpError(403, what === 'delete' ? 'Enter your current password to delete your account' : 'Enter your current password to change your password');
    }
  };
}

export function accountRoutes(kit: ApiKit, options: AccountRoutesOptions, check: ReturnType<typeof ownerCheck>): Route<Ctx>[] {
  const { route, store, hub, HttpError } = kit;
  const { emails } = options;
  const requests = new RateLimiter(RESET_REQUESTS, options.windowMs);
  const recipients = new RateLimiter(RESET_EMAILS_PER_ADDRESS, DAY_MS);
  const failures = new RateLimiter(options.tokenFailures, options.windowMs);
  const origin = (options.publicUrl ?? '').replace(/\/+$/, '');

  function sendReset(address: string): void {
    const user = store.userByEmail(address);
    if (!user || !emails.mailer || !recipients.allowed(address)) return;
    recipients.hit(address);
    const token = newResetToken(store, user, RESET_TTL_MS, true);
    emails.mailer.send(
      composeMessage(
        user.email,
        'Set a new password for Evora',
        ['Hello,', 'Someone asked for a new password for the Evora account with this address. Follow the link to choose one. It works once, for one hour.'],
        { label: 'Choose a new password', url: `${origin}/#/reset-password/${token}` },
        'If this was not you, you can ignore this email: your password stays as it is.',
      ),
    );
  }

  /** The workspaces the account is an owner of with no other owner: those it is alone in, and those with others in them. */
  function soleOwned(user: UserRow): { alone: { id: string; name: string }[]; shared: { id: string; name: string }[] } {
    const alone: { id: string; name: string }[] = [];
    const shared: { id: string; name: string }[] = [];
    for (const workspace of store.workspacesOf(user.id)) {
      const people = store.workspaceMembers(workspace.id).members.length;
      if (people === 1) alone.push({ id: workspace.id, name: workspace.name });
      else if (workspace.role === 'owner' && store.ownerCount(workspace.id) === 1) shared.push({ id: workspace.id, name: workspace.name });
    }
    return { alone, shared };
  }

  return [
    route('POST', '/api/auth/forgot-password', async (ctx) => {
      const address = normalizeEmail(kit.text(await ctx.json(), 'email', 254));
      if (!emails.on) throw new HttpError(409, 'This server does not send email: ask whoever runs it for a link to set a new password');
      if (!requests.allowed(ctx.ip)) throw new HttpError(429, 'Too many requests from here: try again later');
      requests.hit(ctx.ip);
      // Looked up only after the answer, so that neither it nor how long it takes says whether there is such an account.
      if (isMailAddress(address)) {
        setImmediate(() => {
          try {
            sendReset(address);
          } catch (error) {
            console.error('Sending a link to set a new password failed:', error);
          }
        });
      }
      return { sent: true };
    }),

    route('POST', '/api/auth/reset-password', async (ctx) => {
      const body = await ctx.json();
      const token = typeof body.token === 'string' ? body.token : '';
      if (!failures.allowed(ctx.ip)) throw new HttpError(429, 'Too many attempts: try again later');
      const fail = (message: string): never => {
        failures.hit(ctx.ip);
        throw new HttpError(400, message);
      };
      // A password that will not do is said before the link is used up.
      const secret = options.checkedPassword(body);
      const hash = hashToken(token);
      if (!store.one(`SELECT 1 FROM password_resets WHERE token_hash = ?`, hash)) return fail('This link is not valid, or was already used');
      const hashed = await hashPassword(secret);
      const outcome = store.tx((): UserRow | string => {
        const held = store.one<{ user_id: string; email: string; mailed: number; expires_at: number }>(`SELECT user_id, email, mailed, expires_at FROM password_resets WHERE token_hash = ?`, hash);
        if (!held) return 'This link is not valid, or was already used';
        store.run(`DELETE FROM password_resets WHERE token_hash = ?`, hash);
        if (held.expires_at <= Date.now()) return 'This link has expired: ask for a new one';
        const user = store.userById(held.user_id);
        // An address changed since is not proved by a link sent to the old one.
        if (!user || user.email !== held.email) return 'This link is no longer valid: ask for a new one';
        store.run(`UPDATE users SET password = ? WHERE id = ?`, hashed, user.id);
        if (held.mailed && !emails.isVerified(user)) {
          store.run(`UPDATE users SET email_verified = 1 WHERE id = ?`, user.id);
          store.takeUpInvites(user);
        }
        return user;
      });
      if (typeof outcome === 'string') return fail(outcome);
      options.endSessions(outcome.id, null);
      return { email: outcome.email };
    }),

    route('GET', '/api/me/deletion', (ctx) => {
      const user = kit.requireUser(ctx);
      const { alone, shared } = soleOwned(user);
      return { workspaces: alone.map((workspace) => ({ ...workspace, files: store.docsInWorkspace(workspace.id).length })), blocked: shared, password: !!user.password };
    }),

    route('DELETE', '/api/me', async (ctx) => {
      const user = kit.requireUser(ctx);
      const body = await ctx.json();
      await check(ctx, user, body.password, 'delete');
      const files: string[] = [];
      const touched: string[] = [];
      const picture = store.userById(user.id)?.picture;
      store.tx(() => {
        const { alone, shared } = soleOwned(user);
        if (shared.length > 0) throw new HttpError(409, `Make someone else an owner of ${shared.map((workspace) => `“${workspace.name}”`).join(', ')} first, or delete it: other people are in it`);
        files.push(...store.all<{ id: string }>(`SELECT id FROM community_resources WHERE author_id = ?`, user.id).map((row) => row.id));
        for (const workspace of alone) {
          for (const row of store.all<{ doc_id: string }>(`SELECT doc_id FROM file_trash WHERE workspace_id = ?`, workspace.id)) store.deleteDoc(row.doc_id);
          touched.push(...store.deleteWorkspace(workspace.id));
        }
        for (const workspace of store.workspacesOf(user.id)) touched.push(...store.docsInWorkspace(workspace.id).map((doc) => doc.id));
        touched.push(...store.all<{ doc_id: string }>(`SELECT doc_id FROM document_members WHERE user_id = ?`, user.id).map((row) => row.doc_id));
        // Files made in workspaces that stay go to an owner there.
        store.run(
          `UPDATE documents SET owner_id = (SELECT m.user_id FROM workspace_members m WHERE m.workspace_id = documents.workspace_id AND m.role = 'owner' AND m.user_id != ? ORDER BY m.created_at, m.rowid LIMIT 1)
           WHERE owner_id = ? AND EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id = documents.workspace_id AND m.role = 'owner' AND m.user_id != ?)`,
          user.id,
          user.id,
          user.id,
        );
        store.run(`DELETE FROM invite_links WHERE created_by = ?`, user.id);
        store.run(`DELETE FROM notifications WHERE recipient_id = ?`, user.id);
        store.run(`DELETE FROM comment_reactions WHERE person_id = ? AND person_guest = 0`, user.id);
        store.run(`DELETE FROM thread_reads WHERE person_id = ?`, user.id);
        store.run(`DELETE FROM notify_levels WHERE person_id = ?`, user.id);
      });
      options.endSessions(user.id, null);
      // Everything else of the account goes with it (the tables refer to it).
      store.run(`DELETE FROM users WHERE id = ?`, user.id);
      removePicture(store, picture);
      for (const id of files) rmSync(join(store.dataDir, 'community', id), { recursive: true, force: true });
      hub.recheck([...new Set(touched)]);
      return {};
    }),

    route('GET', '/api/workspaces/:id/invites', (ctx, params) => {
      const { workspace } = kit.workspaceOf(ctx, params.id as string, 'editor');
      return store
        .all<{ role: string; created_at: string; expires_at: number | null }>(
          `SELECT role, created_at, expires_at FROM invite_links WHERE workspace_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC, rowid DESC`,
          workspace.id,
          Date.now(),
        )
        .map((row) => ({ role: row.role, createdAt: row.created_at, expiresAt: row.expires_at === null ? null : new Date(row.expires_at).toISOString() }));
    }),

    route('DELETE', '/api/workspaces/:id/invites', (ctx, params) => {
      const { workspace } = kit.workspaceOf(ctx, params.id as string, 'editor');
      store.run(`DELETE FROM invite_links WHERE workspace_id = ?`, workspace.id);
      return {};
    }),
  ];
}
