/**
 * Audio calls in shared files. Sound never passes through here: it goes
 * straight between the people in the call (WebRTC, src/collab/call.ts), one
 * connection for each pair. The server keeps who is in a file's call, in
 * memory only, and passes on the few messages with which two of them connect.
 *
 * - Anyone who may open the whole file may join, guests too; those with a link
 *   that opens only the prototype neither join nor hear that there is a call.
 * - What two people send each other goes to that one connection and no other,
 *   and only while both are in the same file's call, each with the session the
 *   message names. It holds their network addresses, which WebRTC cannot do
 *   without: so people in a call can find out each other's address, and the
 *   app says so before one's first call. Nobody else is told anything of it,
 *   and it is neither kept nor logged.
 * - Only descriptions of a single sound connection are passed on (no video, no
 *   data channels), of limited size, and only so many in a while.
 * - A person is in a call once: joining in another window ends it in the first.
 *   Someone whose live connection is lost stays for CALL_AWAY_MS, since their
 *   sound may go on, and takes their place again with the same session.
 *
 * Servers that help devices find each other (STUN) or pass the sound on where
 * they cannot (TURN) are used only when the owner of this server set them
 * (EVORA_CALL_SERVERS). A TURN server's secret stays here: what a device gets
 * is a name and password that stop working after TURN_LIFETIME_S (coturn's
 * `use-auth-secret`).
 *
 * Route: PUT /api/documents/:id/calls {on: boolean} -> {on}  (the file's owners; off ends a call that is on)
 */
import { createHmac, randomBytes } from 'node:crypto';
import { CALL_AWAY_MS, CALL_CANDIDATE_MAX, CALL_DESCRIPTION_MAX, CALL_MAX, type CallMember, type CallRequest, type CallServer, type CallSignal } from '../src/collab/protocol.ts';
import type { ApiExtension } from './api.ts';
import type { CallSeat, Hub, HubCalls } from './hub.ts';
import type { Store } from './store.ts';

const SCHEMA = `
-- Files whose owner switched calls off.
CREATE TABLE IF NOT EXISTS calls_off (doc_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE);
`;

export function setup(store: Store): void {
  store.db.exec(SCHEMA);
}

export interface CallOptions {
  /** `stun:`, `turn:` and `turns:` addresses. */
  servers: string[];
  /** The secret shared with the TURN servers, needed when there are any. */
  turnSecret: string | null;
  /** The UDP port of the server's own STUN answerer (server/stun.ts). */
  stunPort: number | null;
  /** CALL_AWAY_MS, shorter in tests. */
  awayMs?: number;
}

export const NO_CALL_SERVERS: CallOptions = { servers: [], turnSecret: null, stunPort: null };

const SERVER_ADDRESS = /^(stuns?|turns?):(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|\[[0-9A-Fa-f:.]{2,45}\])(?::(\d{1,5}))?(\?transport=(?:udp|tcp))?$/;

/** Reads EVORA_CALL_SERVERS: addresses with commas or spaces between them. Throws a message for whoever starts the server. */
export function parseCallServers(text: string, secret: string): Pick<CallOptions, 'servers' | 'turnSecret'> {
  const servers = text.split(/[\s,]+/).filter(Boolean);
  for (const address of servers) {
    const match = SERVER_ADDRESS.exec(address);
    if (!match || (match[2] !== undefined && !(Number(match[2]) >= 1 && Number(match[2]) <= 65535)) || (match[3] && address.startsWith('stun'))) {
      throw new Error(`"${address}" is not one (write stun:host:port, turn:host:port or turns:host:port)`);
    }
  }
  const turn = servers.some((address) => address.startsWith('turn'));
  if (turn && !secret) throw new Error('a turn: address needs EVORA_TURN_SECRET, the static-auth-secret of that TURN server');
  if (secret && !turn) throw new Error('EVORA_TURN_SECRET was given without a turn: address in EVORA_CALL_SERVERS');
  return { servers, turnSecret: turn ? secret : null };
}

/** How long a name and password for the TURN server work, in seconds. */
export const TURN_LIFETIME_S = 12 * 60 * 60;

/** What a device joining a call is given. The TURN name says when it ends and nothing about the person. */
export function serversFor(options: CallOptions, nowMs = Date.now()): CallServer[] {
  const out: CallServer[] = [];
  const stun = options.servers.filter((address) => address.startsWith('stun'));
  const turn = options.servers.filter((address) => address.startsWith('turn'));
  if (stun.length > 0) out.push({ urls: stun });
  if (turn.length > 0 && options.turnSecret) {
    const username = `${Math.floor(nowMs / 1000) + TURN_LIFETIME_S}:${randomBytes(6).toString('hex')}`;
    out.push({ urls: turn, username, credential: createHmac('sha1', options.turnSecret).update(username).digest('base64') });
  }
  return out;
}

/** The messages one connection may send about calls in RATE_MS: enough to connect to everyone in a full call several times over. */
export const SIGNALS_PER_WINDOW = 600;
export const REQUESTS_PER_WINDOW = 60;
const RATE_MS = 10_000;

const SESSION = /^[A-Za-z0-9_-]{8,64}$/;

/** Checks what someone in a call sends another, and returns only what is known of it; null when it is not valid. */
export function cleanSignal(value: unknown): CallSignal | null {
  if (!value || typeof value !== 'object') return null;
  const signal = value as Record<string, unknown>;
  if (signal.kind === 'offer' || signal.kind === 'answer') {
    const { sdp, n } = signal;
    if (typeof sdp !== 'string' || sdp.length > CALL_DESCRIPTION_MAX || !sdp.startsWith('v=0') || !Number.isInteger(n) || (n as number) < 0) return null;
    // One connection for sound, and nothing else.
    const media = sdp.match(/^m=.*$/gm) ?? [];
    if (media.length !== 1 || !/^m=audio /.test(media[0] as string)) return null;
    return { kind: signal.kind, n: n as number, sdp };
  }
  if (signal.kind === 'candidate') {
    const { candidate, mid, line } = signal;
    if (typeof candidate !== 'string' || candidate.length > CALL_CANDIDATE_MAX || /[\r\n]/.test(candidate) || (candidate !== '' && !candidate.startsWith('candidate:'))) return null;
    if (mid !== null && (typeof mid !== 'string' || mid.length > 32)) return null;
    if (line !== null && line !== 0) return null;
    return { kind: 'candidate', candidate, mid, line };
  }
  return null;
}

interface Held extends CallMember {
  person: string;
  timer: ReturnType<typeof setTimeout> | null;
}

export class Calls implements HubCalls {
  private readonly store: Store;
  private readonly hub: Hub;
  private readonly options: CallOptions;
  /** Who is in the call of a file, by document ID and client ID, in the order they joined. */
  private calls = new Map<string, Map<string, Held>>();
  /** Messages counted in the current window, by connection. */
  private rates = new Map<string, { start: number; signals: number; requests: number }>();

  constructor(store: Store, hub: Hub, options: CallOptions) {
    this.store = store;
    this.hub = hub;
    this.options = options;
    hub.calls = this;
  }

  allowed(docId: string): boolean {
    return !this.store.one(`SELECT 1 FROM calls_off WHERE doc_id = ?`, docId);
  }

  setAllowed(docId: string, on: boolean): void {
    if (on === this.allowed(docId)) return;
    if (on) this.store.run(`DELETE FROM calls_off WHERE doc_id = ?`, docId);
    else {
      this.store.run(`INSERT INTO calls_off (doc_id) VALUES (?)`, docId);
      for (const member of [...(this.calls.get(docId)?.values() ?? [])]) {
        this.remove(docId, member);
        this.end(docId, member, 'off', 'The owner of this file switched calls off');
      }
    }
    this.tell(docId);
  }

  private state(docId: string) {
    const members = [...(this.calls.get(docId)?.values() ?? [])].map(({ clientId, session, user, muted, away }): CallMember => ({ clientId, session, user, muted, ...(away ? { away } : {}) }));
    return { t: 'call' as const, on: this.allowed(docId), members };
  }

  /** To everyone who may open the whole file (`tellEach` leaves out those with its prototype only). */
  private tell(docId: string): void {
    const state = this.state(docId);
    this.hub.tellEach(docId, () => state);
  }

  private end(docId: string, member: Pick<CallMember, 'clientId' | 'session'>, reason: 'full' | 'off' | 'elsewhere' | 'refused', message: string): void {
    this.hub.tellClient(docId, member.clientId, { t: 'call-ended', session: member.session, reason, message });
  }

  private error(seat: CallSeat, message: string): void {
    this.hub.tellClient(seat.docId, seat.clientId, { t: 'error', code: 'bad-request', message });
  }

  private remove(docId: string, member: Held): void {
    if (member.timer) clearTimeout(member.timer);
    const call = this.calls.get(docId);
    if (call?.get(member.clientId) === member) call.delete(member.clientId);
    if (call?.size === 0) this.calls.delete(docId);
  }

  private tooMany(seat: CallSeat, signal: boolean): boolean {
    const key = `${seat.docId} ${seat.clientId}`;
    const at = Date.now();
    let rate = this.rates.get(key);
    if (!rate || at - rate.start >= RATE_MS) this.rates.set(key, (rate = { start: at, signals: 0, requests: 0 }));
    return signal ? ++rate.signals > SIGNALS_PER_WINDOW : ++rate.requests > REQUESTS_PER_WINDOW;
  }

  // -------------------------------------------------------------- told by the hub

  welcome(seat: CallSeat): void {
    if (seat.whole) this.hub.tellClient(seat.docId, seat.clientId, this.state(seat.docId));
  }

  receive(seat: CallSeat, message: CallRequest): void {
    if (!seat.whole) return this.error(seat, 'This link opens the prototype only: it has no calls');
    if (this.tooMany(seat, message.do === 'signal')) return this.error(seat, 'Too many messages about the call: wait a moment');
    if (message.do === 'join') return this.join(seat, message);
    const mine = this.calls.get(seat.docId)?.get(seat.clientId);
    if (!mine || mine.person !== seat.person || mine.away) return this.error(seat, 'You are not in the call');
    if (message.do === 'leave') {
      this.remove(seat.docId, mine);
      this.tell(seat.docId);
    } else if (message.do === 'mute') {
      if (typeof message.muted !== 'boolean') return this.error(seat, 'muted must be true or false');
      if (mine.muted === message.muted) return;
      mine.muted = message.muted;
      this.tell(seat.docId);
    } else if (message.do === 'signal') {
      const signal = cleanSignal(message.signal);
      if (!signal) return this.error(seat, 'That cannot be passed on: it is not about a sound connection');
      const other = typeof message.to === 'string' && message.to !== seat.clientId ? this.calls.get(seat.docId)?.get(message.to) : undefined;
      if (!other || other.session !== message.session) return this.error(seat, 'They are not in the call');
      if (!other.away) this.hub.tellClient(seat.docId, other.clientId, { t: 'call-signal', from: seat.clientId, session: mine.session, signal });
    } else this.error(seat, 'Unknown request about the call');
  }

  private join(seat: CallSeat, message: Extract<CallRequest, { do: 'join' }>): void {
    const { docId, clientId } = seat;
    const { session } = message;
    if (typeof session !== 'string' || !SESSION.test(session) || typeof message.muted !== 'boolean') return this.error(seat, 'join needs a session and whether you are muted');
    const asking = { clientId, session };
    if (!this.allowed(docId)) return this.end(docId, asking, 'off', 'The owner of this file switched calls off');
    const call = this.calls.get(docId) ?? new Map<string, Held>();
    const held = call.get(clientId);
    // Client IDs are seen by everyone in the file: only the same person takes up a place again.
    if (held && held.person !== seat.person) return this.end(docId, asking, 'refused', 'Reload the page to join the call');
    const others = [...call.values()].filter((member) => member.person === seat.person && member !== held);
    if (message.again && others.some((member) => !member.away)) return this.end(docId, asking, 'elsewhere', 'You joined the call in another window');
    if (call.size - others.length - (held ? 1 : 0) >= CALL_MAX) return this.end(docId, asking, 'full', `This call is full: ${CALL_MAX} people at most, because everyone's sound goes straight to everyone else`);
    for (const other of others) {
      this.remove(docId, other);
      this.end(docId, other, 'elsewhere', 'You joined the call in another window');
    }
    if (held?.timer) clearTimeout(held.timer);
    call.set(clientId, { clientId, session, user: seat.ref, muted: message.muted, person: seat.person, timer: null });
    this.calls.set(docId, call);
    this.hub.tellClient(docId, clientId, { t: 'call-joined', session, servers: serversFor(this.options), stunPort: this.options.stunPort });
    this.tell(docId);
  }

  gone(docId: string, clientId: string, lasting: boolean): void {
    this.rates.delete(`${docId} ${clientId}`);
    const member = this.calls.get(docId)?.get(clientId);
    if (!member) return;
    if (lasting) this.remove(docId, member);
    else {
      if (member.timer) clearTimeout(member.timer);
      member.away = true;
      member.timer = setTimeout(() => {
        this.remove(docId, member);
        this.tell(docId);
      }, this.options.awayMs ?? CALL_AWAY_MS);
      member.timer.unref();
    }
    this.tell(docId);
  }

  renamed(seat: CallSeat): void {
    const member = this.calls.get(seat.docId)?.get(seat.clientId);
    if (!member) return;
    member.user = seat.ref;
    this.tell(seat.docId);
  }

  close(): void {
    for (const call of this.calls.values()) for (const member of call.values()) if (member.timer) clearTimeout(member.timer);
    this.calls.clear();
  }
}

export const extensionFor =
  (calls: Calls): ApiExtension =>
  ({ route, docOf, requireUser, HttpError }) => [
    route('PUT', '/api/documents/:id/calls', async (ctx, params) => {
      const { doc, role } = docOf(ctx, params.id as string);
      requireUser(ctx);
      if (role !== 'owner') throw new HttpError(403, 'Only an owner of this file can switch calls on or off');
      const { on } = await ctx.json();
      if (typeof on !== 'boolean') throw new HttpError(400, 'on must be true or false');
      calls.setAllowed(doc.id, on);
      return { on };
    }),
  ];
