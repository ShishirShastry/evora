/**
 * The whiteboard's timer and voting. Both live here rather than in the
 * document's registers: the timer counts by one clock (this server's), and
 * everyone's votes would otherwise be in everyone's copy of the file while the
 * voting is still open. So they are no undo step, never change the design, are
 * not in exported files, and a copy or branch of a file starts without them.
 *
 * - While a voting is open, each person is sent their own votes only, and
 *   nobody is told that someone else voted. They are secret from the people in
 *   the file, not from whoever runs the server and can read its database.
 * - When it ends, the totals are kept and everyone's own votes are deleted.
 * - Anyone who can comment can vote, guests too. Whose votes they are comes
 *   from the session or guest token, never from the request's body, and the
 *   limit is checked here, in the same transaction as the votes are kept.
 *
 * ## Routes
 *
 * - POST   /api/documents/:id/board/timer                {action: 'start', ms} | {action: 'pause'|'resume'|'add'|'stop'} -> {} (editors)
 * - POST   /api/documents/:id/board/votings              {title, perPerson} -> {id} (201)   (editors; 409 while one is open)
 * - PUT    /api/documents/:id/board/votings/:votingId/votes  {votes: {layerId: count}} -> VoteAnswer (anyone who can comment; 410 once it ended)
 * - POST   /api/documents/:id/board/votings/:votingId/end    -> {}                          (editors)
 * - DELETE /api/documents/:id/board/votings/:votingId        -> {}                          (editors)
 *
 * Votes are sent as the number wanted on a layer, not as one more or one
 * less, so sending them again (after a lost connection) changes nothing.
 * What changed goes out over the live connection as `board` messages.
 */
import {
  EXISTS,
  RESULTS_MAX,
  TIMER_MAX_MS,
  TIMER_MIN_MS,
  VOTES_MAX,
  VOTING_TITLE_MAX,
  canEdit,
  castVotes,
  nodeKey,
  tallyVotes,
  timerAfter,
  timerAt,
  type BoardTimer,
  type BoardVoting,
  type ServerMessage,
  type TimerCommand,
  type VoteAnswer,
  type VoteCounts,
  type VotingResult,
} from '../src/collab/protocol.ts';
import type { ApiExtension, Ctx } from './api.ts';
import { RateLimiter } from './auth.ts';
import { newId, now, type DocRow, type Store } from './store.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS board_timers (
  doc_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  timer TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS board_votings (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  per_person INTEGER NOT NULL,
  started_by TEXT NOT NULL,
  started_at TEXT NOT NULL,
  -- Null while it is open; then how many voted, and the totals (JSON, VotingResult.layers).
  ended_at TEXT,
  voters INTEGER,
  totals TEXT
);
CREATE INDEX IF NOT EXISTS board_votings_doc ON board_votings(doc_id, ended_at);
-- Votes in open votings only.
CREATE TABLE IF NOT EXISTS board_votes (
  voting_id TEXT NOT NULL REFERENCES board_votings(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  votes INTEGER NOT NULL,
  PRIMARY KEY (voting_id, person_id, node_id)
);
`;

export function setup(store: Store): void {
  store.db.exec(SCHEMA);
}

interface VotingRow {
  id: string;
  doc_id: string;
  title: string;
  per_person: number;
  started_by: string;
  started_at: string;
  ended_at: string | null;
  voters: number | null;
  totals: string | null;
}

/** Requests with votes one person may make in fifteen minutes. */
const VOTE_LIMIT = 3000;

export const extension: ApiExtension = (kit) => {
  const { store, hub, route, HttpError } = kit;
  const votesSent = new RateLimiter(VOTE_LIMIT, 15 * 60_000);

  const timerOf = (docId: string): BoardTimer | null => {
    const row = store.one<{ timer: string }>(`SELECT timer FROM board_timers WHERE doc_id = ?`, docId);
    return timerAt(row ? (JSON.parse(row.timer) as BoardTimer) : null, Date.now());
  };
  const votesOf = (votingId: string, person: string): VoteCounts =>
    Object.fromEntries(store.all<{ node_id: string; votes: number }>(`SELECT node_id, votes FROM board_votes WHERE voting_id = ? AND person_id = ?`, votingId, person).map((row) => [row.node_id, Number(row.votes)]));
  const openRow = (docId: string): VotingRow | undefined => store.one<VotingRow>(`SELECT * FROM board_votings WHERE doc_id = ? AND ended_at IS NULL`, docId);
  const votingFor = (row: VotingRow | undefined, person: string): BoardVoting | null =>
    row ? { id: row.id, title: row.title, perPerson: Number(row.per_person), startedBy: row.started_by, startedAt: row.started_at, mine: votesOf(row.id, person) } : null;
  const resultsOf = (docId: string): VotingResult[] =>
    store.all<VotingRow>(`SELECT * FROM board_votings WHERE doc_id = ? AND ended_at IS NOT NULL ORDER BY ended_at DESC, rowid DESC`, docId).map((row) => ({
      id: row.id,
      title: row.title,
      perPerson: Number(row.per_person),
      startedBy: row.started_by,
      startedAt: row.started_at,
      endedAt: row.ended_at as string,
      voters: Number(row.voters),
      layers: JSON.parse(row.totals ?? '[]') as VotingResult['layers'],
    }));

  hub.welcomes.push((docId, person): ServerMessage => ({ t: 'board', now: Date.now(), timer: timerOf(docId), voting: votingFor(openRow(docId), person), results: resultsOf(docId) }));

  const tellVoting = (docId: string, only?: string): void => {
    const row = openRow(docId);
    hub.tellEach(docId, (person) => ({ t: 'board', now: Date.now(), voting: votingFor(row, person) }), only);
  };
  /** The voting open now and the results, in one message, so that nobody sees the one without the other. */
  const tellResults = (docId: string): void => {
    const row = openRow(docId);
    const results = resultsOf(docId);
    hub.tellEach(docId, (person) => ({ t: 'board', now: Date.now(), voting: votingFor(row, person), results }));
  };

  /** The file, for someone who may run its timer and votings. */
  function run(ctx: Ctx, id: string): DocRow {
    const { doc, role } = kit.docOf(ctx, id);
    kit.requirePerson(ctx);
    if (!canEdit(role)) throw new HttpError(403, 'Only people who can edit this file can run its timer and votings');
    kit.requireChangeable(doc);
    return doc;
  }
  function votingRow(doc: DocRow, id: string): VotingRow {
    const row = store.one<VotingRow>(`SELECT * FROM board_votings WHERE id = ? AND doc_id = ?`, id, doc.id);
    if (!row) throw new HttpError(404, 'This voting no longer exists');
    return row;
  }
  function command(body: Record<string, unknown>): TimerCommand {
    const { action, ms } = body;
    if (action === 'pause' || action === 'resume' || action === 'add' || action === 'stop') return { action };
    if (action !== 'start') throw new HttpError(400, 'action must be start, pause, resume, add or stop');
    if (typeof ms !== 'number' || !(ms >= TIMER_MIN_MS && ms <= TIMER_MAX_MS)) throw new HttpError(400, 'A timer runs for at least a second and at most a day');
    return { action, ms };
  }
  function votesIn(body: Record<string, unknown>): VoteCounts {
    const { votes } = body;
    const entries = votes && typeof votes === 'object' && !Array.isArray(votes) ? Object.entries(votes) : null;
    // Taking back all votes and putting them elsewhere names at most twice as many layers as there are votes.
    if (!entries || entries.length > VOTES_MAX * 2) throw new HttpError(400, 'votes must be the number of votes by layer');
    for (const [id, count] of entries)
      if (!id || id.length > 200 || id.includes(':') || !Number.isInteger(count) || (count as number) < 0 || (count as number) > VOTES_MAX) throw new HttpError(400, 'votes must be the number of votes by layer');
    return Object.fromEntries(entries) as VoteCounts;
  }
  /** Whether the file has this layer (a page is not one: its `type` says so). */
  const hasLayer = (docId: string, id: string): boolean => store.register(docId, nodeKey(id, EXISTS))?.v === true && store.register(docId, nodeKey(id, 'type'))?.v !== 'PAGE';

  return [
    route('POST', '/api/documents/:id/board/timer', async (ctx, params) => {
      const doc = run(ctx, params.id as string);
      const timer = timerAfter(timerOf(doc.id), command(await ctx.json()), Date.now());
      if (timer) store.run(`INSERT INTO board_timers (doc_id, timer) VALUES (?, ?) ON CONFLICT (doc_id) DO UPDATE SET timer = excluded.timer`, doc.id, JSON.stringify(timer));
      else store.run(`DELETE FROM board_timers WHERE doc_id = ?`, doc.id);
      hub.tellEach(doc.id, () => ({ t: 'board', now: Date.now(), timer }));
      return {};
    }),

    route('POST', '/api/documents/:id/board/votings', async (ctx, params) => {
      const doc = run(ctx, params.id as string);
      const body = await ctx.json();
      const title = kit.text(body, 'title', VOTING_TITLE_MAX);
      const { perPerson } = body;
      if (typeof perPerson !== 'number' || !Number.isInteger(perPerson) || perPerson < 1 || perPerson > VOTES_MAX) throw new HttpError(400, `Each person can have 1 to ${VOTES_MAX} votes`);
      const id = newId();
      store.tx(() => {
        if (openRow(doc.id)) throw new HttpError(409, 'A voting is open already: end it first');
        const held = store.one<{ n: number }>(`SELECT count(*) AS n FROM board_votings WHERE doc_id = ?`, doc.id);
        if (Number(held?.n) >= RESULTS_MAX) throw new HttpError(409, `A file keeps ${RESULTS_MAX} results: delete one first`);
        const name = ctx.who.kind === 'user' ? ctx.who.user.name : ctx.who.kind === 'guest' ? ctx.who.guest.name : '';
        store.run(`INSERT INTO board_votings (id, doc_id, title, per_person, started_by, started_at) VALUES (?, ?, ?, ?, ?, ?)`, id, doc.id, title, perPerson, name, now());
      });
      tellVoting(doc.id);
      return new kit.Reply(201, { id });
    }),

    route('PUT', '/api/documents/:id/board/votings/:votingId/votes', async (ctx, params) => {
      const { doc } = kit.docOf(ctx, params.id as string);
      const person = kit.requirePerson(ctx).id;
      if (!votesSent.allowed(person)) throw new HttpError(429, 'Too many votes: try again later');
      votesSent.hit(person);
      const wanted = votesIn(await ctx.json());
      const answer = store.tx((): VoteAnswer => {
        const voting = votingRow(doc, params.votingId as string);
        if (voting.ended_at !== null) throw new HttpError(410, 'This voting has ended');
        const result = castVotes(votesOf(voting.id, person), wanted, Number(voting.per_person), (id) => hasLayer(doc.id, id));
        store.run(`DELETE FROM board_votes WHERE voting_id = ? AND person_id = ?`, voting.id, person);
        for (const [id, votes] of Object.entries(result.mine)) store.run(`INSERT INTO board_votes (voting_id, person_id, node_id, votes) VALUES (?, ?, ?, ?)`, voting.id, person, id, votes);
        return result;
      });
      tellVoting(doc.id, person);
      return answer;
    }),

    route('POST', '/api/documents/:id/board/votings/:votingId/end', (ctx, params) => {
      const doc = run(ctx, params.id as string);
      const ended = store.tx((): boolean => {
        const voting = votingRow(doc, params.votingId as string);
        // Ended by two people at once: once is enough.
        if (voting.ended_at !== null) return false;
        const people = new Map<string, VoteCounts>();
        for (const row of store.all<{ person_id: string; node_id: string; votes: number }>(`SELECT person_id, node_id, votes FROM board_votes WHERE voting_id = ?`, voting.id))
          people.set(row.person_id, { ...people.get(row.person_id), [row.node_id]: Number(row.votes) });
        const totals = tallyVotes(people.values(), (id) => {
          const name = store.register(doc.id, nodeKey(id, 'name'))?.v;
          return typeof name === 'string' ? name.slice(0, 200) : '';
        });
        store.run(`UPDATE board_votings SET ended_at = ?, voters = ?, totals = ? WHERE id = ?`, now(), people.size, JSON.stringify(totals), voting.id);
        store.run(`DELETE FROM board_votes WHERE voting_id = ?`, voting.id);
        return true;
      });
      if (ended) tellResults(doc.id);
      return {};
    }),

    route('DELETE', '/api/documents/:id/board/votings/:votingId', (ctx, params) => {
      const doc = run(ctx, params.id as string);
      store.run(`DELETE FROM board_votings WHERE id = ?`, votingRow(doc, params.votingId as string).id);
      tellResults(doc.id);
      return {};
    }),
  ];
};
