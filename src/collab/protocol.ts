/**
 * Evora collaboration (Phase 8): the contract between the app and the
 * collaboration server. Both import this file — the server directly with
 * Node's type stripping (`server/` imports `../src/collab/protocol.ts`) — so it
 * imports nothing but types and uses only syntax that types can be stripped from (no
 * enums, namespaces or parameter properties).
 *
 * Everything here is free and unlimited: there are no plans, no seat limits
 * and no feature gates anywhere in the protocol.
 *
 * ## How a document is shared
 *
 * A shared document is a set of *registers*, each a key with a JSON value and
 * the clock of the change that set it. Two changes to the same register are
 * resolved by their clocks: the later clock wins, everywhere, whatever order
 * the changes arrive in (last-writer-wins, as Figma does per property). So
 * every copy that has seen the same changes holds the same document, and
 * changes made offline merge when they are sent.
 *
 * Register keys:
 * - `n:<nodeId>:@`       whether the node exists: true, or false once deleted
 * - `n:<nodeId>:<prop>`  one property of a node (its parent and order are properties too)
 * - `t:styles:<id>`, `t:variables:<id>`, `t:variableCollections:<id>`
 *                        a whole entry of one of the document's tables; null once removed
 * - `d:name`, `d:publication`   the document's name and what it publishes
 * - `a:<hash>`           the description of an image (its bytes are an asset on the server)
 *
 * IDs never contain ":", so a key splits unambiguously on its first two colons.
 */
import type { Poll } from '../core/document/pollTypes.ts';

// ------------------------------------------------------------------ clocks

/**
 * A hybrid logical clock written as a string that sorts as the clocks
 * compare: milliseconds and a counter in fixed-width base 36, then the
 * client's ID to break ties. `"0lp3k9z2a.0003.k2x9…"`.
 */
export type Clock = string;

export interface ClockState {
  /** The highest clock this client has made or seen. */
  last: Clock;
  clientId: string;
}

const MS_WIDTH = 9;
const COUNTER_WIDTH = 4;

export function makeClock(ms: number, counter: number, clientId: string): Clock {
  return `${Math.max(0, Math.floor(ms)).toString(36).padStart(MS_WIDTH, '0')}.${counter.toString(36).padStart(COUNTER_WIDTH, '0')}.${clientId}`;
}

export function parseClock(clock: Clock): { ms: number; counter: number; clientId: string } {
  const [ms = '0', counter = '0', ...rest] = clock.split('.');
  return { ms: parseInt(ms, 36) || 0, counter: parseInt(counter, 36) || 0, clientId: rest.join('.') };
}

/** Compares two clocks: negative when `a` is earlier, positive when later, 0 when the same. */
export function compareClocks(a: Clock, b: Clock): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The next clock for a change made now: later than every clock made or seen, and than the wall clock. */
export function tick(state: ClockState, now: number): Clock {
  const last = parseClock(state.last);
  const clock = now > last.ms ? makeClock(now, 0, state.clientId) : makeClock(last.ms, last.counter + 1, state.clientId);
  state.last = clock;
  return clock;
}

/**
 * How far ahead of this device's own clock a clock from elsewhere is believed.
 * A peer (or a server) whose wall clock is far ahead would otherwise drag every
 * later clock made here with it, so that its changes kept winning over newer ones.
 */
export const MAX_CLOCK_SKEW_MS = 60 * 60 * 1000;

/**
 * Takes in a clock from elsewhere, so that the next clock made here is later than it.
 * A clock more than MAX_CLOCK_SKEW_MS ahead of `now` is taken in only up to that limit.
 */
export function observe(state: ClockState, clock: Clock, now: number = Date.now()): void {
  if (compareClocks(clock, state.last) > 0) {
    const seen = parseClock(clock);
    const limit = now + MAX_CLOCK_SKEW_MS;
    if (seen.ms > limit) {
      if (parseClock(state.last).ms < limit) state.last = makeClock(limit, 0, state.clientId);
      return;
    }
    state.last = makeClock(seen.ms, seen.counter, state.clientId);
  }
}

/** A client's ID: 10 letters and digits. */
export function newClientId(random: () => number = Math.random): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 10; i++) out += alphabet[Math.floor(random() * alphabet.length)];
  return out;
}

// ------------------------------------------------------------------ registers

export interface Register {
  /** See the key formats above. */
  k: string;
  /** Any JSON value; null for "removed". */
  v: unknown;
  c: Clock;
  /**
   * For a text's characters and the styles of its parts, sent by a client that merges texts: the clocks of
   * both registers as the change was made from them (see `textBase`). The server keeps the change only if it
   * still holds those; otherwise it answers with what it holds, and the client merges the two and sends again.
   * Left out, the later clock wins as for every other register.
   */
  b?: string;
}

/** The properties that make up a text: changed together, and merged rather than replaced. */
export const TEXT_PROPS = ['characters', 'styleRanges'] as const;

/** The layer whose text a register is part of, or null for any other register. */
export function textNodeOf(key: string): string | null {
  const parsed = parseKey(key);
  return parsed.kind === 'node' && (TEXT_PROPS as readonly string[]).includes(parsed.prop) ? parsed.nodeId : null;
}

/** Which version of a text a change was made from: the clocks of its registers. */
export function textBase(clockOf: (key: string) => Clock | undefined, nodeId: string): string {
  return TEXT_PROPS.map((prop) => clockOf(nodeKey(nodeId, prop)) ?? '').join('|');
}

/** A register as the server keeps it: with the server's sequence number of the change that set it. */
export interface StoredRegister extends Register {
  s: number;
}

/** Whether `incoming` wins over what is held (`held` may be missing). */
export function wins(incoming: Register, held: Register | undefined): boolean {
  return !held || compareClocks(incoming.c, held.c) > 0;
}

export function nodeKey(nodeId: string, prop: string): string {
  return `n:${nodeId}:${prop}`;
}

export const EXISTS = '@';

export type ParsedKey =
  | { kind: 'node'; nodeId: string; prop: string }
  | { kind: 'table'; table: 'styles' | 'variables' | 'variableCollections'; id: string }
  | { kind: 'doc'; field: 'name' | 'publication' }
  | { kind: 'asset'; hash: string }
  | { kind: 'unknown' };

export function parseKey(key: string): ParsedKey {
  const first = key.indexOf(':');
  const kind = key.slice(0, first);
  const rest = key.slice(first + 1);
  if (kind === 'n') {
    const second = rest.indexOf(':');
    if (second > 0) return { kind: 'node', nodeId: rest.slice(0, second), prop: rest.slice(second + 1) };
  } else if (kind === 't') {
    const second = rest.indexOf(':');
    const table = rest.slice(0, second);
    if (table === 'styles' || table === 'variables' || table === 'variableCollections') return { kind: 'table', table, id: rest.slice(second + 1) };
  } else if (kind === 'd') {
    if (rest === 'name' || rest === 'publication') return { kind: 'doc', field: rest };
  } else if (kind === 'a' && rest) return { kind: 'asset', hash: rest };
  return { kind: 'unknown' };
}

// ------------------------------------------------------------------ people and access

/** What someone may do in a workspace or a document. Viewers may comment. */
export type Role = 'owner' | 'editor' | 'viewer';
export const ROLES: readonly Role[] = ['owner', 'editor', 'viewer'];

/** Whether a role may change the document (as opposed to view and comment). */
export function canEdit(role: Role | null): boolean {
  return role === 'owner' || role === 'editor';
}

/** The higher of two roles (owner > editor > viewer > none). */
export function strongerRole(a: Role | null, b: Role | null): Role | null {
  const rank = (role: Role | null): number => (role === 'owner' ? 3 : role === 'editor' ? 2 : role === 'viewer' ? 1 : 0);
  return rank(a) >= rank(b) ? a : b;
}

/** Who can open a document by its link, without being invited: nobody, anyone to view (and comment), anyone to edit. */
export type LinkAccess = 'none' | 'view' | 'edit';

export interface User {
  id: string;
  email: string;
  name: string;
  /** A colour of their own for cursors, selections and avatars, as #rrggbb. */
  color: string;
  createdAt: string;
  /** The key of their profile picture, when they have one (see UserRef). */
  picture?: string;
}

/** Someone without an account who opened a document by its link. */
export interface Guest {
  id: string;
  name: string;
  color: string;
}

export interface UserRef {
  id: string;
  name: string;
  color: string;
  /** The key of their profile picture (GET /api/pictures/<key>); absent without one, and from older servers. */
  picture?: string;
  /** True for a guest without an account. */
  guest?: boolean;
}

export interface Workspace {
  id: string;
  name: string;
  /** The role of the person asking. */
  role: Role;
  memberCount: number;
  createdAt: string;
}

export interface Member {
  user: UserRef & { email: string };
  role: Role;
}

/** An invitation by email to someone who has no account yet: it is taken up when they sign up with that address. */
export interface PendingInvite {
  email: string;
  role: Role;
  createdAt: string;
}

export interface DocInfo {
  id: string;
  name: string;
  workspaceId: string;
  /** The role of the person asking, or null when they cannot open it. */
  role: Role | null;
  linkAccess: LinkAccess;
  owner: UserRef;
  createdAt: string;
  updatedAt: string;
}

// ------------------------------------------------------------------ presence

export interface Presence {
  /** The page being looked at. */
  pageId: string | null;
  /** The pointer, in page coordinates; null when it is off the canvas. */
  cursor: { x: number; y: number } | null;
  /** The IDs of the layers selected. */
  selection: string[];
  /** What is in view: the page point at the top-left of the canvas, and the zoom. */
  viewport: { x: number; y: number; zoom: number; width: number; height: number } | null;
  /** Spotlight: this person asks everyone else to follow them. */
  spotlight?: boolean;
  /** The client this person is following, so a presenter can count followers. */
  following?: string | null;
  /** The client this person asks to spotlight themselves ("Ask to spotlight"). */
  askSpotlight?: string | null;
  /** Cursor chat: the message being typed at the pointer, at most CURSOR_CHAT_MAX characters. */
  chat?: string | null;
}

/** The longest cursor chat message. */
export const CURSOR_CHAT_MAX = 52;

export interface Peer {
  clientId: string;
  user: UserRef;
  role: Role;
  presence: Presence | null;
}

// ------------------------------------------------------------------ comments

export interface Comment {
  id: string;
  threadId: string;
  author: UserRef;
  /** The text, with mentions written as `@[Name](userId)`. */
  body: string;
  mentions: string[];
  createdAt: string;
  editedAt: string | null;
  /** Emoji reactions, with who reacted. Missing from older servers. */
  reactions?: Reaction[];
}

export interface Reaction {
  /** A shortcode from COMMENT_REACTIONS, or an emoji from the list in src/collab/emoji.ts. */
  emoji: string;
  people: UserRef[];
}

/** The first ten emoji a comment can be reacted with, by shortcode; the rest are in src/collab/emoji.ts. A fixed set, so the server never stores arbitrary text here. */
export const COMMENT_REACTIONS: Readonly<Record<string, string>> = {
  '+1': '\u{1F44D}',
  '-1': '\u{1F44E}',
  heart: '\u2764\uFE0F',
  tada: '\u{1F389}',
  eyes: '\u{1F440}',
  fire: '\u{1F525}',
  joy: '\u{1F602}',
  thinking: '\u{1F914}',
  check: '\u2705',
  rocket: '\u{1F680}',
};

export interface Thread {
  id: string;
  docId: string;
  pageId: string;
  /** Where the pin is, in page coordinates, or relative to the node's top-left when `nodeId` is set. */
  x: number;
  y: number;
  /** The layer the comment is attached to, which it follows when the layer moves. */
  nodeId: string | null;
  /**
   * For a comment on an area: its size, right and down from the pin, in page units. Both or neither. An older app shows
   * the pin alone, and an older server drops them.
   */
  width?: number;
  height?: number;
  resolved: boolean;
  createdAt: string;
  comments: Comment[];
}

/** The largest side of a comment's area, in page units. */
export const COMMENT_AREA_MAX = 1_000_000;

/** What someone is told of a shared file's comments: every one, those that mention or answer them, or none. */
export type NotifyLevel = 'all' | 'mentions' | 'none';
export const NOTIFY_LEVELS: readonly NotifyLevel[] = ['all', 'mentions', 'none'];

export interface NotifySetting {
  level: NotifyLevel;
  /** Whether they chose it: until then they get mentions and answers in the app, and only mentions by email. */
  chosen: boolean;
}

export type CommentEvent = { kind: 'thread'; thread: Thread } | { kind: 'deleted'; threadId: string };

/** Finds the mentions in a comment's text: `@[Name](userId)`. */
export function mentionsIn(body: string): string[] {
  const out: string[] = [];
  for (const match of body.matchAll(/@\[[^\]]*\]\(([A-Za-z0-9_-]+)\)/g)) if (match[1] && !out.includes(match[1])) out.push(match[1]);
  return out;
}

export interface Notification {
  id: string;
  /**
   * `review_*`: branch review (server/reviews.ts); `docId` is the branch.
   * `comment`: a comment in a file whose every comment they asked to be told of.
   * `access-*` and `ownership`: sharing (server/sharing.ts): someone asks for access, access given or refused, a file handed over.
   */
  kind: 'mention' | 'reply' | 'comment' | 'invite' | 'shared' | 'review_request' | 'review_approved' | 'review_changes' | 'review_merged' | 'access-request' | 'access-granted' | 'access-denied' | 'ownership';
  docId: string | null;
  threadId: string | null;
  workspaceId: string | null;
  from: UserRef;
  /** A short text to show, e.g. the comment's first words or the document's name. */
  text: string;
  createdAt: string;
  read: boolean;
}

// ------------------------------------------------------------------ the live connection (WebSocket at /ws)

export type ClientMessage =
  /**
   * The first message: which document, and the last server sequence number already held (0 for none). `sent`: the
   * clocks of changes to texts sent before the connection was lost, whose answers never came. `only`: a slide show wants
   * to hear only about the file's polls. It is told `polls` in place of `welcome`, is no one the others see, and may send
   * nothing but `ping`. (A server without polls answers `welcome`.)
   */
  | { t: 'hello'; docId: string; since: number; clientId: string; token?: string; guestToken?: string; sent?: string[]; only?: 'polls' }
  /** Changes made here, with an ID the server acknowledges. */
  | { t: 'ops'; id: string; ops: Register[] }
  | { t: 'presence'; presence: Presence }
  | CallRequest
  | { t: 'ping' };

export type ServerMessage =
  /**
   * The answer to hello: the registers changed since `since` (all of them when `full`), the server's
   * latest sequence number, who you are and may do, and who else is here.
   */
  | { t: 'welcome'; seq: number; full: boolean; registers: StoredRegister[]; you: Peer; peers: Peer[]; doc: DocInfo; arrived?: string[] }
  /** Changes from someone else, already applied on the server. */
  | { t: 'ops'; seq: number; ops: StoredRegister[]; from: string }
  /**
   * Your changes with this ID were kept, up to this sequence number. `stale`: except those to these texts, which someone
   * else had changed since the version yours were made from (`Register.b`); this is what the server holds of them.
   */
  | { t: 'ack'; id: string; seq: number; stale?: StoredRegister[] }
  /** Your changes with this ID were not kept (you may not edit, or they were not valid). */
  | { t: 'rejected'; id: string; reason: string }
  | { t: 'presence'; peer: Peer }
  | { t: 'leave'; clientId: string }
  | { t: 'comment'; event: CommentEvent }
  /**
   * The whiteboard's timer, voting and results (server/board.ts): all three right after `welcome`, later only those that
   * changed. `now` is the server's clock, which the timer counts by. Votes in an open voting are the receiver's own only.
   */
  | { t: 'board'; now: number; timer?: BoardTimer | null; voting?: BoardVoting | null; results?: VotingResult[] }
  /**
   * Polls on slides (server/polls.ts): every poll that was ever opened when `all`, or else those that changed, and the
   * layers whose poll was reset. `run`, with `all`: whether the receiver may open and close them.
   */
  | { t: 'polls'; polls: PollState[]; all?: boolean; run?: boolean; gone?: string[] }
  | CallMessage
  /** What you may do changed; null means you may no longer open the document, and the connection closes. */
  | { t: 'access'; role: Role | null; linkAccess: LinkAccess }
  | { t: 'error'; code: 'unauthorized' | 'forbidden' | 'not-found' | 'bad-request'; message: string }
  | { t: 'pong' };

// ------------------------------------------------------------------ audio calls

/**
 * Calls in a shared file (server/calls.ts, src/collab/call.ts). Sound goes straight between the people (WebRTC, one
 * connection for each pair); the server only says who is in the call and passes on what sets those connections up.
 */

/** The most people in one call: everyone sends their sound to everyone else, so each more costs all of them. */
export const CALL_MAX = 8;
/** The longest description of a connection, and the longest candidate address, that are passed on (in characters). */
export const CALL_DESCRIPTION_MAX = 16_000;
export const CALL_CANDIDATE_MAX = 1000;
/** How long someone whose live connection was lost stays in the call, for it to come back. */
export const CALL_AWAY_MS = 20_000;

/** Someone in the call. A person is in it once, with one of their windows. */
export interface CallMember {
  clientId: string;
  /** This joining of theirs: somebody who joins anew gets new connections. */
  session: string;
  user: UserRef;
  muted: boolean;
  /** Their live connection is lost for the moment. Their sound may well go on. */
  away?: boolean;
}

/** A STUN or TURN server the owner of the Evora server has set, as RTCPeerConnection takes it. */
export interface CallServer {
  urls: string[];
  username?: string;
  credential?: string;
}

/** What two people in a call send each other to connect. `n` tells which offer an answer is to. */
export type CallSignal = { kind: 'offer' | 'answer'; n: number; sdp: string } | { kind: 'candidate'; candidate: string; mid: string | null; line: number | null };

export type CallRequest =
  /** `again`: after the live connection was lost, to go on with the same `session`. */
  | { t: 'call'; do: 'join'; session: string; muted: boolean; again?: boolean }
  | { t: 'call'; do: 'leave' }
  | { t: 'call'; do: 'mute'; muted: boolean }
  | { t: 'call'; do: 'signal'; to: string; session: string; signal: CallSignal };

export type CallMessage =
  /** The file's call: right after `welcome`, and whenever it changes. `on`: whether the file allows calls. */
  | { t: 'call'; on: boolean; members: CallMember[] }
  /** You are in. `stunPort`: the Evora server itself tells devices their outside address on this UDP port. */
  | { t: 'call-joined'; session: string; servers: CallServer[]; stunPort: number | null }
  | { t: 'call-signal'; from: string; session: string; signal: CallSignal }
  /** You are not in the call (any more): you could not join, joined in another window, or calls were switched off. */
  | { t: 'call-ended'; session: string; reason: 'full' | 'off' | 'elsewhere' | 'refused'; message: string };

// ------------------------------------------------------------------ polls on slides

/** The most polls of one file the server keeps, open or closed. */
export const POLLS_MAX = 100;

/** A poll that is open, or was. Who chose what is not in it. */
export interface PollState {
  /** The layer that is the poll. */
  layerId: string;
  /** This opening of it. */
  id: string;
  open: boolean;
  /** What was asked when it was opened: the slide may have been edited since. */
  poll: Poll;
  /** How many people have answered, */
  voters: number;
  /** and how many of them chose each answer. */
  votes: Record<string, number>;
  /** What the person this is sent to chose. Always empty once it has closed. */
  mine: string[];
}

// ------------------------------------------------------------------ the whiteboard's timer and voting

/**
 * A countdown everyone in the file sees. Times are milliseconds on the
 * server's clock (on the device's own, for a file that is not shared).
 */
export interface BoardTimer {
  /** When it runs out, while it runs; null while it is paused. */
  endsAt: number | null;
  /** What was left when it was paused; 0 while it runs. */
  left: number;
  /** How long it was set for, with the minutes added since. */
  total: number;
}

export type TimerCommand = { action: 'start'; ms: number } | { action: 'pause' } | { action: 'resume' } | { action: 'add' } | { action: 'stop' };

export const TIMER_MIN_MS = 1000;
export const TIMER_MAX_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60_000;
/** How long a timer that ran out is still shown (and can still be given another minute). */
export const TIMER_DONE_MS = 60_000;

/** The timer as there is one at `now`: none once it ran out a while ago. */
export function timerAt(timer: BoardTimer | null, now: number): BoardTimer | null {
  return timer && timer.endsAt !== null && now - timer.endsAt >= TIMER_DONE_MS ? null : timer;
}

/** The time left, never less than 0. */
export function timerLeft(timer: BoardTimer, now: number): number {
  return Math.max(0, timer.endsAt === null ? timer.left : timer.endsAt - now);
}

/** The timer after a command. Commands sent twice, or that no longer fit (pausing one that ran out), leave it as it is. */
export function timerAfter(current: BoardTimer | null, command: TimerCommand, now: number): BoardTimer | null {
  const timer = timerAt(current, now);
  if (command.action === 'start') {
    const ms = Math.min(TIMER_MAX_MS, Math.max(TIMER_MIN_MS, Math.round(command.ms)));
    return { endsAt: now + ms, left: 0, total: ms };
  }
  if (!timer || command.action === 'stop') return null;
  const left = timerLeft(timer, now);
  if (command.action === 'pause') return timer.endsAt === null || left === 0 ? timer : { ...timer, endsAt: null, left };
  if (command.action === 'resume') return timer.endsAt !== null ? timer : { ...timer, endsAt: now + left, left: 0 };
  const added = Math.min(MINUTE_MS, TIMER_MAX_MS - left);
  const total = left === 0 ? added : timer.total + added;
  return timer.endsAt === null ? { ...timer, left: left + added, total } : { endsAt: now + left + added, left: 0, total };
}

/** Votes by layer ID. */
export type VoteCounts = Record<string, number>;

/** A voting that is open. What others voted for is not in it: it is known once the voting ends. */
export interface BoardVoting {
  id: string;
  title: string;
  /** How many votes each person has. They may put several on one layer. */
  perPerson: number;
  /** The name of who started it. */
  startedBy: string;
  startedAt: string;
  /** The votes of the person this is sent to. */
  mine: VoteCounts;
}

/** A voting that has ended: totals only, most votes first. Who voted for what is not kept. */
export interface VotingResult {
  id: string;
  title: string;
  perPerson: number;
  startedBy: string;
  startedAt: string;
  endedAt: string;
  /** How many people voted. */
  voters: number;
  /** `name` is what the layer was called when the voting ended, for one that is deleted later. */
  layers: { id: string; name: string; votes: number }[];
}

/** The answer to votes: what is kept, and what could not be. */
export interface VoteAnswer {
  mine: VoteCounts;
  /** Layers the server does not have (deleted, or not received yet). */
  missing: string[];
  /** Layers that got fewer votes than asked for, because no more were left. */
  over: string[];
}

export const VOTES_MAX = 50;
export const VOTING_TITLE_MAX = 120;
/** How many ended votings a file keeps. */
export const RESULTS_MAX = 50;

export function votesUsed(votes: VoteCounts): number {
  return Object.values(votes).reduce((sum, count) => sum + count, 0);
}

/**
 * One person's votes after they set the counts in `wanted`: votes taken back
 * first, then those added, up to `perPerson` altogether. Votes are added only
 * to layers that exist; from one that is gone they can still be taken back.
 */
export function castVotes(mine: VoteCounts, wanted: VoteCounts, perPerson: number, exists: (id: string) => boolean): VoteAnswer {
  const next: VoteCounts = Object.assign(Object.create(null) as VoteCounts, mine);
  const missing: string[] = [];
  const over: string[] = [];
  const entries = Object.entries(wanted);
  for (const [id, count] of entries) {
    if (count >= (next[id] ?? 0)) continue;
    if (count > 0) next[id] = count;
    else delete next[id];
  }
  let left = perPerson - votesUsed(next);
  for (const [id, count] of entries) {
    const more = count - (next[id] ?? 0);
    if (more <= 0) continue;
    if (!exists(id)) {
      missing.push(id);
      continue;
    }
    const given = Math.min(more, Math.max(0, left));
    if (given < more) over.push(id);
    if (given > 0) next[id] = (next[id] ?? 0) + given;
    left -= given;
  }
  return { mine: { ...next }, missing, over };
}

/** Totals over everyone's votes, most first; layers with as many votes in the order of their names. */
export function tallyVotes(votes: Iterable<VoteCounts>, nameOf: (id: string) => string): VotingResult['layers'] {
  const totals = new Map<string, number>();
  for (const person of votes) for (const [id, count] of Object.entries(person)) totals.set(id, (totals.get(id) ?? 0) + count);
  return [...totals].map(([id, count]) => ({ id, name: nameOf(id), votes: count })).sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// ------------------------------------------------------------------ the HTTP API (JSON under /api)

/**
 * Requests carry `Authorization: Bearer <token>` (a session from signing up or
 * in) or, for someone without an account, `X-Evora-Guest: <guestToken>`.
 * Errors answer with a status and `{ error: string }`. The routes of the
 * whiteboard's timer and voting are described in server/board.ts.
 *
 * - POST   /api/auth/signup            {email, name, password}       -> AuthResult (201); a pending invite for that email is taken up
 * - POST   /api/auth/login             {email, password}             -> AuthResult
 * - POST   /api/auth/logout                                          -> {}
 * - POST   /api/guests                 {name}                        -> GuestResult
 * - GET    /api/me                                                   -> {user, workspaces}
 * - PATCH  /api/me                     {name?, password?, color?}    -> User
 * - PUT    /api/me/picture             PNG, JPEG or WebP bytes       -> User
 * - DELETE /api/me/picture                                           -> User
 * - GET    /api/pictures/:key                                        -> the picture
 * - GET    /api/workspaces                                           -> Workspace[]
 * - POST   /api/workspaces             {name}                        -> Workspace (201)
 * - PATCH  /api/workspaces/:id         {name}                        -> Workspace          (owner)
 * - DELETE /api/workspaces/:id                                       -> {}                 (owner)
 * - GET    /api/workspaces/:id/members                               -> {members, pending}
 * - POST   /api/workspaces/:id/members {email, role}                 -> {members, pending} (owner, editor; an editor cannot make owners)
 * - PATCH  /api/workspaces/:id/members/:userId {role}               -> {members, pending} (owner)
 * - DELETE /api/workspaces/:id/members/:userId                      -> {}                 (owner, or oneself to leave)
 * - POST   /api/workspaces/:id/invites {role}                        -> {token}            (an invite link: /#/invite/<token>)
 * - GET    /api/invites/:token                                       -> {workspace: {id, name}, role, from: UserRef}
 * - POST   /api/invites/:token/accept                                -> Workspace
 * - GET    /api/workspaces/:id/documents                             -> (DocInfo & {mainId, branches})[]  (a branch is listed with its main file, not on its own)
 * - GET    /api/shared                                               -> (DocInfo & {mainId, branches})[]  (documents shared with me directly; branches likewise)
 * - POST   /api/documents              {workspaceId, name, registers?} -> DocInfo (201)   (registers: the starting content, e.g. a local file)
 * - GET    /api/documents/:id                                        -> DocInfo            (410 "This file is in the trash" to someone who could open it before)
 * - PATCH  /api/documents/:id          {name?, linkAccess?}          -> DocInfo            (owner, editor)
 * - DELETE /api/documents/:id                                        -> {}                 (owner; moves it to its workspace's trash, as POST /api/documents/:id/trash)
 * - GET    /api/documents/:id/members                                -> {members, pending}
 * - POST   /api/documents/:id/members  {email, role}                 -> {members, pending} (owner, editor)
 * - PATCH  /api/documents/:id/members/:userId {role}                -> {members, pending}
 * - DELETE /api/documents/:id/members/:userId                       -> {}
 * - GET    /api/documents/:id/registers                              -> {seq, registers}   (the whole document, for a snapshot)
 * - PUT    /api/documents/:id/assets/:hash  (raw bytes, Content-Type) -> {}              (editors)
 * - GET    /api/documents/:id/assets/:hash                           -> the bytes
 * - GET    /api/documents/:id/threads                                -> Thread[]
 * - POST   /api/documents/:id/threads  {pageId, x, y, nodeId, width?, height?, body} -> Thread (201) (anyone who can open it, guests included)
 *                                      Both take ?start=<frame ID>, as /registers does, for someone who may open only the prototype.
 * - GET    /api/documents/:id/notify                                 -> NotifySetting
 * - PUT    /api/documents/:id/notify   {level}                       -> NotifySetting
 * - POST   /api/threads/:id/comments   {body}                        -> Thread
 * - PATCH  /api/threads/:id            {resolved?, x?, y?, nodeId?, width?, height?} -> Thread (width and height null: a pin again)
 * - DELETE /api/threads/:id                                          -> {}                 (its author, or an owner/editor)
 * - PATCH  /api/comments/:id           {body}                        -> Thread             (its author)
 * - DELETE /api/comments/:id                                         -> Thread | {}        (its author; the last one removes the thread)
 * - GET    /api/notifications                                        -> Notification[]
 * - POST   /api/notifications/read     {ids}                         -> {}
 * - GET    /api/health                                               -> {ok: true, version}
 *
 * Signing in and up with Google (added later; on only when the server has a Google OAuth client):
 * - GET    /api/auth/providers                                       -> AuthProviders
 * - GET    /api/auth/google/start?origin=<app origin>&mode=login|signup&invite=<invite token?>
 *                                                                    -> 302 to Google's consent page
 * - GET    /api/auth/google/callback?code&state                      -> 302 to <origin>/#/auth/google?ticket=<one-time ticket>
 *                                                                       or <origin>/#/auth/google?error=<message>
 * - POST   /api/auth/google/redeem     {ticket}                      -> AuthResult (the ticket works once, for two minutes)
 */
export interface AuthResult {
  token: string;
  user: User;
}

/** The other ways of signing in that the server offers. */
export interface AuthProviders {
  google: boolean;
  /** Whether a forgotten password can be set anew with a link by email (absent from older servers). */
  resetByEmail?: boolean;
}

/** Where the app's Google sign-in comes back to, with `?ticket=` or `?error=`. */
export const GOOGLE_RETURN_ROUTE = '#/auth/google';

export interface GuestResult {
  guestToken: string;
  guest: Guest;
}

/** Where the HTTP API and the live connection are, relative to the page: the same origin. */
export const API_BASE = '/api';
export const SOCKET_PATH = '/ws';

/**
 * The close codes of the live connection when the server ends it itself
 * (added with the server). Each follows an `error` message, or, for
 * `forbidden` after a change of access, an `access` message with role null.
 * A client should not reconnect after these until something changes: signing
 * in again, being given access, or (for `replaced`) its other connection with
 * the same client ID closing. 1001 means the server is stopping: reconnect.
 */
export const SOCKET_CLOSE = { badRequest: 4400, unauthorized: 4401, forbidden: 4403, notFound: 4404, replaced: 4409 } as const;

/** The default port of the collaboration server. */
export const DEFAULT_SERVER_PORT = 8787;

/** Colours given to people in turn, for cursors and avatars: bright enough on a dark and a light canvas. */
export const PEOPLE_COLORS: readonly string[] = ['#f24e1e', '#0d99ff', '#14ae5c', '#9747ff', '#ff24bd', '#ffa629', '#00b5ce', '#e5484d', '#7b61ff', '#2fd27f'];
