/**
 * The developer API: a REST API for scripts and integrations, like Figma's,
 * built on the API through its extension hook (`ApiExtension` in api.ts).
 *
 * ## Personal access tokens
 *
 * Made, listed and revoked in the app's account settings (with a session; a
 * token cannot manage tokens):
 *
 * - GET    /api/me/tokens              -> AccessTokenInfo[]
 * - POST   /api/me/tokens              {name, scopes: ["read"] | ["read", "write"], expiresInDays?: 1..365 | null}
 *                                       -> 201 AccessTokenInfo & {token}   (the token is shown this once)
 * - DELETE /api/me/tokens/:id          -> {}
 *
 * A token is "evp_" and 43 characters (32 random bytes); only its SHA-256 is
 * kept, with its last four characters to tell tokens apart. It is sent as
 * `X-Evora-Token: evp_…` (or `Authorization: Bearer evp_…`) and is accepted
 * only by the routes under /api/v1, with the access of the account that made
 * it and no more; "read" reads, "write" also posts comments and manages
 * webhooks. A session of the app is accepted there too, with both scopes.
 * Tokens end when revoked, when they expire, or with the account.
 *
 * ## Routes (every one needs a token or a session; never a guest or nobody)
 *
 * - GET  /api/v1/me                                -> {id, name, email}
 * - GET  /api/v1/files                             -> {files: [{key, name, workspace: {id, name}, role, lastModified, version}]}: what the account can open (at most 1000)
 * - GET  /api/v1/files/:key?depth=N                -> {name, role, lastModified, version, document, components, styles}
 * - GET  /api/v1/files/:key/nodes?ids=a,b&depth=N  -> {name, lastModified, version, nodes: {id: {document} | null}}
 * - GET  /api/v1/images/:key?ids=a,b&format=png|svg|pdf&scale=S
 *                                                  -> {images: {id: url | null}, err: null}: a URL to fetch each with the same token
 * - GET  /api/v1/images/:key/:nodeId?format=&scale= -> the picture itself (PNG, SVG or PDF)
 * - GET  /api/v1/files/:key/comments               -> {comments: DevComment[]}
 * - POST /api/v1/files/:key/comments  (write)      {message, client_meta?: {x, y, node_id?, page_id?}, comment_id?} -> 201 DevComment
 * - GET  /api/v1/files/:key/versions?page_size=&before= -> {versions: DevVersion[], pagination: {before?}}
 *
 * `:key` is a shared file's ID (as in #/doc/<id>). Who may read a file is who
 * may open it in the app (viewers included); posting a comment is what a
 * viewer may do too. Webhooks are in server/webhooks.ts.
 *
 * ## Limits
 *
 * Requests per token (or per account for a session) in a minute: `apiLimits.requestsPerMinute`
 * (default 600), images `apiLimits.rendersPerMinute` (60), comments
 * `apiLimits.commentsPerMinute` (30); every answer says where the count is
 * (X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset), and one over
 * is 429 with Retry-After. At most 100 node IDs a request, a depth of at most
 * 1000, a scale from 0.01 to 4, pictures of at most 16,384 pixels a side and
 * 64 million in all, a file's JSON of at most 64 MB (413: ask for nodes
 * instead), 50 tokens an account.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import type { Role } from '../src/collab/protocol.ts';
import type { ApiExtension, ApiKit, Ctx } from './api.ts';
import { API_CSP, HttpError } from './http.ts';
import { buildDocument, renderNode, RenderError, type AppDocument, type AppNode, type RenderFormat } from './render.ts';
import { newId, now, type DocRow, type Store, type UserRow } from './store.ts';

// ------------------------------------------------------------------ settings

/** The developer API's limits. Changed by the tests. */
export const apiLimits = {
  requestsPerMinute: 600,
  rendersPerMinute: 60,
  commentsPerMinute: 30,
  tokensPerAccount: 50,
  maxIds: 100,
  maxDepth: 1000,
  minScale: 0.01,
  maxScale: 4,
  maxJsonBytes: 64 * 1024 * 1024,
  windowMs: 60_000,
};

export type TokenScope = 'read' | 'write';
export const TOKEN_PREFIX = 'evp_';

export interface AccessTokenInfo {
  id: string;
  name: string;
  scopes: TokenScope[];
  /** The last four characters of the token. */
  hint: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
}

interface TokenRow {
  id: string;
  user_id: string;
  name: string;
  scopes: string;
  token_hash: string;
  hint: string;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS access_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  scopes TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  hint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS access_tokens_user ON access_tokens(user_id);
`;

/** Makes this part's table (safe on every start, and on a database made before it). */
export function setup(store: Store): void {
  store.db.exec(SCHEMA);
}

function tokenDto(row: TokenRow): AccessTokenInfo {
  return { id: row.id, name: row.name, scopes: row.scopes.split(' ').filter(Boolean) as TokenScope[], hint: row.hint, createdAt: row.created_at, expiresAt: row.expires_at, lastUsedAt: row.last_used_at };
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

// ------------------------------------------------------------------ who is asking

/** Someone using the developer API: the account, what it may do, and what its requests are counted by. */
export interface Developer {
  user: UserRow;
  scopes: TokenScope[];
  /** The token's ID, or null for a session of the app. */
  tokenId: string | null;
  /** The same request, as the account (for the API's own access checks). */
  ctx: Ctx;
}

/** A fixed-window counter that can say how much is left. */
class WindowCounter {
  private counts = new Map<string, { count: number; until: number }>();
  private readonly limit: () => number;
  constructor(limit: () => number) {
    this.limit = limit;
  }
  take(key: string, res: ServerResponse, nowMs = Date.now()): void {
    let entry = this.counts.get(key);
    if (!entry || entry.until <= nowMs) {
      entry = { count: 0, until: nowMs + apiLimits.windowMs };
      this.counts.set(key, entry);
      if (this.counts.size > 10_000) for (const [k, e] of this.counts) if (e.until <= nowMs) this.counts.delete(k);
    }
    const limit = this.limit();
    const reset = Math.max(1, Math.ceil((entry.until - nowMs) / 1000));
    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Reset', String(reset));
    if (entry.count >= limit) {
      res.setHeader('X-RateLimit-Remaining', '0');
      res.setHeader('Retry-After', String(reset));
      throw new HttpError(429, `Too many requests: at most ${limit} a minute; try again in ${reset} s`);
    }
    entry.count++;
    res.setHeader('X-RateLimit-Remaining', String(limit - entry.count));
  }
}

/** The token sent with a request, if any: X-Evora-Token, or a bearer token that is one. */
function sentToken(ctx: Ctx): string | null {
  const header = ctx.req.headers['x-evora-token'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  const bearer = /^Bearer\s+(\S+)$/i.exec(ctx.req.headers.authorization ?? '')?.[1];
  return bearer && bearer.startsWith(TOKEN_PREFIX) ? bearer : null;
}

/** Resolves who is asking on a developer route, refusing anyone without a valid token or session (401) or the scope (403). */
export function developerOf(store: Store, ctx: Ctx, scope: TokenScope): Developer {
  const token = sentToken(ctx);
  if (token) {
    const row = token.startsWith(TOKEN_PREFIX) && token.length < 200 ? store.one<TokenRow>(`SELECT * FROM access_tokens WHERE token_hash = ?`, sha256(token)) : undefined;
    if (!row) throw new HttpError(401, 'This access token is not valid: it was revoked, or never existed');
    if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) throw new HttpError(401, 'This access token has expired');
    const user = store.userById(row.user_id);
    if (!user) throw new HttpError(401, 'This access token is not valid');
    const scopes = row.scopes.split(' ').filter(Boolean) as TokenScope[];
    if (!scopes.includes(scope)) throw new HttpError(403, `This access token may not ${scope === 'write' ? 'change anything: it has only the read scope' : 'read'}`);
    // When it was last used, to the minute (not a write on every request).
    const stamp = now();
    if (!row.last_used_at || Date.parse(stamp) - Date.parse(row.last_used_at) > 60_000) store.run(`UPDATE access_tokens SET last_used_at = ? WHERE id = ?`, stamp, row.id);
    return { user, scopes, tokenId: row.id, ctx: { ...ctx, who: { kind: 'user', user, sessionHash: '' }, stale: null } };
  }
  if (ctx.who.kind === 'user') return { user: ctx.who.user, scopes: ['read', 'write'], tokenId: null, ctx };
  if (ctx.stale) throw new HttpError(401, ctx.stale);
  throw new HttpError(401, 'Send a personal access token (X-Evora-Token), made in Account settings ▸ Access tokens');
}

/** Requests counted by token (or by account for a session), across the developer API's routes. */
const requestCounter = new WindowCounter(() => apiLimits.requestsPerMinute);

/** Who is asking on a developer route (as `developerOf`), counted against their limit of requests (429 beyond it). */
export function developerRequest(store: Store, ctx: Ctx, scope: TokenScope): Developer {
  const who = developerOf(store, ctx, scope);
  requestCounter.take(who.tokenId ?? `session:${who.user.id}`, ctx.res);
  return who;
}

// ------------------------------------------------------------------ the document as JSON

/** The nodes of a document by parent, in the order the app shows them (by their order keys). */
function childrenIndex(doc: AppDocument): Map<string, AppNode[]> {
  const index = new Map<string, AppNode[]>();
  for (const node of Object.values(doc.nodes)) {
    const parent = node.parentId ?? '';
    const list = index.get(parent);
    if (list) list.push(node);
    else index.set(parent, [node]);
  }
  for (const list of index.values()) list.sort((a, b) => (String(a.order ?? '') < String(b.order ?? '') ? -1 : String(a.order ?? '') > String(b.order ?? '') ? 1 : a.id < b.id ? -1 : 1));
  return index;
}

/** A node and what is in it, `depth` levels down (Infinity for all), as plain JSON. */
function subtree(node: AppNode, index: Map<string, AppNode[]>, depth: number): Record<string, unknown> {
  const { parentId: _parent, order: _order, ...fields } = node;
  void _parent;
  void _order;
  const out: Record<string, unknown> = { ...fields };
  const children = index.get(node.id) ?? [];
  if (depth > 0) out.children = children.map((child) => subtree(child, index, depth - 1));
  else if (children.length > 0) out.childCount = children.length;
  return out;
}

function depthParam(url: URL): number {
  const text = url.searchParams.get('depth');
  if (text === null || text === '') return Infinity;
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0 || value > apiLimits.maxDepth) throw new HttpError(400, `depth must be a whole number from 0 to ${apiLimits.maxDepth}`);
  return value;
}

function idsParam(url: URL): string[] {
  const ids = [...new Set((url.searchParams.get('ids') ?? '').split(',').map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) throw new HttpError(400, 'ids is required: the IDs of nodes, separated by commas');
  if (ids.length > apiLimits.maxIds) throw new HttpError(400, `At most ${apiLimits.maxIds} ids in one request`);
  if (ids.some((id) => id.length > 200)) throw new HttpError(400, 'A node ID is longer than 200 characters');
  return ids;
}

function formatParam(url: URL): RenderFormat {
  const format = (url.searchParams.get('format') ?? 'png').toLowerCase();
  if (format !== 'png' && format !== 'svg' && format !== 'pdf') throw new HttpError(400, 'format must be png, svg or pdf');
  return format;
}

function scaleParam(url: URL): number {
  const text = url.searchParams.get('scale');
  const scale = text === null || text === '' ? 1 : Number(text);
  if (!Number.isFinite(scale) || scale < apiLimits.minScale || scale > apiLimits.maxScale) throw new HttpError(400, `scale must be a number from ${apiLimits.minScale} to ${apiLimits.maxScale}`);
  return scale;
}

/** JSON as an answer, refused (413) when it is larger than the limit. */
function bigJson(res: ServerResponse, body: unknown, limit: number): void {
  const text = JSON.stringify(body);
  const bytes = Buffer.byteLength(text);
  if (bytes > limit) throw new HttpError(413, `The answer would be ${Math.ceil(bytes / 1024 / 1024)} MB, more than ${Math.round(limit / 1024 / 1024)} MB: ask for less (depth, or GET …/nodes?ids=)`);
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': bytes, 'Cache-Control': 'no-store', 'Content-Security-Policy': API_CSP });
  res.end(text);
}

// ------------------------------------------------------------------ comments and versions as the developer API gives them

export interface DevComment {
  id: string;
  file_key: string;
  /** The comment this one replies to (the first of its thread), or "" for the first. */
  parent_id: string;
  user: { id: string; handle: string; guest: boolean };
  message: string;
  created_at: string;
  edited_at: string | null;
  resolved_at: string | null;
  client_meta: { x: number; y: number; node_id: string | null; page_id: string } | null;
  reactions: { emoji: string; users: { id: string; handle: string }[] }[];
  order_id: number;
}

function commentsOf(kit: ApiKit, docId: string): DevComment[] {
  const out: DevComment[] = [];
  let order = 0;
  for (const thread of kit.store.threadsOf(docId)) {
    const first = thread.comments[0];
    thread.comments.forEach((comment, index) => {
      out.push({
        id: comment.id,
        file_key: docId,
        parent_id: index === 0 ? '' : (first?.id ?? ''),
        user: { id: comment.author.id, handle: comment.author.name, guest: !!comment.author.guest },
        message: comment.body,
        created_at: comment.createdAt,
        edited_at: comment.editedAt,
        resolved_at: thread.resolved ? thread.createdAt : null,
        client_meta: index === 0 ? { x: thread.x, y: thread.y, node_id: thread.nodeId, page_id: thread.pageId } : null,
        reactions: (comment.reactions ?? []).map((r) => ({ emoji: r.emoji, users: r.people.map((p) => ({ id: p.id, handle: p.name })) })),
        order_id: ++order,
      });
    });
  }
  return out;
}

export interface DevVersion {
  id: string;
  label: string;
  description: string;
  kind: string;
  created_at: string;
  user: { id: string; handle: string } | null;
}

// ------------------------------------------------------------------ routes

/** The account routes for tokens, and the routes under /api/v1. */
export const extension: ApiExtension = (kit) => {
  const { route, store, Reply, HANDLED } = kit;
  const renders = new WindowCounter(() => apiLimits.rendersPerMinute);
  const comments = new WindowCounter(() => apiLimits.commentsPerMinute);

  /** Who is asking, counted against their limit. */
  const dev = (ctx: Ctx, scope: TokenScope): Developer => developerRequest(store, ctx, scope);

  /** A file the developer may open, with their role in it; a file in the trash or a merged branch reads like any other. */
  function fileOf(who: Developer, key: string): { doc: DocRow; role: Role } {
    return kit.docOf(who.ctx, key);
  }

  async function documentOf(doc: DocRow): Promise<AppDocument> {
    try {
      return await buildDocument(store.registersSince(doc.id, 0), { id: doc.id, name: doc.name });
    } catch (error) {
      console.error(error);
      throw new HttpError(503, 'This server cannot read documents for the developer API (the app’s files under src/ are missing)');
    }
  }

  const urlOf = (ctx: Ctx): URL => new URL(ctx.req.url ?? '/', 'http://localhost');

  return [
    // ---- tokens, in account settings (a session only)
    route('GET', '/api/me/tokens', (ctx) => {
      const user = kit.requireUser(ctx);
      return store.all<TokenRow>(`SELECT * FROM access_tokens WHERE user_id = ? ORDER BY created_at DESC, rowid DESC`, user.id).map(tokenDto);
    }),

    route('POST', '/api/me/tokens', async (ctx) => {
      const user = kit.requireUser(ctx);
      const body = await ctx.json();
      const name = kit.text(body, 'name', 100);
      const scopes = body.scopes === undefined ? ['read'] : body.scopes;
      if (!Array.isArray(scopes) || scopes.length === 0 || scopes.some((s) => s !== 'read' && s !== 'write')) throw new HttpError(400, 'scopes must be ["read"] or ["read", "write"]');
      const scopeSet: TokenScope[] = scopes.includes('write') ? ['read', 'write'] : ['read'];
      let expiresAt: string | null = null;
      if (body.expiresInDays !== undefined && body.expiresInDays !== null) {
        const days = body.expiresInDays;
        if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 365) throw new HttpError(400, 'expiresInDays must be a whole number of days from 1 to 365, or null for never');
        expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
      }
      const count = store.one<{ n: number }>(`SELECT count(*) AS n FROM access_tokens WHERE user_id = ?`, user.id)?.n ?? 0;
      if (Number(count) >= apiLimits.tokensPerAccount) throw new HttpError(400, `An account may have at most ${apiLimits.tokensPerAccount} access tokens: revoke one first`);
      const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
      const row: TokenRow = { id: newId(), user_id: user.id, name, scopes: scopeSet.join(' '), token_hash: sha256(token), hint: token.slice(-4), created_at: now(), expires_at: expiresAt, last_used_at: null };
      store.run(
        `INSERT INTO access_tokens (id, user_id, name, scopes, token_hash, hint, created_at, expires_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        row.id,
        row.user_id,
        row.name,
        row.scopes,
        row.token_hash,
        row.hint,
        row.created_at,
        row.expires_at,
      );
      return new Reply(201, { ...tokenDto(row), token });
    }),

    route('DELETE', '/api/me/tokens/:id', (ctx, params) => {
      const user = kit.requireUser(ctx);
      const removed = store.run(`DELETE FROM access_tokens WHERE id = ? AND user_id = ?`, params.id as string, user.id);
      if (removed === 0) throw new HttpError(404, 'There is no such access token');
      return {};
    }),

    // ---- the developer API
    route('GET', '/api/v1/me', (ctx) => {
      const who = dev(ctx, 'read');
      return { id: who.user.id, name: who.user.name, handle: who.user.name, email: who.user.email, scopes: who.scopes };
    }),

    // The files the account can open (its workspaces' and those shared with it), newest first: for tools that browse, like the VS Code extension.
    route('GET', '/api/v1/files', (ctx) => {
      const who = dev(ctx, 'read');
      const workspaces = store.workspacesOf(who.user.id);
      const names = new Map(workspaces.map((w) => [w.id, w.name]));
      const rows = [
        ...workspaces.flatMap((w) => store.docsInWorkspace(w.id)),
        ...store.all<DocRow>(`SELECT d.* FROM documents d JOIN document_members m ON m.doc_id = d.id WHERE m.user_id = ?`, who.user.id),
      ];
      const trashed = new Set(store.all<{ doc_id: string }>(`SELECT doc_id FROM file_trash`).map((row) => row.doc_id));
      const seen = new Set<string>();
      const files: { key: string; name: string; workspace: { id: string; name: string | null }; role: Role; lastModified: string; version: string }[] = [];
      for (const doc of rows) {
        if (seen.has(doc.id) || trashed.has(doc.id) || files.length >= 1000) continue;
        seen.add(doc.id);
        let role: Role;
        try {
          role = fileOf(who, doc.id).role;
        } catch {
          continue;
        }
        files.push({ key: doc.id, name: doc.name, workspace: { id: doc.workspace_id, name: names.get(doc.workspace_id) ?? null }, role, lastModified: doc.updated_at, version: String(doc.seq) });
      }
      files.sort((a, b) => (a.lastModified < b.lastModified ? 1 : a.lastModified > b.lastModified ? -1 : 0));
      return { files };
    }),

    route('GET', '/api/v1/files/:key', async (ctx, params) => {
      const who = dev(ctx, 'read');
      const { doc, role } = fileOf(who, params.key as string);
      const depth = depthParam(urlOf(ctx));
      const document = await documentOf(doc);
      const index = childrenIndex(document);
      const pages = index.get('') ?? [];
      bigJson(
        ctx.res,
        {
          name: doc.name,
          role,
          editorType: 'evora',
          lastModified: doc.updated_at,
          version: String(doc.seq),
          document: { id: doc.id, name: doc.name, type: 'DOCUMENT', children: pages.map((page) => subtree(page, index, depth - 1)) },
          styles: document.styles,
          variables: document.variables,
          variableCollections: document.variableCollections,
          assets: document.assets,
          publication: document.publication,
        },
        apiLimits.maxJsonBytes,
      );
      return HANDLED;
    }),

    route('GET', '/api/v1/files/:key/nodes', async (ctx, params) => {
      const who = dev(ctx, 'read');
      const { doc } = fileOf(who, params.key as string);
      const url = urlOf(ctx);
      const ids = idsParam(url);
      const depth = depthParam(url);
      const document = await documentOf(doc);
      const index = childrenIndex(document);
      const nodes: Record<string, { document: Record<string, unknown> } | null> = {};
      for (const id of ids) {
        const node = Object.hasOwn(document.nodes, id) ? document.nodes[id] : undefined;
        nodes[id] = node ? { document: subtree(node, index, depth) } : null;
      }
      bigJson(ctx.res, { name: doc.name, lastModified: doc.updated_at, version: String(doc.seq), nodes }, apiLimits.maxJsonBytes);
      return HANDLED;
    }),

    route('GET', '/api/v1/images/:key', async (ctx, params) => {
      const who = dev(ctx, 'read');
      const { doc } = fileOf(who, params.key as string);
      const url = urlOf(ctx);
      const ids = idsParam(url);
      const format = formatParam(url);
      const scale = scaleParam(url);
      const document = await documentOf(doc);
      const images: Record<string, string | null> = {};
      for (const id of ids) images[id] = Object.hasOwn(document.nodes, id) ? `/api/v1/images/${encodeURIComponent(doc.id)}/${encodeURIComponent(id)}?format=${format}&scale=${scale}` : null;
      return { images, err: null };
    }),

    route('GET', '/api/v1/images/:key/:nodeId', async (ctx, params) => {
      const who = dev(ctx, 'read');
      renders.take(`render:${who.tokenId ?? who.user.id}`, ctx.res);
      const { doc } = fileOf(who, params.key as string);
      const url = urlOf(ctx);
      const format = formatParam(url);
      const scale = scaleParam(url);
      const document = await documentOf(doc);
      const nodeId = params.nodeId as string;
      if (!Object.hasOwn(document.nodes, nodeId)) throw new HttpError(404, `There is no node ${nodeId} in this file`);
      let picture;
      try {
        picture = await renderNode(document, nodeId, format, scale, (hash) => {
          if (!/^[0-9a-f]{64}$/.test(hash)) return null;
          try {
            return new Uint8Array(readFileSync(store.assetPath(doc.id, hash)));
          } catch {
            return null;
          }
        });
      } catch (error) {
        if (error instanceof RenderError) throw new HttpError(error.status, error.message);
        console.error(error);
        throw new HttpError(422, 'This node could not be drawn on the server');
      }
      const headers: Record<string, string | number> = {
        'Content-Type': picture.mimeType,
        'Content-Length': picture.bytes.byteLength,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        // An SVG opened directly runs nothing and loads nothing from elsewhere.
        'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; sandbox",
        'Content-Disposition': `inline; filename="${nodeId.replace(/[^A-Za-z0-9_-]/g, '_')}.${format}"`,
        'X-Evora-Image-Size': `${Math.round(picture.width)}x${Math.round(picture.height)}`,
      };
      // What was simplified, so that a script can tell (no line breaks or non-ASCII in a header).
      if (picture.notes.length > 0) headers['X-Evora-Render-Notes'] = [...new Set(picture.notes)].join('; ').replace(/[^\x20-\x7e]/g, '').slice(0, 1000);
      ctx.res.writeHead(200, headers);
      ctx.res.end(picture.bytes);
      return HANDLED;
    }),

    route('GET', '/api/v1/files/:key/comments', (ctx, params) => {
      const who = dev(ctx, 'read');
      const { doc } = fileOf(who, params.key as string);
      return { comments: commentsOf(kit, doc.id) };
    }),

    route('POST', '/api/v1/files/:key/comments', async (ctx, params) => {
      const who = dev(ctx, 'write');
      const { doc } = fileOf(who, params.key as string);
      comments.take(`comment:${who.user.id}`, ctx.res);
      const body = await ctx.json();
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      if (!message) throw new HttpError(400, 'message is required');
      if (message.length > 20_000) throw new HttpError(400, 'A comment is limited to 20,000 characters');
      const author = { id: who.user.id, guest: false };
      let threadId: string;
      let commentId = '';
      if (body.comment_id !== undefined) {
        const parent = kit.store.commentById(kit.text(body, 'comment_id', 100));
        const thread = parent ? store.threadById(parent.thread_id) : undefined;
        if (!parent || !thread || thread.doc_id !== doc.id) throw new HttpError(404, 'There is no such comment in this file');
        threadId = thread.id;
        store.tx(() => {
          const comment = store.addComment(thread.id, author, message);
          commentId = comment.id;
          store.notifyForComment(doc, thread.id, comment, [], true);
        });
      } else {
        const meta = (body.client_meta ?? {}) as Record<string, unknown>;
        if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw new HttpError(400, 'client_meta must be an object: {x, y, node_id?, page_id?}');
        const x = meta.x === undefined ? 0 : Number(meta.x);
        const y = meta.y === undefined ? 0 : Number(meta.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new HttpError(400, 'client_meta.x and client_meta.y must be numbers');
        const nodeId = typeof meta.node_id === 'string' && meta.node_id ? meta.node_id.slice(0, 200) : null;
        let pageId = typeof meta.page_id === 'string' && meta.page_id ? meta.page_id.slice(0, 200) : '';
        if (!pageId) {
          // The first page, or the node's page.
          const document = await documentOf(doc);
          let at: AppNode | undefined = nodeId ? document.nodes[nodeId] : undefined;
          if (nodeId && !at) throw new HttpError(404, `There is no node ${nodeId} in this file`);
          for (let step = 0; at && at.type !== 'PAGE' && step < 1000; step++) at = at.parentId ? document.nodes[at.parentId] : undefined;
          pageId = at?.id ?? childrenIndex(document).get('')?.[0]?.id ?? '';
          if (!pageId) throw new HttpError(400, 'This file has no page to comment on');
        }
        threadId = newId();
        store.tx(() => {
          store.run(`INSERT INTO threads (id, doc_id, page_id, x, y, node_id, resolved, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`, threadId, doc.id, pageId, x, y, nodeId, now());
          const comment = store.addComment(threadId, author, message);
          commentId = comment.id;
          store.notifyForComment(doc, threadId, comment, [], false);
        });
      }
      // Everyone with the file open sees it at once.
      const thread = store.threadDto(store.threadById(threadId) as NonNullable<ReturnType<Store['threadById']>>);
      kit.hub.comment(doc.id, { kind: 'thread', thread });
      return new Reply(201, commentsOf(kit, doc.id).find((c) => c.id === commentId));
    }),

    route('GET', '/api/v1/files/:key/versions', (ctx, params) => {
      const who = dev(ctx, 'read');
      const { doc } = fileOf(who, params.key as string);
      const url = urlOf(ctx);
      const size = Math.min(100, Math.max(1, Number(url.searchParams.get('page_size') ?? 30) || 30));
      const before = url.searchParams.get('before');
      const pivot = before ? store.one<{ created_ms: number }>(`SELECT created_ms FROM versions WHERE id = ? AND doc_id = ?`, before, doc.id) : undefined;
      if (before && !pivot) throw new HttpError(400, 'before must be the ID of a version of this file');
      const rows = store.all<{ id: string; kind: string; name: string; description: string; author_id: string | null; author_guest: number; created_at: string; created_ms: number }>(
        `SELECT id, kind, name, description, author_id, author_guest, created_at, created_ms FROM versions WHERE doc_id = ? ${pivot ? 'AND created_ms < ?' : ''} ORDER BY created_ms DESC, rowid DESC LIMIT ?`,
        ...(pivot ? [doc.id, Number(pivot.created_ms), size + 1] : [doc.id, size + 1]),
      );
      const page = rows.slice(0, size);
      const versions: DevVersion[] = page.map((row) => {
        const author = row.author_id ? store.ref(row.author_id, !!row.author_guest) : null;
        return { id: row.id, label: row.name, description: row.description, kind: row.kind, created_at: row.created_at, user: author ? { id: author.id, handle: author.name } : null };
      });
      return { versions, pagination: rows.length > size ? { before: page[page.length - 1]?.id } : {} };
    }),
  ];
};
