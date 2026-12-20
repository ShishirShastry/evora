/**
 * Branch review (1.3), like Figma's: the author of a branch asks chosen people
 * to review it, with a note; each reviewer approves it or requests changes,
 * with a comment; the branch shows where the review stands; merging a branch
 * that is in review needs an approval, or the main file's owner overriding it.
 * Built on the API through its extension hook, beside server/versions.ts.
 *
 * ## Status
 *
 * - `draft`              nobody has been asked (or the request was withdrawn)
 * - `in_review`          asked, no decision yet
 * - `approved`           at least one reviewer approved and none asks for changes
 * - `changes_requested`  a reviewer's latest decision asks for changes
 *
 * Asking again (after changes, say) sets every reviewer back to waiting.
 * A draft or approved branch merges as before; one in review or with changes
 * requested is refused (409) unless the owner of the main file merges with
 * `override: true`. Review is optional, as in Figma: a branch nobody was
 * asked to review merges as it always did.
 *
 * ## Routes (the `:id` is the branch's)
 *
 * - GET    /api/documents/:id/review             -> ReviewInfo                        (anyone who can open the branch)
 * - POST   /api/documents/:id/review             {reviewers: userId[], note?, actionId?} -> ReviewInfo   (editors of the branch; an account)
 * - DELETE /api/documents/:id/review             -> ReviewInfo                        (who asked, or an editor of main)
 * - POST   /api/documents/:id/review/decision    {decision: 'approve'|'changes', comment?, actionId?} -> ReviewInfo (a requested reviewer)
 * - GET    /api/documents/:id/review/candidates  -> UserRef[]                         (an account that can open the branch)
 *
 * `actionId` (8–64 URL-safe characters, made by the app) makes a request or a
 * decision sent again (the app's offline queue resends what it could not
 * send) happen once.
 *
 * Notifications: each reviewer asked (`review_request`), and the author (who
 * asked, and who made the branch) of each decision (`review_approved`,
 * `review_changes`) and of a merge by someone else (`review_merged`).
 * Webhooks: BRANCH_REVIEW on the main file (and the branch), for every request,
 * decision, withdrawal and merge (server/webhooks.ts).
 */
import { canEdit, type UserRef } from '../src/collab/protocol.ts';
import type { ApiExtension, Ctx } from './api.ts';
import { excerpt, newId, now, type DocRow, type Store } from './store.ts';

export type ReviewStatus = 'draft' | 'in_review' | 'approved' | 'changes_requested';
export type ReviewerState = 'pending' | 'approved' | 'changes_requested';
export type ReviewAction = 'requested' | 'approved' | 'changes_requested' | 'withdrawn' | 'merged';

export interface ReviewerInfo {
  user: UserRef;
  state: ReviewerState;
  comment: string;
  /** When they last decided; null while waiting. */
  decidedAt: string | null;
  /** The branch had changed since they approved (its sequence number is past the one they saw). */
  changedSince: boolean;
}

export interface ReviewEvent {
  id: string;
  action: ReviewAction;
  by: UserRef;
  text: string;
  createdAt: string;
}

export interface ReviewInfo {
  branchId: string;
  status: ReviewStatus;
  note: string;
  requestedBy: UserRef | null;
  requestedAt: string | null;
  reviewers: ReviewerInfo[];
  /** Newest last. */
  events: ReviewEvent[];
  /** What the person asking may do. */
  you: { reviewer: boolean; canRequest: boolean; canWithdraw: boolean; canOverride: boolean };
  /** Whether merging is held back by the review (in review or changes requested). */
  mergeBlocked: boolean;
}

/** Limits. */
export const MAX_REVIEWERS = 20;
export const MAX_NOTE = 2000;
export const MAX_COMMENT = 5000;
const ACTION_ID = /^[A-Za-z0-9_-]{8,64}$/;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS branch_reviews (
  doc_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  active INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  requested_by TEXT,
  requested_at TEXT
);
CREATE TABLE IF NOT EXISTS branch_reviewers (
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'pending',
  comment TEXT NOT NULL DEFAULT '',
  seq INTEGER NOT NULL DEFAULT 0,
  decided_at TEXT,
  PRIMARY KEY (doc_id, user_id)
);
CREATE TABLE IF NOT EXISTS branch_review_events (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  action_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS branch_review_events_doc ON branch_review_events(doc_id);
CREATE UNIQUE INDEX IF NOT EXISTS branch_review_events_action ON branch_review_events(doc_id, actor_id, action_id) WHERE action_id IS NOT NULL;
`;

interface ReviewRow {
  doc_id: string;
  active: number;
  note: string;
  requested_by: string | null;
  requested_at: string | null;
}

interface ReviewerRow {
  user_id: string;
  state: ReviewerState;
  comment: string;
  seq: number;
  decided_at: string | null;
}

export function setup(store: Store): void {
  store.db.exec(SCHEMA);
}

/** The branch row of a document, as server/versions.ts keeps it (read here so the two files do not import each other). */
function branchOf(store: Store, docId: string): { main_id: string; status: string; created_by: string } | undefined {
  return store.one(`SELECT main_id, status, created_by FROM branches WHERE doc_id = ?`, docId);
}

function reviewersOf(store: Store, docId: string): ReviewerRow[] {
  return store.all<ReviewerRow>(`SELECT user_id, state, comment, seq, decided_at FROM branch_reviewers WHERE doc_id = ? ORDER BY rowid`, docId);
}

/** Where the review of a branch stands, from its reviewers' latest decisions. */
export function statusFrom(active: boolean, states: readonly ReviewerState[]): ReviewStatus {
  if (!active) return 'draft';
  if (states.includes('changes_requested')) return 'changes_requested';
  if (states.includes('approved')) return 'approved';
  return 'in_review';
}

/** The review status of a branch (`draft` for any document nobody was asked to review). */
export function reviewStatusOf(store: Store, docId: string): ReviewStatus {
  const row = store.one<{ active: number }>(`SELECT active FROM branch_reviews WHERE doc_id = ?`, docId);
  return statusFrom(row?.active === 1, row?.active === 1 ? reviewersOf(store, docId).map((r) => r.state) : []);
}

/** Whether a branch's review holds a merge back: it is in review, or changes were requested. */
export function reviewBlocksMerge(store: Store, docId: string): boolean {
  const status = reviewStatusOf(store, docId);
  return status === 'in_review' || status === 'changes_requested';
}

/** Why a merge is refused by the review, or null when it may go ahead (`override` by an owner of main goes past it). */
export function mergeRefusal(store: Store, branchId: string, mainRole: string | null, override: boolean): string | null {
  if (!reviewBlocksMerge(store, branchId)) return null;
  if (override && mainRole === 'owner') return null;
  const status = reviewStatusOf(store, branchId);
  return status === 'changes_requested'
    ? 'Changes were requested in the review of this branch: ask for a review again, or the owner of the main file can merge it anyway'
    : 'This branch is waiting for its review: it can be merged once approved, or the owner of the main file can merge it anyway';
}

/** Records a merge in the review's history, tells the author, and fires the webhook. Called by the merge route. */
export function recordMerge(store: Store, branchId: string, mainId: string, userId: string, overridden: boolean): void {
  const status = reviewStatusOf(store, branchId);
  const review = store.one<ReviewRow>(`SELECT * FROM branch_reviews WHERE doc_id = ?`, branchId);
  if (!review && !overridden) return;
  const text = overridden ? `Merged by the owner without approval (review was ${status.replace('_', ' ')})` : '';
  addEvent(store, branchId, 'merged', userId, text, null);
  const branch = store.docById(branchId);
  const told = new Set<string>();
  for (const id of [review?.requested_by, branchOf(store, branchId)?.created_by]) {
    if (!id || id === userId || told.has(id) || !branch || store.roleOfPerson(branch, id, false) === null) continue;
    told.add(id);
    store.notify(id, 'review_merged', { id: userId, guest: false }, branch.name, { docId: branchId, workspaceId: branch.workspace_id });
  }
  store.emit({ type: 'review', docId: branchId, mainId, action: 'merged', status, actorId: userId, text, reviewers: reviewersOf(store, branchId).map((r) => r.user_id) });
}

function addEvent(store: Store, docId: string, action: ReviewAction, actorId: string, text: string, actionId: string | null): void {
  store.run(`INSERT INTO branch_review_events (id, doc_id, action, actor_id, text, action_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, newId(), docId, action, actorId, text, actionId, now());
}

export const extension: ApiExtension = (kit) => {
  const { store, route, HttpError, docOf, requireUser } = kit;

  /** A branch the person can open, with its main file. */
  function branchFor(ctx: Ctx, id: string): { doc: DocRow; role: ReturnType<Store['roleOn']>; main: DocRow; row: NonNullable<ReturnType<typeof branchOf>> } {
    const { doc, role } = docOf(ctx, id);
    const row = branchOf(store, doc.id);
    if (!row) throw new HttpError(404, 'This file is not a branch');
    const main = store.docById(row.main_id);
    if (!main) throw new HttpError(410, 'The main file of this branch has been deleted');
    return { doc, role, main, row };
  }

  function requireOpen(row: { status: string }): void {
    if (row.status === 'merged') throw new HttpError(409, 'This branch has already been merged');
    if (row.status === 'archived') throw new HttpError(409, 'This branch is archived; restore it to review it');
  }

  function actionIdOf(body: Record<string, unknown>): string | null {
    const value = body.actionId;
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string' || !ACTION_ID.test(value)) throw new HttpError(400, 'actionId must be 8 to 64 letters, digits, - or _');
    return value;
  }

  function textOf(body: Record<string, unknown>, key: string, max: number): string {
    const value = body[key];
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') throw new HttpError(400, `${key} must be text`);
    if (value.length > max) throw new HttpError(400, `${key} is longer than ${max} characters`);
    return value.trim();
  }

  /** Whether this person already did this action (the same actionId): it is not done twice. */
  function done(docId: string, actorId: string, actionId: string | null): boolean {
    return actionId !== null && !!store.one(`SELECT 1 AS x FROM branch_review_events WHERE doc_id = ? AND actor_id = ? AND action_id = ?`, docId, actorId, actionId);
  }

  function info(ctx: Ctx, doc: DocRow, main: DocRow, role: ReturnType<Store['roleOn']>): ReviewInfo {
    const review = store.one<ReviewRow>(`SELECT * FROM branch_reviews WHERE doc_id = ?`, doc.id);
    const active = review?.active === 1;
    const reviewers = active ? reviewersOf(store, doc.id) : [];
    const me = ctx.who.kind === 'user' ? ctx.who.user.id : null;
    const mainRole = store.roleOn(main, ctx.who);
    const branchRow = branchOf(store, doc.id);
    const open = branchRow?.status === 'open';
    const status = statusFrom(active, reviewers.map((r) => r.state));
    const events = store
      .all<{ id: string; action: ReviewAction; actor_id: string; text: string; created_at: string }>(
        `SELECT id, action, actor_id, text, created_at FROM branch_review_events WHERE doc_id = ? ORDER BY created_at, rowid`,
        doc.id,
      )
      .slice(-200)
      .map((event) => ({ id: event.id, action: event.action, by: store.ref(event.actor_id), text: event.text, createdAt: event.created_at }));
    return {
      branchId: doc.id,
      status,
      note: active ? (review?.note ?? '') : '',
      requestedBy: active && review?.requested_by ? store.ref(review.requested_by) : null,
      requestedAt: active ? (review?.requested_at ?? null) : null,
      reviewers: reviewers.map((r) => ({
        user: store.ref(r.user_id),
        state: r.state,
        comment: r.comment,
        decidedAt: r.decided_at,
        changedSince: r.state === 'approved' && Number(doc.seq) > Number(r.seq),
      })),
      events,
      you: {
        reviewer: me !== null && reviewers.some((r) => r.user_id === me),
        canRequest: me !== null && open && canEdit(role),
        canWithdraw: me !== null && open && active && (review?.requested_by === me || canEdit(mainRole)),
        canOverride: open && mainRole === 'owner',
      },
      mergeBlocked: status === 'in_review' || status === 'changes_requested',
    };
  }

  function emit(doc: DocRow, main: DocRow, action: ReviewAction, actorId: string, text: string): void {
    store.emit({ type: 'review', docId: doc.id, mainId: main.id, action, status: reviewStatusOf(store, doc.id), actorId, text, reviewers: reviewersOf(store, doc.id).map((r) => r.user_id) });
  }

  return [
    route('GET', '/api/documents/:id/review', (ctx, params) => {
      const { doc, role, main } = branchFor(ctx, params.id as string);
      return info(ctx, doc, main, role);
    }),

    route('GET', '/api/documents/:id/review/candidates', (ctx, params) => {
      const user = requireUser(ctx);
      const { doc } = branchFor(ctx, params.id as string);
      const ids = new Set<string>();
      for (const row of store.all<{ user_id: string }>(`SELECT user_id FROM document_members WHERE doc_id = ? UNION SELECT user_id FROM workspace_members WHERE workspace_id = ?`, doc.id, doc.workspace_id))
        ids.add(row.user_id);
      ids.delete(user.id);
      return [...ids]
        .filter((id) => store.roleOfPerson(doc, id, false) !== null)
        .map((id) => store.ref(id))
        .sort((a, b) => a.name.localeCompare(b.name));
    }),

    route('POST', '/api/documents/:id/review', async (ctx, params) => {
      const { doc, role, main, row } = branchFor(ctx, params.id as string);
      if (!canEdit(role)) throw new HttpError(403, 'Only editors of the branch can ask for a review');
      const user = requireUser(ctx);
      requireOpen(row);
      const body = await ctx.json();
      const actionId = actionIdOf(body);
      if (done(doc.id, user.id, actionId)) return info(ctx, doc, main, role);
      const raw = body.reviewers;
      if (!Array.isArray(raw) || raw.length === 0 || !raw.every((id) => typeof id === 'string' && id.length <= 64)) throw new HttpError(400, 'reviewers must be a list of the people to ask');
      const reviewers = [...new Set(raw as string[])].filter((id) => id !== user.id);
      if (reviewers.length === 0) throw new HttpError(400, 'Ask someone other than yourself to review');
      if (reviewers.length > MAX_REVIEWERS) throw new HttpError(400, `At most ${MAX_REVIEWERS} reviewers`);
      // Only people with an account who can open the branch; the same answer for anyone else, so the route says nothing of who exists.
      for (const id of reviewers) if (!store.userById(id) || store.roleOfPerson(doc, id, false) === null) throw new HttpError(400, 'Every reviewer must be someone who can open this branch');
      const note = textOf(body, 'note', MAX_NOTE);
      store.tx(() => {
        store.run(
          `INSERT INTO branch_reviews (doc_id, active, note, requested_by, requested_at) VALUES (?, 1, ?, ?, ?)
           ON CONFLICT(doc_id) DO UPDATE SET active = 1, note = excluded.note, requested_by = excluded.requested_by, requested_at = excluded.requested_at`,
          doc.id,
          note,
          user.id,
          now(),
        );
        store.run(`DELETE FROM branch_reviewers WHERE doc_id = ?`, doc.id);
        for (const id of reviewers) store.run(`INSERT INTO branch_reviewers (doc_id, user_id, state, comment, seq, decided_at) VALUES (?, ?, 'pending', '', 0, NULL)`, doc.id, id);
        addEvent(store, doc.id, 'requested', user.id, note, actionId);
        for (const id of reviewers) store.notify(id, 'review_request', { id: user.id, guest: false }, note ? `${doc.name}: ${excerpt(note)}` : doc.name, { docId: doc.id, workspaceId: doc.workspace_id });
        emit(doc, main, 'requested', user.id, note);
      });
      return info(ctx, doc, main, role);
    }),

    route('DELETE', '/api/documents/:id/review', (ctx, params) => {
      const { doc, role, main, row } = branchFor(ctx, params.id as string);
      const user = requireUser(ctx);
      const review = store.one<ReviewRow>(`SELECT * FROM branch_reviews WHERE doc_id = ?`, doc.id);
      if (review?.requested_by !== user.id && !canEdit(store.roleOn(main, ctx.who))) throw new HttpError(403, 'Only who asked for the review, or an editor of the main file, can withdraw it');
      requireOpen(row);
      if (!review || review.active !== 1) throw new HttpError(409, 'Nobody has been asked to review this branch');
      store.tx(() => {
        store.run(`UPDATE branch_reviews SET active = 0 WHERE doc_id = ?`, doc.id);
        addEvent(store, doc.id, 'withdrawn', user.id, '', null);
        emit(doc, main, 'withdrawn', user.id, '');
        store.run(`DELETE FROM branch_reviewers WHERE doc_id = ?`, doc.id);
      });
      return info(ctx, doc, main, role);
    }),

    route('POST', '/api/documents/:id/review/decision', async (ctx, params) => {
      const { doc, role, main, row } = branchFor(ctx, params.id as string);
      const user = requireUser(ctx);
      const body = await ctx.json();
      const actionId = actionIdOf(body);
      if (done(doc.id, user.id, actionId)) return info(ctx, doc, main, role);
      const mine = store.one<ReviewerRow>(`SELECT user_id, state, comment, seq, decided_at FROM branch_reviewers WHERE doc_id = ? AND user_id = ?`, doc.id, user.id);
      const review = store.one<ReviewRow>(`SELECT * FROM branch_reviews WHERE doc_id = ?`, doc.id);
      if (!mine || review?.active !== 1) throw new HttpError(403, 'You have not been asked to review this branch');
      requireOpen(row);
      const decision = body.decision;
      if (decision !== 'approve' && decision !== 'changes') throw new HttpError(400, 'decision must be "approve" or "changes"');
      const comment = textOf(body, 'comment', MAX_COMMENT);
      if (decision === 'changes' && !comment) throw new HttpError(400, 'Say what should change');
      const state: ReviewerState = decision === 'approve' ? 'approved' : 'changes_requested';
      store.tx(() => {
        store.run(`UPDATE branch_reviewers SET state = ?, comment = ?, seq = ?, decided_at = ? WHERE doc_id = ? AND user_id = ?`, state, comment, Number(doc.seq), now(), doc.id, user.id);
        addEvent(store, doc.id, state, user.id, comment, actionId);
        const told = new Set<string>();
        for (const id of [review.requested_by, row.created_by]) {
          if (!id || id === user.id || told.has(id) || store.roleOfPerson(doc, id, false) === null) continue;
          told.add(id);
          store.notify(id, state === 'approved' ? 'review_approved' : 'review_changes', { id: user.id, guest: false }, comment ? `${doc.name}: ${excerpt(comment)}` : doc.name, {
            docId: doc.id,
            workspaceId: doc.workspace_id,
          });
        }
        emit(doc, main, state, user.id, comment);
      });
      return info(ctx, doc, main, role);
    }),
  ];
};
