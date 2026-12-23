/**
 * Live polls on slides (src/core/slides/polls.ts). What a poll asks is in the
 * document; who chose what is only here, and only while the poll is open.
 *
 * - Opening a poll keeps its question and answers as they are at that moment,
 *   so that nobody's answer changes its meaning when the slide is edited.
 * - Everyone sees the totals as they grow, and their own answer. Whose the
 *   other answers are is told to nobody. (In a small room the totals alone
 *   may give it away, and whoever runs the server can read its database.)
 * - A person has one answer, which they can change until the poll closes.
 *   Whose it is comes from the session or guest token, never from the body.
 * - When it closes, the totals are kept, in the document too (`pollResults`,
 *   for pictures and PDFs), and everyone's answers are deleted. Opened again,
 *   it starts from nothing: who has answered before is not known any more.
 * - Anyone who can open the file can answer, guests too, and also with a link
 *   that opens only the prototype (its slide show): PROTOTYPE_ROUTES has the
 *   route for answering and no other of these.
 *
 * ## Routes
 *
 * - POST /api/documents/:id/polls/:layerId/open    -> {}   (editors; 409 while it is open)
 * - PUT  /api/documents/:id/polls/:layerId/answer  {poll, options: [option IDs]} -> {mine}  (anyone who can open the file; 410 once it closed)
 * - POST /api/documents/:id/polls/:layerId/close   -> {}   (editors)
 * - POST /api/documents/:id/polls/:layerId/reset   -> {}   (editors; an open one goes on, empty)
 *
 * What changed goes out over the live connection as `polls` messages, made
 * for each person, at most every `TELL_MS`: a full room answers at once.
 */
import { EXISTS, POLLS_MAX, canEdit, nodeKey, type PollState, type Role, type ServerMessage } from '../src/collab/protocol.ts';
import { pollOf, type Poll, type PollResults } from '../src/core/document/pollTypes.ts';
import type { ApiExtension, Ctx } from './api.ts';
import { RateLimiter } from './auth.ts';
import { newId, now, type DocRow, type Store } from './store.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS slide_polls (
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  layer_id TEXT NOT NULL,
  -- One opening of the poll.
  id TEXT NOT NULL UNIQUE,
  -- The question and answers as they were then (JSON, Poll).
  poll TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  -- Null while it is open; then the totals (JSON, PollResults).
  results TEXT,
  PRIMARY KEY (doc_id, layer_id)
);
-- Answers to open polls only.
CREATE TABLE IF NOT EXISTS slide_poll_answers (
  poll_id TEXT NOT NULL REFERENCES slide_polls(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL,
  options TEXT NOT NULL,
  PRIMARY KEY (poll_id, person_id)
);
`;

export function setup(store: Store): void {
  store.db.exec(SCHEMA);
}

interface PollRow {
  doc_id: string;
  layer_id: string;
  id: string;
  poll: string;
  results: string | null;
}

/** Answers one person may send in fifteen minutes. */
const ANSWER_LIMIT = 600;
/** The least time between two messages about answers in one file. */
const TELL_MS = 200;

export const extension: ApiExtension = (kit) => {
  const { store, hub, route, HttpError } = kit;
  const answersSent = new RateLimiter(ANSWER_LIMIT, 15 * 60_000);

  const rowOf = (docId: string, layerId: string): PollRow | undefined => store.one<PollRow>(`SELECT * FROM slide_polls WHERE doc_id = ? AND layer_id = ?`, docId, layerId);

  function totalsOf(row: PollRow): PollResults {
    if (row.results !== null) return JSON.parse(row.results) as PollResults;
    const votes: Record<string, number> = Object.fromEntries((JSON.parse(row.poll) as Poll).options.map((option) => [option.id, 0]));
    const answers = store.all<{ options: string }>(`SELECT options FROM slide_poll_answers WHERE poll_id = ?`, row.id);
    for (const answer of answers) for (const id of JSON.parse(answer.options) as string[]) votes[id] = (votes[id] ?? 0) + 1;
    return { layer: row.layer_id, voters: answers.length, votes };
  }
  const answerOf = (row: PollRow, person: string): string[] => {
    const held = row.results === null ? store.one<{ options: string }>(`SELECT options FROM slide_poll_answers WHERE poll_id = ? AND person_id = ?`, row.id, person) : undefined;
    return held ? (JSON.parse(held.options) as string[]) : [];
  };
  /** Polls as each person is told of them: the totals are counted once for all. */
  function tellable(rows: PollRow[]): (person: string) => PollState[] {
    const shared = rows.map((row) => {
      const { voters, votes } = totalsOf(row);
      return { row, state: { layerId: row.layer_id, id: row.id, open: row.results === null, poll: JSON.parse(row.poll) as Poll, voters, votes } };
    });
    return (person) => shared.map(({ row, state }) => ({ ...state, mine: answerOf(row, person) }));
  }

  hub.showWelcomes.push((docId, person, role: Role | null): ServerMessage => ({ t: 'polls', all: true, run: canEdit(role), polls: tellable(store.all<PollRow>(`SELECT * FROM slide_polls WHERE doc_id = ?`, docId))(person) }));

  /** Tells everyone about these polls of a file; one that is no longer there is told as gone. */
  function tell(docId: string, layerIds: Iterable<string>): void {
    const rows: PollRow[] = [];
    const gone: string[] = [];
    for (const layerId of layerIds) {
      const row = rowOf(docId, layerId);
      if (row) rows.push(row);
      else gone.push(layerId);
    }
    const polls = tellable(rows);
    hub.tellShow(docId, (person) => ({ t: 'polls', polls: polls(person), ...(gone.length > 0 ? { gone } : {}) }));
  }
  /** Files with new answers that have not been told, with the polls they are to. */
  const untold = new Map<string, Set<string>>();
  function tellSoon(docId: string, layerId: string): void {
    const held = untold.get(docId);
    if (held) {
      held.add(layerId);
      return;
    }
    const layers = new Set([layerId]);
    untold.set(docId, layers);
    setTimeout(() => {
      untold.delete(docId);
      try {
        tell(docId, layers);
      } catch {
        // The server has stopped meanwhile.
      }
    }, TELL_MS).unref();
  }

  /** The file, for someone who may open and close its polls. */
  function run(ctx: Ctx, id: string): DocRow {
    const { doc, role } = kit.docOf(ctx, id);
    kit.requirePerson(ctx);
    if (!canEdit(role)) throw new HttpError(403, 'Only people who can edit this file can run its polls');
    kit.requireChangeable(doc);
    return doc;
  }
  function pollRow(doc: DocRow, layerId: string): PollRow {
    const row = rowOf(doc.id, layerId);
    if (!row) throw new HttpError(404, 'This poll has not been opened');
    return row;
  }
  const hasLayer = (docId: string, id: string): boolean => store.register(docId, nodeKey(id, EXISTS))?.v === true;

  /** Writes a poll's totals into the document, or takes them out of it. */
  function writeResults(docId: string, layerId: string, results: PollResults | null): void {
    const key = nodeKey(layerId, 'pollResults');
    const held = store.register(docId, key);
    if (!hasLayer(docId, layerId) || (results === null && (held === undefined || held.v === null))) return;
    const { seq, kept } = store.applyRegisters(docId, [{ k: key, v: results, c: store.serverClock(held?.c) }]);
    hub.serverOps(docId, seq, kept);
  }

  return [
    route('POST', '/api/documents/:id/polls/:layerId/open', (ctx, params) => {
      const doc = run(ctx, params.id as string);
      const layerId = params.layerId as string;
      const poll = layerId.length <= 200 && !layerId.includes(':') && hasLayer(doc.id, layerId) ? pollOf(store.register(doc.id, nodeKey(layerId, 'poll'))?.v) : null;
      if (!poll) throw new HttpError(404, 'This poll is not in the file');
      store.tx(() => {
        if (rowOf(doc.id, layerId)?.results === null) throw new HttpError(409, 'This poll is open already');
        store.run(`DELETE FROM slide_polls WHERE doc_id = ? AND layer_id = ?`, doc.id, layerId);
        const others = store.all<PollRow>(`SELECT * FROM slide_polls WHERE doc_id = ? ORDER BY opened_at, rowid`, doc.id);
        // Those whose layer was deleted make room, and then the oldest that are closed: their totals are in the document.
        const spare = [...others.filter((row) => !hasLayer(doc.id, row.layer_id)), ...others.filter((row) => row.results !== null && hasLayer(doc.id, row.layer_id))];
        const over = others.length + 1 - POLLS_MAX;
        if (over > spare.length) throw new HttpError(409, `At most ${POLLS_MAX} polls of a file can be open: close one first`);
        for (const row of spare.slice(0, Math.max(0, over))) store.run(`DELETE FROM slide_polls WHERE id = ?`, row.id);
        store.run(`INSERT INTO slide_polls (doc_id, layer_id, id, poll, opened_at) VALUES (?, ?, ?, ?, ?)`, doc.id, layerId, newId(), JSON.stringify(poll), now());
      });
      tell(doc.id, [layerId]);
      return {};
    }),

    route('PUT', '/api/documents/:id/polls/:layerId/answer', async (ctx, params) => {
      const { doc } = kit.docOf(ctx, params.id as string);
      const person = kit.requirePerson(ctx).id;
      if (!answersSent.allowed(person)) throw new HttpError(429, 'Too many answers: try again later');
      answersSent.hit(person);
      const { poll: opening, options } = await ctx.json();
      if (typeof opening !== 'string' || !Array.isArray(options) || options.length > 6 || !options.every((id): id is string => typeof id === 'string')) throw new HttpError(400, 'options must be the IDs of the chosen answers');
      const layerId = params.layerId as string;
      const mine = store.tx((): string[] => {
        const row = pollRow(doc, layerId);
        // Opened again since they chose: that was an answer to another poll.
        if (row.results !== null || row.id !== opening) throw new HttpError(410, 'This poll has closed');
        const poll = JSON.parse(row.poll) as Poll;
        const chosen = poll.options.map((option) => option.id).filter((id) => options.includes(id));
        if (chosen.length !== options.length) throw new HttpError(400, 'That is not an answer of this poll');
        if (chosen.length > 1 && !poll.multiple) throw new HttpError(400, 'This poll takes one answer');
        if (chosen.length === 0) store.run(`DELETE FROM slide_poll_answers WHERE poll_id = ? AND person_id = ?`, row.id, person);
        else store.run(`INSERT INTO slide_poll_answers (poll_id, person_id, options) VALUES (?, ?, ?) ON CONFLICT (poll_id, person_id) DO UPDATE SET options = excluded.options`, row.id, person, JSON.stringify(chosen));
        return chosen;
      });
      tellSoon(doc.id, layerId);
      return { mine };
    }),

    route('POST', '/api/documents/:id/polls/:layerId/close', (ctx, params) => {
      const doc = run(ctx, params.id as string);
      const layerId = params.layerId as string;
      const results = store.tx((): PollResults | null => {
        const row = pollRow(doc, layerId);
        // Closed by two people at once: once is enough.
        if (row.results !== null) return null;
        const totals = totalsOf(row);
        store.run(`UPDATE slide_polls SET results = ? WHERE id = ?`, JSON.stringify(totals), row.id);
        store.run(`DELETE FROM slide_poll_answers WHERE poll_id = ?`, row.id);
        return totals;
      });
      if (results) {
        writeResults(doc.id, layerId, results);
        tell(doc.id, [layerId]);
      }
      return {};
    }),

    route('POST', '/api/documents/:id/polls/:layerId/reset', (ctx, params) => {
      const doc = run(ctx, params.id as string);
      const layerId = params.layerId as string;
      const row = rowOf(doc.id, layerId);
      if (row?.results === null) store.run(`DELETE FROM slide_poll_answers WHERE poll_id = ?`, row.id);
      else {
        store.run(`DELETE FROM slide_polls WHERE doc_id = ? AND layer_id = ?`, doc.id, layerId);
        writeResults(doc.id, layerId, null);
      }
      tell(doc.id, [layerId]);
      return {};
    }),
  ];
};
