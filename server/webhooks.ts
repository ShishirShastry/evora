/**
 * Webhooks: the server tells another server when something happens to a file
 * or to any file of a workspace (a team), like Figma's webhooks. Built on the
 * API through its extension hook; the routes are under /api/v1 and take a
 * personal access token (server/developer.ts) or a session.
 *
 * ## Events
 *
 * - FILE_UPDATE          a file changed and then stayed unchanged for `webhookSettings.fileUpdateQuietMs`
 *                        (30 s by default): one event for a burst of edits
 * - FILE_VERSION_UPDATE  a named version was saved (also when a library is published, or a version restored)
 * - FILE_COMMENT         a comment or a reply was posted
 * - LIBRARY_PUBLISH      a file was published as a library (a new library version)
 * - BRANCH_REVIEW        a branch of the file was put up for review, approved, given changes to make,
 *                        withdrawn from review or merged after a review (server/reviews.ts); sent to the
 *                        main file's webhooks (and its workspace's) and to the branch's own
 * - PING                 sent once when a webhook is made, to check the endpoint
 *
 * ## Routes
 *
 * - POST   /api/v1/webhooks  (write)   {event_type, file_key | team_id, endpoint, passcode?, description?, status?}
 *                                       -> 201 Webhook & {secret}   (the signing secret is shown this once)
 * - GET    /api/v1/webhooks?file_key= | ?team_id=   -> {webhooks: Webhook[]}   (without either: the ones the account made)
 * - GET    /api/v1/webhooks/:id                     -> Webhook
 * - PUT    /api/v1/webhooks/:id  (write)            {endpoint?, passcode?, description?, status?: ACTIVE | PAUSED} -> Webhook
 * - DELETE /api/v1/webhooks/:id  (write)            -> {}
 * - GET    /api/v1/webhooks/:id/requests            -> {requests: Delivery[]}   (the last 7 days, newest first)
 *
 * Making, seeing and changing a webhook takes an editor of its file, or of its
 * workspace for a team webhook; at most 20 webhooks a file or workspace. An
 * event is sent only while the webhook's maker can still open the file.
 *
 * ## Deliveries
 *
 * Each event is a POST of JSON to the endpoint, with
 * `X-Evora-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>" with the secret>`,
 * `X-Evora-Event`, `X-Evora-Delivery` and `X-Evora-Webhook`; the payload holds
 * the passcode too. A 2xx answer within 10 s is a delivery; anything else
 * (another status, a redirect, which is not followed, a timeout, an address
 * that cannot be reached) is tried again after `webhookSettings.backoffMs`
 * (10 s, 1 min, 5 min, 30 min, 2 h, 6 h), then marked failed. A webhook gets
 * its events one after the other, in the order they happened; one waiting to be
 * tried again does not hold up those after it. The log keeps
 * each delivery, its attempts and the start of each answer for 7 days.
 *
 * Endpoints are http or https URLs. Unless the server allows it
 * (`--webhooks-allow-private`, EVORA_WEBHOOKS_ALLOW_PRIVATE=1), an endpoint
 * whose host is, or resolves to, a loopback, private, link-local or otherwise
 * internal address is refused, when the webhook is made and again on every
 * delivery (the address connected to is the one checked, so DNS rebinding
 * cannot get past it).
 */
import { createHmac, randomBytes } from 'node:crypto';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { canEdit } from '../src/collab/protocol.ts';
import type { ApiExtension, Ctx } from './api.ts';
import { developerRequest, type Developer } from './developer.ts';
import { HttpError } from './http.ts';
import { newId, now, type DocRow, type Store, type StoreEvent } from './store.ts';

// ------------------------------------------------------------------ settings

export const WEBHOOK_EVENTS = ['FILE_UPDATE', 'FILE_VERSION_UPDATE', 'FILE_COMMENT', 'LIBRARY_PUBLISH', 'BRANCH_REVIEW'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** How webhooks are sent. Changed by the tests. */
export const webhookSettings = {
  /** A file that changed is reported once it has been left alone this long. */
  fileUpdateQuietMs: 30_000,
  /** The waits before each attempt after the first; one more failure after the last is final. */
  backoffMs: [10_000, 60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 6 * 3_600_000],
  /** How long an endpoint has to answer. */
  timeoutMs: 10_000,
  /** How long deliveries are kept in the log. */
  keepMs: 7 * 24 * 3_600_000,
  /** Deliveries under way at once, at most. */
  concurrency: 8,
  /** Webhooks a file or workspace may have. */
  perTarget: 20,
};

export interface WebhookOptions {
  /** Whether endpoints on this machine or the local network are allowed (off by default). */
  allowPrivateAddresses?: boolean;
}

export interface Webhook {
  id: string;
  event_type: WebhookEvent;
  /** "file" or "team" (a workspace), and its ID. */
  context: 'file' | 'team';
  context_id: string;
  endpoint: string;
  status: 'ACTIVE' | 'PAUSED';
  description: string;
  created_by: { id: string; handle: string };
  created_at: string;
}

export interface Delivery {
  id: string;
  webhook_id: string;
  event_type: string;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  next_attempt_at: string | null;
  created_at: string;
  delivered_at: string | null;
  payload: unknown;
  /** Each attempt: when, the status answered (null when there was no answer), how long it took, and what went wrong. */
  log: { at: string; status: number | null; ms: number; error: string | null; response: string }[];
}

interface WebhookRow {
  id: string;
  event_type: WebhookEvent;
  doc_id: string | null;
  workspace_id: string | null;
  endpoint: string;
  passcode: string;
  secret: string;
  status: 'ACTIVE' | 'PAUSED';
  description: string;
  created_by: string;
  created_at: string;
}

interface DeliveryRow {
  id: string;
  webhook_id: string;
  event_type: string;
  payload: string;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  next_attempt_ms: number | null;
  log: string;
  created_at: string;
  created_ms: number;
  delivered_at: string | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS webhooks (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  doc_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  passcode TEXT NOT NULL,
  secret TEXT NOT NULL,
  status TEXT NOT NULL,
  description TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS webhooks_doc ON webhooks(doc_id);
CREATE INDEX IF NOT EXISTS webhooks_workspace ON webhooks(workspace_id);
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY,
  webhook_id TEXT NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL,
  next_attempt_ms INTEGER,
  log TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_ms INTEGER NOT NULL,
  delivered_at TEXT
);
CREATE INDEX IF NOT EXISTS webhook_deliveries_due ON webhook_deliveries(status, next_attempt_ms);
CREATE INDEX IF NOT EXISTS webhook_deliveries_hook ON webhook_deliveries(webhook_id, created_ms);
`;

// ------------------------------------------------------------------ addresses

/** Addresses no webhook may reach unless the server allows it: this machine, private networks, link-local, and the like. */
const INTERNAL = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  INTERNAL.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['2001:db8::', 32],
] as const)
  INTERNAL.addSubnet(network, prefix, 'ipv6');

/** Whether an address is one a webhook may not reach (an IPv4 address inside IPv6 is checked as itself). */
export function isInternalAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return INTERNAL.check(address, 'ipv4');
  if (family !== 6) return true;
  const lower = address.toLowerCase();
  const mapped = /^(?:::ffff:|::|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(lower)?.[1];
  if (mapped) return INTERNAL.check(mapped, 'ipv4');
  const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1] as string, 16);
    const lo = parseInt(hexMapped[2] as string, 16);
    return INTERNAL.check(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`, 'ipv4');
  }
  return INTERNAL.check(lower, 'ipv6');
}

/** Checks an endpoint's form: an http(s) URL without a user name, at most 2048 characters. */
export function checkEndpoint(value: unknown): URL {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, 'endpoint is required: the URL to send events to');
  if (value.length > 2048) throw new HttpError(400, 'endpoint is longer than 2048 characters');
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new HttpError(400, 'endpoint is not a URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new HttpError(400, 'endpoint must be an http or https URL');
  if (url.username || url.password) throw new HttpError(400, 'endpoint may not carry a user name or password');
  url.hash = '';
  return url;
}

/** Resolves a host and refuses it when any of its addresses is internal (unless allowed). */
async function checkReachable(url: URL, allowPrivate: boolean): Promise<void> {
  if (allowPrivate) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw new HttpError(400, 'endpoint is on this machine or a local network, which this server does not send webhooks to');
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await new Promise<LookupAddress[]>((resolve) => dnsLookup(host, { all: true }, (error, found) => resolve(error ? [] : found)));
  if (addresses.length === 0) throw new HttpError(400, `endpoint’s host ${host} could not be found`);
  if (addresses.some((a) => isInternalAddress(a.address))) throw new HttpError(400, 'endpoint is on this machine or a local network, which this server does not send webhooks to');
}

// ------------------------------------------------------------------ setup and the dispatcher of each store

const dispatchers = new WeakMap<Store, WebhookDispatcher>();

/** Makes this part's tables (safe on every start, and on a database made before it). */
export function setup(store: Store): void {
  store.db.exec(SCHEMA);
}

function webhookDto(store: Store, row: WebhookRow): Webhook {
  const maker = store.ref(row.created_by);
  return {
    id: row.id,
    event_type: row.event_type,
    context: row.doc_id ? 'file' : 'team',
    context_id: (row.doc_id ?? row.workspace_id) as string,
    endpoint: row.endpoint,
    status: row.status,
    description: row.description,
    created_by: { id: maker.id, handle: maker.name },
    created_at: row.created_at,
  };
}

function deliveryDto(row: DeliveryRow): Delivery {
  let payload: unknown = null;
  let log: Delivery['log'] = [];
  try {
    payload = JSON.parse(row.payload);
    log = JSON.parse(row.log) as Delivery['log'];
  } catch {
    // Kept as written.
  }
  return {
    id: row.id,
    webhook_id: row.webhook_id,
    event_type: row.event_type,
    status: row.status,
    attempts: Number(row.attempts),
    next_attempt_at: row.status === 'pending' && row.next_attempt_ms !== null ? new Date(Number(row.next_attempt_ms)).toISOString() : null,
    created_at: row.created_at,
    delivered_at: row.delivered_at,
    payload,
    log,
  };
}

/** The signature header of a body sent at `seconds`: `t=<seconds>,v1=<hex HMAC-SHA256 of "<seconds>.<body>">`. */
export function signature(secret: string, seconds: number, body: string): string {
  return `t=${seconds},v1=${createHmac('sha256', secret).update(`${seconds}.${body}`).digest('hex')}`;
}

/**
 * Sends the webhooks of one server: hears the store's events, queues
 * deliveries in the database, and sends what is due, trying again with
 * backoff. `stop()` ends it (deliveries waiting stay queued for the next start).
 */
export class WebhookDispatcher {
  readonly store: Store;
  readonly allowPrivate: boolean;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private quiet = new Map<string, ReturnType<typeof setTimeout>>();
  /** The webhooks with a delivery under way: each has one at a time. */
  private inFlight = new Set<string>();
  private aborts = new Set<AbortController>();
  private stopped = false;
  private unsubscribe: () => void;

  constructor(store: Store, options: WebhookOptions = {}) {
    this.store = store;
    this.allowPrivate = !!options.allowPrivateAddresses;
    dispatchers.set(store, this);
    this.unsubscribe = store.onEvent((event) => this.heard(event));
    this.wake();
  }

  stop(): void {
    this.stopped = true;
    this.unsubscribe();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const timer of this.quiet.values()) clearTimeout(timer);
    this.quiet.clear();
    for (const abort of this.aborts) abort.abort();
    if (dispatchers.get(this.store) === this) dispatchers.delete(this.store);
  }

  /** The webhooks for an event on a document: its own and its workspace's, active, whose maker can still open it. */
  private hooksFor(doc: DocRow, event: WebhookEvent): WebhookRow[] {
    const rows = this.store.all<WebhookRow>(`SELECT * FROM webhooks WHERE event_type = ? AND status = 'ACTIVE' AND (doc_id = ? OR workspace_id = ?)`, event, doc.id, doc.workspace_id);
    return rows.filter((row) => this.store.roleOfPerson(doc, row.created_by, false) !== null);
  }

  private heard(event: StoreEvent): void {
    if (this.stopped) return;
    const doc = this.store.docById(event.docId);
    if (!doc) return;
    if (event.type === 'change') {
      if (event.keys.includes('d:publication')) {
        const publication = this.store.register(doc.id, 'd:publication')?.v as { version?: unknown; description?: unknown } | null | undefined;
        if (publication && typeof publication === 'object' && typeof publication.version === 'number')
          this.enqueue(doc, 'LIBRARY_PUBLISH', { library_version: publication.version, description: typeof publication.description === 'string' ? publication.description : '' });
      }
      // A burst of changes is one FILE_UPDATE, once the file has been quiet for a while.
      if (this.hooksFor(doc, 'FILE_UPDATE').length === 0) return;
      const waiting = this.quiet.get(doc.id);
      if (waiting) clearTimeout(waiting);
      const timer = setTimeout(() => {
        this.quiet.delete(doc.id);
        const current = this.store.docById(doc.id);
        if (current && !this.stopped) this.enqueue(current, 'FILE_UPDATE', {});
      }, webhookSettings.fileUpdateQuietMs);
      timer.unref?.();
      this.quiet.set(doc.id, timer);
    } else if (event.type === 'comment') {
      const comment = this.store.commentById(event.commentId);
      const thread = this.store.threadById(event.threadId);
      if (!comment || !thread) return;
      const first = this.store.one<{ id: string }>(`SELECT id FROM comments WHERE thread_id = ? ORDER BY created_at, rowid LIMIT 1`, thread.id);
      const author = this.store.ref(event.author.id, event.author.guest);
      let mentions: string[] = [];
      try {
        mentions = JSON.parse(comment.mentions) as string[];
      } catch {
        // None.
      }
      this.enqueue(doc, 'FILE_COMMENT', {
        comment_id: comment.id,
        parent_id: first && first.id !== comment.id ? first.id : '',
        comment: [{ text: comment.body }],
        mentions: mentions.map((id) => {
          const ref = this.store.ref(id);
          return { id: ref.id, handle: ref.name };
        }),
        triggered_by: { id: author.id, handle: author.name, guest: !!author.guest },
        created_at: comment.created_at,
      });
    } else if (event.type === 'review') {
      // On the main file (its webhooks and its workspace's), and on the branch's own: each webhook once.
      const main = this.store.docById(event.mainId);
      if (!main) return;
      const actor = this.store.ref(event.actorId);
      const fields = {
        file_key: main.id,
        file_name: main.name,
        branch_key: doc.id,
        branch_name: doc.name,
        review_action: event.action.toUpperCase(),
        review_status: event.status.toUpperCase(),
        comment: event.text,
        reviewers: event.reviewers.map((id) => {
          const ref = this.store.ref(id);
          return { id: ref.id, handle: ref.name };
        }),
        triggered_by: { id: actor.id, handle: actor.name },
        created_at: now(),
      };
      const hooks = new Map<string, WebhookRow>();
      for (const hook of this.hooksFor(main, 'BRANCH_REVIEW')) hooks.set(hook.id, hook);
      for (const hook of this.hooksFor(doc, 'BRANCH_REVIEW')) if (hook.doc_id === doc.id) hooks.set(hook.id, hook);
      for (const hook of hooks.values()) this.queue(hook, 'BRANCH_REVIEW', fields);
    } else if (event.type === 'version') {
      const author = event.authorId ? this.store.ref(event.authorId) : null;
      this.enqueue(doc, 'FILE_VERSION_UPDATE', {
        version_id: event.versionId,
        label: event.name,
        description: event.description,
        triggered_by: author ? { id: author.id, handle: author.name } : null,
        created_at: now(),
      });
    }
  }

  /** Queues a delivery of an event about a document to each of its webhooks for it. */
  private enqueue(doc: DocRow, type: WebhookEvent, fields: Record<string, unknown>): void {
    for (const hook of this.hooksFor(doc, type)) this.queue(hook, type, { file_key: doc.id, file_name: doc.name, ...fields });
  }

  /** Queues one delivery to one webhook, due now. */
  queue(hook: WebhookRow, type: string, fields: Record<string, unknown>): string {
    const id = newId();
    const ms = Date.now();
    const payload = { event_type: type, webhook_id: hook.id, passcode: hook.passcode, timestamp: new Date(ms).toISOString(), ...fields };
    this.store.run(
      `INSERT INTO webhook_deliveries (id, webhook_id, event_type, payload, status, attempts, next_attempt_ms, log, created_at, created_ms, delivered_at) VALUES (?, ?, ?, ?, 'pending', 0, ?, '[]', ?, ?, NULL)`,
      id,
      hook.id,
      type,
      JSON.stringify(payload),
      ms,
      new Date(ms).toISOString(),
      ms,
    );
    this.wake();
    return id;
  }

  /** Looks for what is due at once (and sets a timer for what is due later). */
  wake(): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), 0);
    this.timer.unref?.();
  }

  private run(): void {
    this.timer = null;
    if (this.stopped) return;
    const nowMs = Date.now();
    try {
      this.store.run(`DELETE FROM webhook_deliveries WHERE status != 'pending' AND created_ms < ?`, nowMs - webhookSettings.keepMs);
      if (this.inFlight.size < webhookSettings.concurrency) {
        // The oldest event due of each webhook. The ones after it are sent once it has been tried (attempt() wakes this).
        const due = this.store.all<DeliveryRow>(
          `SELECT * FROM webhook_deliveries WHERE rowid IN (SELECT min(rowid) FROM webhook_deliveries WHERE status = 'pending' AND next_attempt_ms <= ? GROUP BY webhook_id) ORDER BY next_attempt_ms, rowid`,
          nowMs,
        );
        for (const row of due) if (!this.inFlight.has(row.webhook_id) && this.inFlight.size < webhookSettings.concurrency) void this.attempt(row);
      }
      const next = this.store.one<{ ms: number | null }>(`SELECT min(next_attempt_ms) AS ms FROM webhook_deliveries WHERE status = 'pending' AND next_attempt_ms > ?`, nowMs);
      if (next?.ms !== null && next?.ms !== undefined) {
        this.timer = setTimeout(() => this.run(), Math.max(5, Math.min(Number(next.ms) - Date.now(), 60_000)));
        this.timer.unref?.();
      }
    } catch (error) {
      // The database closing as the server stops.
      if (!this.stopped) console.error(error);
    }
  }

  private async attempt(row: DeliveryRow): Promise<void> {
    this.inFlight.add(row.webhook_id);
    const hook = this.store.one<WebhookRow>(`SELECT * FROM webhooks WHERE id = ?`, row.webhook_id);
    const started = Date.now();
    let status: number | null = null;
    let error: string | null = null;
    let response = '';
    try {
      if (!hook) return;
      const body = row.payload;
      const seconds = Math.floor(Date.now() / 1000);
      const answer = await this.post(new URL(hook.endpoint), body, {
        'Content-Type': 'application/json',
        'User-Agent': 'Evora-Webhooks/1',
        'X-Evora-Event': row.event_type,
        'X-Evora-Delivery': row.id,
        'X-Evora-Webhook': hook.id,
        'X-Evora-Signature': signature(hook.secret, seconds, body),
      });
      status = answer.status;
      response = answer.body;
      if (status < 200 || status >= 300) error = status >= 300 && status < 400 ? `Redirected (${status}): redirects are not followed` : `Answered ${status}`;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      this.inFlight.delete(row.webhook_id);
    }
    if (this.stopped) return;
    if (!hook) return this.wake();
    try {
      const attempts = Number(row.attempts) + 1;
      const log = (JSON.parse(row.log) as Delivery['log']).concat({ at: new Date(started).toISOString(), status, ms: Date.now() - started, error, response: response.slice(0, 1000) }).slice(-20);
      if (error === null) {
        this.store.run(`UPDATE webhook_deliveries SET status = 'delivered', attempts = ?, next_attempt_ms = NULL, log = ?, delivered_at = ? WHERE id = ?`, attempts, JSON.stringify(log), now(), row.id);
      } else {
        const wait = webhookSettings.backoffMs[attempts - 1];
        if (wait === undefined) this.store.run(`UPDATE webhook_deliveries SET status = 'failed', attempts = ?, next_attempt_ms = NULL, log = ? WHERE id = ?`, attempts, JSON.stringify(log), row.id);
        else this.store.run(`UPDATE webhook_deliveries SET attempts = ?, next_attempt_ms = ?, log = ? WHERE id = ?`, attempts, Date.now() + wait, JSON.stringify(log), row.id);
      }
    } catch (cause) {
      if (!this.stopped) console.error(cause);
    }
    this.wake();
  }

  /** One POST, checking the address it connects to, without following redirects; the first 1000 characters of the answer. */
  private post(url: URL, body: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
    const allowPrivate = this.allowPrivate;
    const abort = new AbortController();
    this.aborts.add(abort);
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
      const timer = setTimeout(() => abort.abort(new Error(`No answer within ${webhookSettings.timeoutMs / 1000} s`)), webhookSettings.timeoutMs);
      const finish = (): void => {
        clearTimeout(timer);
        this.aborts.delete(abort);
      };
      const req = send(
        url,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
          signal: abort.signal,
          // The address actually connected to is checked, whatever DNS said when the webhook was made.
          lookup: (hostname: string, options: object, callback: (error: Error | null, address: string | LookupAddress[], family?: number) => void) => {
            dnsLookup(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
              if (error) return callback(error, []);
              const usable = allowPrivate ? addresses : addresses.filter((a) => !isInternalAddress(a.address));
              if (usable.length === 0) return callback(new Error('The endpoint resolves to an internal address, which this server does not send webhooks to'), []);
              const all = (options as { all?: boolean }).all;
              if (all) callback(null, usable);
              else callback(null, (usable[0] as LookupAddress).address, (usable[0] as LookupAddress).family);
            });
          },
        },
        (res: IncomingMessage) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            if (text.length < 1000) text += chunk;
          });
          res.on('end', () => {
            finish();
            resolve({ status: res.statusCode ?? 0, body: text.slice(0, 1000) });
          });
          res.on('error', (error) => {
            finish();
            reject(error);
          });
        },
      );
      req.on('error', (error) => {
        finish();
        reject(abort.signal.aborted && abort.signal.reason instanceof Error ? abort.signal.reason : error);
      });
      // A literal internal address in the URL never goes through lookup: it is checked here.
      const host = url.hostname.replace(/^\[|\]$/g, '');
      if (!allowPrivate && isIP(host) && isInternalAddress(host)) {
        req.destroy(new Error('The endpoint is an internal address, which this server does not send webhooks to'));
        return;
      }
      req.end(body);
    });
  }
}

// ------------------------------------------------------------------ routes

export const extension: ApiExtension = (kit) => {
  const { route, store, Reply } = kit;

  function dev(ctx: Ctx, scope: 'read' | 'write'): Developer {
    return developerRequest(store, ctx, scope);
  }

  /** The target of a webhook the developer may manage: a file or a workspace they edit. */
  function target(who: Developer, fileKey: unknown, teamId: unknown): { doc: DocRow | null; workspaceId: string | null } {
    if (typeof fileKey === 'string' && fileKey && (teamId === undefined || teamId === null || teamId === '')) {
      const { doc, role } = kit.docOf(who.ctx, fileKey);
      if (!canEdit(role)) throw new HttpError(403, 'Only editors of a file can manage its webhooks');
      return { doc, workspaceId: null };
    }
    if (typeof teamId === 'string' && teamId && (fileKey === undefined || fileKey === null || fileKey === '')) {
      const { workspace } = kit.workspaceOf(who.ctx, teamId, 'editor');
      return { doc: null, workspaceId: workspace.id };
    }
    throw new HttpError(400, 'Give file_key (a file) or team_id (a workspace), one of them');
  }

  /** A webhook the developer may manage; others are not found. */
  function hookOf(who: Developer, id: string): WebhookRow {
    const row = store.one<WebhookRow>(`SELECT * FROM webhooks WHERE id = ?`, id);
    if (!row) throw new HttpError(404, 'There is no such webhook');
    try {
      target(who, row.doc_id ?? undefined, row.workspace_id ?? undefined);
    } catch (error) {
      if (error instanceof HttpError) throw new HttpError(404, 'There is no such webhook');
      throw error;
    }
    return row;
  }

  const passcodeOf = (value: unknown): string => {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string' || value.length > 200) throw new HttpError(400, 'passcode must be text of at most 200 characters');
    return value;
  };
  const statusOf = (value: unknown, fallback: 'ACTIVE' | 'PAUSED'): 'ACTIVE' | 'PAUSED' => {
    if (value === undefined) return fallback;
    if (value !== 'ACTIVE' && value !== 'PAUSED') throw new HttpError(400, 'status must be ACTIVE or PAUSED');
    return value;
  };
  const allowPrivate = (): boolean => dispatchers.get(store)?.allowPrivate ?? false;

  return [
    route('POST', '/api/v1/webhooks', async (ctx) => {
      const who = dev(ctx, 'write');
      const body = await ctx.json();
      const event = body.event_type;
      if (typeof event !== 'string' || !(WEBHOOK_EVENTS as readonly string[]).includes(event)) throw new HttpError(400, `event_type must be one of ${WEBHOOK_EVENTS.join(', ')}`);
      const { doc, workspaceId } = target(who, body.file_key, body.team_id);
      const endpoint = checkEndpoint(body.endpoint);
      await checkReachable(endpoint, allowPrivate());
      const description = body.description === undefined ? '' : kit.text(body, 'description', 500);
      const count = store.one<{ n: number }>(`SELECT count(*) AS n FROM webhooks WHERE ${doc ? 'doc_id' : 'workspace_id'} = ?`, doc ? doc.id : (workspaceId as string))?.n ?? 0;
      if (Number(count) >= webhookSettings.perTarget) throw new HttpError(400, `A ${doc ? 'file' : 'workspace'} may have at most ${webhookSettings.perTarget} webhooks`);
      const secret = randomBytes(32).toString('base64url');
      const row: WebhookRow = {
        id: newId(),
        event_type: event as WebhookEvent,
        doc_id: doc?.id ?? null,
        workspace_id: workspaceId,
        endpoint: endpoint.href,
        passcode: passcodeOf(body.passcode),
        secret,
        status: statusOf(body.status, 'ACTIVE'),
        description,
        created_by: who.user.id,
        created_at: now(),
      };
      store.run(
        `INSERT INTO webhooks (id, event_type, doc_id, workspace_id, endpoint, passcode, secret, status, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        row.id,
        row.event_type,
        row.doc_id,
        row.workspace_id,
        row.endpoint,
        row.passcode,
        row.secret,
        row.status,
        row.description,
        row.created_by,
        row.created_at,
      );
      // A first event, to check the endpoint.
      dispatchers.get(store)?.queue(row, 'PING', { file_key: row.doc_id, team_id: row.workspace_id });
      return new Reply(201, { ...webhookDto(store, row), secret });
    }),

    route('GET', '/api/v1/webhooks', (ctx) => {
      const who = dev(ctx, 'read');
      const url = new URL(ctx.req.url ?? '/', 'http://localhost');
      const fileKey = url.searchParams.get('file_key');
      const teamId = url.searchParams.get('team_id');
      let rows: WebhookRow[];
      if (fileKey || teamId) {
        const { doc, workspaceId } = target(who, fileKey ?? undefined, teamId ?? undefined);
        rows = doc ? store.all<WebhookRow>(`SELECT * FROM webhooks WHERE doc_id = ? ORDER BY created_at`, doc.id) : store.all<WebhookRow>(`SELECT * FROM webhooks WHERE workspace_id = ? ORDER BY created_at`, workspaceId as string);
      } else {
        // The ones this account made, that it can still manage.
        rows = store.all<WebhookRow>(`SELECT * FROM webhooks WHERE created_by = ? ORDER BY created_at`, who.user.id).filter((row) => {
          try {
            target(who, row.doc_id ?? undefined, row.workspace_id ?? undefined);
            return true;
          } catch {
            return false;
          }
        });
      }
      return { webhooks: rows.map((row) => webhookDto(store, row)) };
    }),

    route('GET', '/api/v1/webhooks/:id', (ctx, params) => webhookDto(store, hookOf(dev(ctx, 'read'), params.id as string))),

    route('PUT', '/api/v1/webhooks/:id', async (ctx, params) => {
      const who = dev(ctx, 'write');
      const row = hookOf(who, params.id as string);
      const body = await ctx.json();
      const next = { ...row };
      if (body.endpoint !== undefined) {
        const endpoint = checkEndpoint(body.endpoint);
        await checkReachable(endpoint, allowPrivate());
        next.endpoint = endpoint.href;
      }
      if (body.passcode !== undefined) next.passcode = passcodeOf(body.passcode);
      if (body.description !== undefined) next.description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) : row.description;
      next.status = statusOf(body.status, row.status);
      store.run(`UPDATE webhooks SET endpoint = ?, passcode = ?, description = ?, status = ? WHERE id = ?`, next.endpoint, next.passcode, next.description, next.status, row.id);
      return webhookDto(store, next);
    }),

    route('DELETE', '/api/v1/webhooks/:id', (ctx, params) => {
      const row = hookOf(dev(ctx, 'write'), params.id as string);
      store.tx(() => {
        store.run(`DELETE FROM webhook_deliveries WHERE webhook_id = ?`, row.id);
        store.run(`DELETE FROM webhooks WHERE id = ?`, row.id);
      });
      return {};
    }),

    route('GET', '/api/v1/webhooks/:id/requests', (ctx, params) => {
      const row = hookOf(dev(ctx, 'read'), params.id as string);
      const rows = store.all<DeliveryRow>(`SELECT * FROM webhook_deliveries WHERE webhook_id = ? AND created_ms >= ? ORDER BY created_ms DESC, rowid DESC LIMIT 500`, row.id, Date.now() - webhookSettings.keepMs);
      return { requests: rows.map(deliveryDto) };
    }),
  ];
};
