import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Document } from '../../core';
import { errorMessage } from '../../collab/api';
import {
  REVIEW_ACTION_LABEL,
  REVIEW_STATUS_LABEL,
  REVIEWER_STATE_LABEL,
  defaultReviewOutbox,
  reviewsApi as defaultReviewsApi,
  type ReviewDecision,
  type ReviewInfo,
  type ReviewIntent,
  type ReviewOutbox,
  type ReviewStatus,
  type ReviewsApi,
} from '../../collab/reviews';
import type { UserRef } from '../../collab/protocol';
import { documentFromVersion, nodesIn, versionTime, type BranchInfo, type LayerDiff, type VersionsApi } from '../../collab/versions';
import type { ImageSource } from '../../engine/images/imageCache';
import { Dialog } from '../components/Dialog';
import { Avatar } from '../collab/Avatar';
import { useAccount } from '../collab/hooks';
import { CompareView } from './CompareView';
import type { VersionEntry, VersionSource } from './source';
import { useVersionsUi, versionsActions } from './state';

/**
 * Branch review (1.3), like Figma's: "Request review" asks chosen people,
 * with a note; "Review" opens the review view, the comparison of main and the
 * branch (CompareView: side by side or overlaid, with the list of the
 * branch's changes) with the review beside it, where a reviewer approves or
 * requests changes with a comment. The status shows on the branch's banner
 * (Draft, In review, Approved, Changes requested). Offline, a request or a
 * decision is kept on this device and sent when the server can be reached.
 */

export const MAIN_SIDE = 'review-main';
export const BRANCH_SIDE = 'review-branch';
/** How often the open branch's review is read again (also when the window gets focus), for what others decided meanwhile. */
export const REVIEW_POLL_MS = 30_000;

const STATUS_TONE: Record<ReviewStatus, string> = {
  draft: 'text-dim',
  in_review: 'text-accent',
  approved: 'text-success',
  changes_requested: 'text-warning',
};

export function ReviewStatusChip({ status }: { status: ReviewStatus }) {
  return (
    <span data-review-status={status} className={`flex-none rounded-md bg-field px-1.5 py-0.5 text-[11px] font-semibold ${STATUS_TONE[status]}`}>
      {REVIEW_STATUS_LABEL[status]}
    </span>
  );
}

/** The two sides of a review, main and the branch, as a source the comparison reads. */
export function branchReviewSource(api: VersionsApi, branch: Pick<BranchInfo, 'id' | 'name' | 'mainId' | 'mainName'>): VersionSource {
  const at = new Date().toISOString();
  const entries: VersionEntry[] = [
    { id: BRANCH_SIDE, kind: 'named', name: `Branch “${branch.name}”`, description: '', createdAt: at, author: null },
    { id: MAIN_SIDE, kind: 'named', name: `Main “${branch.mainName}”`, description: '', createdAt: at, author: null },
  ];
  const refuse = (): Promise<never> => Promise.reject(new Error('A review compares main and the branch; it has no versions to change.'));
  return {
    kind: 'shared',
    list: async () => entries,
    async content(entry) {
      const main = entry.id === MAIN_SIDE;
      const { registers } = await api.registers(main ? branch.mainId : branch.id);
      return documentFromVersion(registers, main ? { id: branch.mainId, name: branch.mainName } : { id: branch.id, name: branch.name });
    },
    create: refuse,
    update: refuse,
    remove: refuse,
    restore: refuse,
  };
}

/** The status and buttons on the branch's banner. */
export function ReviewBannerControls({ branch, readOnly }: { branch: BranchInfo; readOnly: boolean }) {
  const review = useVersionsUi((state) => state.context.review ?? null);
  if (branch.status !== 'open') return null;
  const status = review?.status ?? branch.review ?? 'draft';
  const asked = review?.you.reviewer && review.reviewers.some((r) => r.state === 'pending');
  return (
    <>
      <ReviewStatusChip status={status} />
      {status !== 'draft' && (
        <button type="button" className={`ev-button h-7 flex-none ${asked ? 'ev-button-primary' : ''}`} onClick={() => versionsActions.openBranchDialog('review')}>
          Review
        </button>
      )}
      {status === 'draft' && !readOnly && (review?.you.canRequest ?? true) && (
        <button type="button" className="ev-button h-7 flex-none" onClick={() => versionsActions.openBranchDialog('request-review')}>
          Request review
        </button>
      )}
    </>
  );
}

export function RequestReviewDialog({
  api,
  branch,
  current,
  onClose,
  onSubmit,
}: {
  api: ReviewsApi;
  branch: BranchInfo;
  current: ReviewInfo | null;
  onClose: () => void;
  onSubmit: (reviewers: string[], note: string) => Promise<void>;
}) {
  const [people, setPeople] = useState<UserRef[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(current?.reviewers.map((r) => r.user.id) ?? []));
  const [note, setNote] = useState(current?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.candidates(branch.id).then(
      (list) => live && setPeople(list),
      (reason: unknown) => live && setError(errorMessage(reason)),
    );
    return () => {
      live = false;
    };
  }, [api, branch.id]);
  const submit = (): void => {
    if (chosen.size === 0) {
      setError('Choose at least one reviewer.');
      return;
    }
    setBusy(true);
    onSubmit([...chosen], note.trim()).then(onClose, (reason: unknown) => {
      setError(errorMessage(reason));
      setBusy(false);
    });
  };
  return (
    <Dialog
      title="Request review"
      onClose={onClose}
      width={440}
      footer={
        <>
          <button type="button" className="ev-button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="ev-button ev-button-primary" disabled={busy || chosen.size === 0} onClick={submit}>
            {busy ? 'Sending…' : 'Request review'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="m-0 text-dim">Ask people to look at “{branch.name}” before it is merged into “{branch.mainName}”. They are notified, and can approve it or ask for changes.</p>
        {people === null && !error && <p className="m-0 text-dim">Reading who can review…</p>}
        {people?.length === 0 && <p className="m-0 text-dim">Nobody else can open this branch yet: share the main file first.</p>}
        {people && people.length > 0 && (
          <fieldset className="m-0 flex max-h-56 flex-col gap-1 overflow-y-auto border-0 p-0">
            <legend className="mb-1 text-dim">Reviewers</legend>
            {people.map((person) => (
              <label key={person.id} className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-hover">
                <input
                  type="checkbox"
                  checked={chosen.has(person.id)}
                  onChange={(event) =>
                    setChosen((all) => {
                      const next = new Set(all);
                      if (event.target.checked) next.add(person.id);
                      else next.delete(person.id);
                      return next;
                    })
                  }
                />
                <Avatar name={person.name} color={person.color} picture={person.picture} size={20} />
                <span className="min-w-0 flex-1 truncate">{person.name}</span>
              </label>
            ))}
          </fieldset>
        )}
        <label className="flex flex-col gap-1.5">
          <span className="text-dim">Note (optional)</span>
          <textarea className="ev-field min-h-20 px-2.5 py-1.5" maxLength={2000} value={note} placeholder="What to look at" onChange={(event) => setNote(event.target.value)} />
        </label>
        {error && (
          <p role="alert" className="m-0 text-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** The review beside the comparison: the request, each reviewer, the history, and the decision. */
export function ReviewPanel({
  review,
  waiting,
  busy,
  onDecide,
  onWithdraw,
  onAskAgain,
}: {
  review: ReviewInfo;
  waiting: number;
  busy: boolean;
  onDecide: (decision: ReviewDecision, comment: string) => void;
  onWithdraw: () => void;
  onAskAgain: () => void;
}) {
  const [comment, setComment] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const decide = (decision: ReviewDecision): void => {
    if (decision === 'changes' && !comment.trim()) {
      setHint('Say what should change.');
      return;
    }
    setHint(null);
    onDecide(decision, comment.trim());
    setComment('');
  };
  return (
    <section aria-label="Review" className="flex max-h-[60%] flex-none flex-col gap-2.5 overflow-y-auto border-b border-line px-3 py-2.5">
      <div className="flex items-center gap-2">
        <h3 className="ev-section-title flex-1">Review</h3>
        <ReviewStatusChip status={review.status} />
      </div>
      {review.requestedBy && (
        <p className="m-0 text-[12px]">
          <strong>{review.requestedBy.name}</strong> asked for a review{review.requestedAt ? `, ${versionTime(review.requestedAt)}` : ''}.
          {review.note && <span className="mt-1 block whitespace-pre-wrap rounded-lg bg-field px-2 py-1.5">{review.note}</span>}
        </p>
      )}
      {review.status === 'draft' && <p className="m-0 text-dim">Nobody has been asked to review this branch.</p>}
      {review.reviewers.length > 0 && (
        <ul aria-label="Reviewers" className="m-0 flex list-none flex-col gap-1 p-0">
          {review.reviewers.map((reviewer) => (
            <li key={reviewer.user.id} className="flex flex-col gap-0.5">
              <span className="flex items-center gap-2">
                <Avatar name={reviewer.user.name} color={reviewer.user.color} picture={reviewer.user.picture} size={18} />
                <span className="min-w-0 flex-1 truncate">{reviewer.user.name}</span>
                <span className={`text-[11px] ${reviewer.state === 'approved' ? 'text-success' : reviewer.state === 'changes_requested' ? 'text-warning' : 'text-dim'}`}>{REVIEWER_STATE_LABEL[reviewer.state]}</span>
              </span>
              {reviewer.comment && <span className="ml-[26px] whitespace-pre-wrap text-[11.5px] text-dim">{reviewer.comment}</span>}
              {reviewer.changedSince && <span className="ml-[26px] text-[11px] text-warning">The branch has changed since this approval.</span>}
            </li>
          ))}
        </ul>
      )}
      {waiting > 0 && (
        <p role="status" className="m-0 text-[11.5px] text-warning">
          {waiting} {waiting === 1 ? 'review action is' : 'review actions are'} waiting to be sent: you are offline.
        </p>
      )}
      {review.you.reviewer && review.status !== 'draft' && (
        <div className="flex flex-col gap-1.5">
          <label className="flex flex-col gap-1">
            <span className="text-dim">Your comment</span>
            <textarea className="ev-field min-h-16 px-2 py-1.5" maxLength={5000} value={comment} onChange={(event) => setComment(event.target.value)} />
          </label>
          {hint && (
            <p role="alert" className="m-0 text-[11.5px] text-danger">
              {hint}
            </p>
          )}
          <div className="flex gap-1.5">
            <button type="button" className="ev-button ev-button-primary h-7 flex-1" disabled={busy} onClick={() => decide('approve')}>
              Approve
            </button>
            <button type="button" className="ev-button h-7 flex-1" disabled={busy} onClick={() => decide('changes')}>
              Request changes
            </button>
          </div>
        </div>
      )}
      {(review.you.canWithdraw || (review.you.canRequest && review.status !== 'draft')) && (
        <div className="flex flex-wrap gap-1.5">
          {review.you.canRequest && (
            <button type="button" className="ev-button h-7" disabled={busy} onClick={onAskAgain}>
              {review.status === 'draft' ? 'Request review…' : 'Ask again…'}
            </button>
          )}
          {review.you.canWithdraw && (
            <button type="button" className="ev-button h-7" disabled={busy} onClick={onWithdraw}>
              Withdraw request
            </button>
          )}
        </div>
      )}
      {review.events.length > 0 && (
        <details>
          <summary className="cursor-pointer text-[11.5px] text-dim">History ({review.events.length})</summary>
          <ol aria-label="Review history" className="m-0 mt-1 flex list-none flex-col gap-1 p-0 text-[11.5px]">
            {review.events.map((event) => (
              <li key={event.id}>
                <strong>{event.by.name}</strong> {REVIEW_ACTION_LABEL[event.action]} <span className="text-faint">{versionTime(event.createdAt)}</span>
                {event.text && <span className="block whitespace-pre-wrap text-dim">{event.text}</span>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}

export interface ReviewMountProps {
  versions: VersionsApi;
  reviews?: ReviewsApi;
  outbox?: ReviewOutbox;
  branch: BranchInfo;
  /** The branch as it is open in the editor. */
  current: Document;
  images?: ImageSource;
  say: (message: string) => void;
}

/** Reads the branch's review, sends what was queued offline, and draws the request dialog and the review view. */
export function ReviewMount({ versions, reviews = defaultReviewsApi, outbox = defaultReviewOutbox(), branch, current, images, say: sayNow }: ReviewMountProps) {
  // The latest `say`, without it being a reason to run the effects again.
  const sayRef = useRef(sayNow);
  sayRef.current = sayNow;
  const say = useCallback((message: string) => sayRef.current(message), []);
  const dialog = useVersionsUi((state) => state.branchDialog);
  const revision = useVersionsUi((state) => state.revision);
  const review = useVersionsUi((state) => state.context.review ?? null);
  const account = useAccount();
  const me = account?.user.id ?? null;
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const [changedKeys, setChangedKeys] = useState<string[] | null>(null);

  // Counts reads and actions: an answer that something newer has overtaken (another branch, an action of one's own) is dropped.
  const latest = useRef(0);
  const load = useCallback(() => {
    const mine = ++latest.current;
    reviews.get(branch.id).then(
      (info) => {
        if (mine === latest.current) versionsActions.setContext({ review: info });
      },
      () => undefined,
    );
  }, [reviews, branch.id]);

  useEffect(() => {
    load();
  }, [load, revision]);
  useEffect(() => {
    const timer = setInterval(load, REVIEW_POLL_MS);
    window.addEventListener('focus', load);
    return () => {
      latest.current += 1;
      clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, [load]);
  useEffect(() => () => versionsActions.setContext({ review: null }), []);

  // What was done offline is sent when the server can be reached again: now, and whenever the browser is back online.
  useEffect(() => {
    if (!me) return;
    let stopped = false;
    const flush = (): void => {
      if (outbox.list(me).length === 0) return;
      void outbox.flush(reviews, me).then(({ sent, refused }) => {
        if (stopped) return;
        setWaiting(outbox.list(me, branch.id).length);
        if (sent.length > 0) say(`Sent ${sent.length} review ${sent.length === 1 ? 'action' : 'actions'} made offline.`);
        if (refused.length > 0) say(`A review action made offline was refused: ${refused[0]!.error}`);
        if (sent.length + refused.length > 0) load();
      });
    };
    setWaiting(outbox.list(me, branch.id).length);
    flush();
    window.addEventListener('online', flush);
    return () => {
      stopped = true;
      window.removeEventListener('online', flush);
    };
  }, [me, outbox, reviews, branch.id, load, say]);

  // The branch's own changes, so the review lists those (not what main changed since).
  useEffect(() => {
    if (dialog !== 'review') return;
    let live = true;
    versions.mergePreview(branch.id).then(
      (preview) => live && setChangedKeys(preview.changes.map((change) => change.key)),
      () => live && setChangedKeys(null),
    );
    return () => {
      live = false;
    };
  }, [dialog, versions, branch.id, revision]);
  const diffFilter = useMemo(() => {
    if (!changedKeys) return undefined;
    const nodes = nodesIn(changedKeys);
    return (diff: LayerDiff) => nodes.has(diff.id);
  }, [changedKeys]);
  const { id: branchId, name: branchName, mainId, mainName } = branch;
  const source = useMemo(() => branchReviewSource(versions, { id: branchId, name: branchName, mainId, mainName }), [versions, branchId, branchName, mainId, mainName]);

  const act = async (intent: ReviewIntent, done: string): Promise<void> => {
    if (!me) throw new Error('Sign in to review branches.');
    setBusy(true);
    try {
      const result = await outbox.sendOrQueue(reviews, me, intent);
      if (result.queued) {
        setWaiting(outbox.list(me, branch.id).length);
        say('You are offline: this is sent when the server can be reached again.');
      } else {
        latest.current += 1;
        versionsActions.setContext({ review: result.review, branch: { ...branch, review: result.review.status } });
        say(done);
      }
    } finally {
      setBusy(false);
    }
  };
  const report = (reason: unknown): void => say(errorMessage(reason));

  return (
    <>
      {dialog === 'request-review' && (
        <RequestReviewDialog
          api={reviews}
          branch={branch}
          current={review}
          onClose={() => versionsActions.openBranchDialog(null)}
          onSubmit={(reviewers, note) => act({ kind: 'request', branchId: branch.id, reviewers, note }, `Review requested from ${reviewers.length} ${reviewers.length === 1 ? 'person' : 'people'}.`)}
        />
      )}
      {dialog === 'review' && (
        <CompareView
          source={source}
          current={current}
          images={images}
          initial={{ a: MAIN_SIDE, b: BRANCH_SIDE }}
          title={`Review “${branch.name}”`}
          diffFilter={diffFilter}
          onClose={() => versionsActions.openBranchDialog(null)}
          aside={
            review ? (
              <ReviewPanel
                review={review}
                waiting={waiting}
                busy={busy}
                onDecide={(decision, comment) =>
                  void act({ kind: 'decision', branchId: branch.id, decision, comment }, decision === 'approve' ? 'You approved this branch.' : 'You requested changes.').catch(report)
                }
                onWithdraw={() => void act({ kind: 'withdraw', branchId: branch.id }, 'Review request withdrawn.').catch(report)}
                onAskAgain={() => versionsActions.openBranchDialog('request-review')}
              />
            ) : (
              <p className="m-0 border-b border-line px-3 py-2 text-dim">Reading the review…</p>
            )
          }
        />
      )}
    </>
  );
}
