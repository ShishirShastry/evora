import { translateMessage } from '../i18n/translate';
import { currentAuth, type Auth, type KeyValueStore } from './account';
import { ApiError } from './api';
import { API_BASE, type UserRef } from './protocol';

/**
 * Branch review, for the app: a typed client for the server's routes
 * (`server/reviews.ts`) and a queue that keeps review actions made offline
 * on this device and sends them when the server can be reached again, as
 * edits to a shared file are (each action carries an `actionId`, so one sent
 * twice is done once).
 *
 * - GET    /documents/:id/review             -> ReviewInfo
 * - POST   /documents/:id/review             {reviewers, note?, actionId?} -> ReviewInfo
 * - DELETE /documents/:id/review             -> ReviewInfo
 * - POST   /documents/:id/review/decision    {decision, comment?, actionId?} -> ReviewInfo
 * - GET    /documents/:id/review/candidates  -> UserRef[]
 */

export type ReviewStatus = 'draft' | 'in_review' | 'approved' | 'changes_requested';
export type ReviewerState = 'pending' | 'approved' | 'changes_requested';
export type ReviewAction = 'requested' | 'approved' | 'changes_requested' | 'withdrawn' | 'merged';
export type ReviewDecision = 'approve' | 'changes';

export interface ReviewerInfo {
  user: UserRef;
  state: ReviewerState;
  comment: string;
  decidedAt: string | null;
  /** The branch changed after they approved it. */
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
  events: ReviewEvent[];
  you: { reviewer: boolean; canRequest: boolean; canWithdraw: boolean; canOverride: boolean };
  mergeBlocked: boolean;
}

/** How a status is written on the branch. */
export const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = {
  draft: 'Draft',
  in_review: 'In review',
  approved: 'Approved',
  changes_requested: 'Changes requested',
};

export const REVIEWER_STATE_LABEL: Record<ReviewerState, string> = {
  pending: 'Waiting',
  approved: 'Approved',
  changes_requested: 'Changes requested',
};

export const REVIEW_ACTION_LABEL: Record<ReviewAction, string> = {
  requested: 'asked for a review',
  approved: 'approved',
  changes_requested: 'requested changes',
  withdrawn: 'withdrew the review request',
  merged: 'merged the branch',
};

export interface ReviewsApiOptions {
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  base?: string;
  auth?: () => Auth;
}

const enc = (value: string): string => encodeURIComponent(value);

export function createReviewsApi(options: ReviewsApiOptions = {}) {
  const base = options.base ?? API_BASE;
  const auth = options.auth ?? currentAuth;
  const send = (input: string, init: RequestInit): Promise<Response> => (options.fetch ? options.fetch(input, init) : globalThis.fetch(input, init));

  async function json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    const { token, guestToken } = auth();
    if (token) headers.Authorization = `Bearer ${token}`;
    else if (guestToken) headers['X-Evora-Guest'] = guestToken;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response: Response;
    try {
      response = await send(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new ApiError('The collaboration server could not be reached. Check that it is running and that you are online.', 0);
    }
    const text = await response.text();
    let data: unknown = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      if (response.ok) throw new ApiError('The collaboration server sent an answer that could not be read.', response.status);
    }
    if (!response.ok) {
      const error = (data as { error?: unknown }).error;
      throw new ApiError(typeof error === 'string' && error ? translateMessage(error) : `The collaboration server answered with an error (${response.status}).`, response.status);
    }
    return data as T;
  }

  return {
    get: (branchId: string) => json<ReviewInfo>('GET', `/documents/${enc(branchId)}/review`),
    candidates: (branchId: string) => json<UserRef[]>('GET', `/documents/${enc(branchId)}/review/candidates`),
    request: (branchId: string, reviewers: string[], note: string, actionId?: string) => json<ReviewInfo>('POST', `/documents/${enc(branchId)}/review`, { reviewers, note, actionId }),
    decide: (branchId: string, decision: ReviewDecision, comment: string, actionId?: string) => json<ReviewInfo>('POST', `/documents/${enc(branchId)}/review/decision`, { decision, comment, actionId }),
    withdraw: (branchId: string) => json<ReviewInfo>('DELETE', `/documents/${enc(branchId)}/review`),
  };
}

export type ReviewsApi = ReturnType<typeof createReviewsApi>;

export const reviewsApi: ReviewsApi = createReviewsApi();

// ------------------------------------------------------------------ the offline queue

export type QueuedReview =
  | { kind: 'request'; actionId: string; branchId: string; owner: string; reviewers: string[]; note: string; queuedAt: string }
  | { kind: 'decision'; actionId: string; branchId: string; owner: string; decision: ReviewDecision; comment: string; queuedAt: string }
  | { kind: 'withdraw'; actionId: string; branchId: string; owner: string; queuedAt: string };

/** Something to do now or, offline, later: what a queued action is without its bookkeeping. */
export type ReviewIntent =
  | { kind: 'request'; branchId: string; reviewers: string[]; note: string }
  | { kind: 'decision'; branchId: string; decision: ReviewDecision; comment: string }
  | { kind: 'withdraw'; branchId: string };

export const REVIEW_OUTBOX_KEY = 'evora:review-outbox';

function defaultStorage(): KeyValueStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function newActionId(): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Whether a failure means the server could not be reached (try again later), not that it said no. */
export function isUnreachable(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 0 || error.status === 502 || error.status === 503 || error.status === 504);
}

/**
 * Review actions waiting to be sent, kept in local storage (they are small and
 * few) per account: on a computer several people use, only the person who made
 * one sends it.
 */
export class ReviewOutbox {
  constructor(
    private readonly storage: KeyValueStore | null = defaultStorage(),
    private readonly key = REVIEW_OUTBOX_KEY,
  ) {}

  private read(): QueuedReview[] {
    try {
      const raw = this.storage?.getItem(this.key);
      const list = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(list) ? (list as QueuedReview[]) : [];
    } catch {
      return [];
    }
  }

  private write(list: readonly QueuedReview[]): void {
    try {
      if (list.length === 0) this.storage?.removeItem(this.key);
      else this.storage?.setItem(this.key, JSON.stringify(list));
    } catch {
      // Storage full or refused: the action stays only in memory for this page.
    }
  }

  /** The actions of one account waiting to be sent, oldest first (of one branch, when given). */
  list(owner: string, branchId?: string): QueuedReview[] {
    return this.read().filter((item) => item.owner === owner && (branchId === undefined || item.branchId === branchId));
  }

  add(item: QueuedReview): void {
    this.write([...this.read().filter((other) => other.actionId !== item.actionId), item]);
  }

  remove(actionId: string): void {
    this.write(this.read().filter((item) => item.actionId !== actionId));
  }

  /** Sends one action. */
  static send(api: ReviewsApi, item: QueuedReview | (ReviewIntent & { actionId: string })): Promise<ReviewInfo> {
    if (item.kind === 'request') return api.request(item.branchId, item.reviewers, item.note, item.actionId);
    if (item.kind === 'decision') return api.decide(item.branchId, item.decision, item.comment, item.actionId);
    return api.withdraw(item.branchId);
  }

  /**
   * Sends an action now, or keeps it to send later when the server cannot be
   * reached. Any other refusal is thrown, as it would be online.
   */
  async sendOrQueue(api: ReviewsApi, owner: string, intent: ReviewIntent): Promise<{ queued: true } | { queued: false; review: ReviewInfo }> {
    const item = { ...intent, actionId: newActionId(), owner, queuedAt: new Date().toISOString() } as QueuedReview;
    try {
      return { queued: false, review: await ReviewOutbox.send(api, item) };
    } catch (error) {
      if (!isUnreachable(error)) throw error;
      this.add(item);
      return { queued: true };
    }
  }

  /**
   * Sends what one account has waiting, oldest first; stops at the first that
   * still cannot reach the server. An action the server refuses (the branch was
   * merged meanwhile, say) is dropped and reported.
   */
  async flush(api: ReviewsApi, owner: string): Promise<{ sent: QueuedReview[]; refused: { item: QueuedReview; error: string }[]; waiting: number }> {
    const sent: QueuedReview[] = [];
    const refused: { item: QueuedReview; error: string }[] = [];
    for (const item of this.list(owner)) {
      try {
        await ReviewOutbox.send(api, item);
        sent.push(item);
      } catch (error) {
        if (isUnreachable(error)) break;
        refused.push({ item, error: error instanceof Error ? error.message : String(error) });
      }
      this.remove(item.actionId);
    }
    return { sent, refused, waiting: this.list(owner).length };
  }
}

let shared: ReviewOutbox | null = null;

/** The queue the application uses. */
export function defaultReviewOutbox(): ReviewOutbox {
  return (shared ??= new ReviewOutbox());
}
