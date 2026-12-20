// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDocument } from './core';
import { setAccount } from './collab/account';
import { ApiError } from './collab/api';
import { createReviewsApi, ReviewOutbox, type ReviewInfo } from './collab/reviews';
import { createVersionsApi, type BranchInfo } from './collab/versions';
import { ImageCache } from './engine/images/imageCache';
import { MemoryStorage } from './persistence/storage';
import { LocalVersionStore } from './persistence/versions';
import { createEditorStore } from './state/editorStore';
import { EditorContext, type EditorContextValue } from './ui/editor/EditorContext';
import { CollabContext } from './ui/collab/CollabContext';
import { createCollabSession } from './ui/collab/session';
import { notificationTitle } from './ui/collab/NotificationsBell';
import { MergeDialog } from './ui/versions/BranchDialogs';
import { versionsActions, versionsUi } from './ui/versions/state';
import { VersionsMount } from './ui/versions/VersionsMount';

/**
 * Branch review in the app: the status and buttons on the branch's banner,
 * asking for a review, the review view (the comparison with the review beside
 * it) where a reviewer approves or requests changes, a decision made offline
 * kept and sent when back online, merging held back with the owner's
 * override, and the notifications' words.
 */

const ana = { id: 'ana', name: 'Ana', color: '#0d99ff' };
const ben = { id: 'ben', name: 'Ben', color: '#ff9900' };
const branch: BranchInfo = { id: 'b1', name: 'Idea', mainId: 'm1', mainName: 'Website', status: 'open', baseSeq: 4, createdBy: ana, createdAt: '', mergedAt: null, mergedBy: null };

function reviewOf(over: Partial<ReviewInfo> = {}): ReviewInfo {
  return {
    branchId: 'b1',
    status: 'draft',
    note: '',
    requestedBy: null,
    requestedAt: null,
    reviewers: [],
    events: [],
    you: { reviewer: false, canRequest: true, canWithdraw: false, canOverride: false },
    mergeBlocked: false,
    ...over,
  };
}

function editor(): EditorContextValue {
  return {
    store: createEditorStore(createDocument('Idea')),
    app: {} as never,
    controller: { current: null },
    storage: new MemoryStorage(),
    images: new ImageCache(async () => null),
    placeFiles: async () => undefined,
    pickImage: async () => null,
  };
}

interface Sent {
  method: string;
  url: string;
  body: any;
}

/** A fake server: `answer` decides each reply; what was sent is kept. */
function fakeServer(answer: (call: Sent) => unknown) {
  const sent: Sent[] = [];
  let online = true;
  const fetch = async (url: string, init: RequestInit) => {
    const call = { method: init.method ?? 'GET', url, body: init.body ? JSON.parse(String(init.body)) : undefined };
    if (!online) throw new TypeError('Failed to fetch');
    sent.push(call);
    const reply = answer(call);
    if (reply instanceof Response) return reply;
    return Response.json(reply);
  };
  const auth = () => ({ token: 't', guestToken: null });
  return {
    sent,
    setOnline: (value: boolean) => (online = value),
    versions: createVersionsApi({ auth, fetch }),
    reviews: createReviewsApi({ auth, fetch }),
  };
}

function mount(server: ReturnType<typeof fakeServer>) {
  const session = createCollabSession({ docId: 'b1', api: {} as never });
  return render(
    <EditorContext.Provider value={editor()}>
      <CollabContext.Provider value={session}>
        <VersionsMount api={server.versions} reviews={server.reviews} local={new LocalVersionStore(null)} />
      </CollabContext.Provider>
    </EditorContext.Provider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  setAccount({ token: 't', user: { ...ben, email: 'ben@example.com', createdAt: '' } });
});

afterEach(() => {
  cleanup();
  versionsActions.reset();
  localStorage.clear();
});

describe('asking for a review', () => {
  it('shows Draft on the banner, asks chosen people with a note, and then shows In review', async () => {
    let review = reviewOf();
    const server = fakeServer((call) => {
      if (call.url === '/api/documents/b1/branch') return { branch };
      if (call.url === '/api/documents/b1/review' && call.method === 'GET') return review;
      if (call.url === '/api/documents/b1/review/candidates') return [ana, { id: 'cy', name: 'Cy', color: '#00aa00' }];
      if (call.url === '/api/documents/b1/review' && call.method === 'POST') {
        review = reviewOf({ status: 'in_review', note: call.body.note, requestedBy: ben, reviewers: [{ user: ana, state: 'pending', comment: '', decidedAt: null, changedSince: false }], mergeBlocked: true });
        return review;
      }
      return [];
    });
    mount(server);
    const banner = await screen.findByRole('region', { name: 'Branch' });
    await waitFor(() => expect(banner.querySelector('[data-review-status]')?.textContent).toBe('Draft'));
    fireEvent.click(within(banner).getByRole('button', { name: 'Request review' }));
    const dialog = await screen.findByRole('dialog', { name: 'Request review' });
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: 'Ana' }));
    fireEvent.change(within(dialog).getByLabelText('Note (optional)'), { target: { value: 'Check the header' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Request review' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Request review' })).toBeNull());
    const post = server.sent.find((call) => call.method === 'POST' && call.url === '/api/documents/b1/review')!;
    expect(post.body).toMatchObject({ reviewers: ['ana'], note: 'Check the header' });
    expect(post.body.actionId).toMatch(/^[0-9a-f]{24}$/);
    await waitFor(() => expect(banner.querySelector('[data-review-status]')?.textContent).toBe('In review'));
    expect(within(banner).getByRole('button', { name: 'Review' })).toBeTruthy();
    expect(await screen.findByText('Review requested from 1 person.')).toBeTruthy();
  });
});

describe('the review view', () => {
  it('compares main and the branch beside the review, and a reviewer approves with a comment', async () => {
    let review = reviewOf({
      status: 'in_review',
      note: 'Bigger buttons',
      requestedBy: ana,
      reviewers: [{ user: ben, state: 'pending', comment: '', decidedAt: null, changedSince: false }],
      you: { reviewer: true, canRequest: false, canWithdraw: false, canOverride: false },
      mergeBlocked: true,
    });
    const server = fakeServer((call) => {
      if (call.url === '/api/documents/b1/branch') return { branch: { ...branch, review: 'in_review' } };
      if (call.url === '/api/documents/b1/review') return review;
      if (call.url === '/api/documents/b1/merge') return { mainId: 'm1', mainSeq: 9, baseSeq: 4, status: 'open', canMerge: false, changes: [], conflicts: [] };
      if (call.url.endsWith('/registers')) return { seq: 1, registers: [] };
      if (call.url === '/api/documents/b1/review/decision') {
        review = { ...review, status: 'approved', mergeBlocked: false, reviewers: [{ user: ben, state: 'approved', comment: call.body.comment, decidedAt: '', changedSince: false }] };
        return review;
      }
      return [];
    });
    mount(server);
    const banner = await screen.findByRole('region', { name: 'Branch' });
    // Asked: Review is the main button.
    await waitFor(() => expect(within(banner).getByRole('button', { name: 'Review' }).className).toContain('ev-button-primary'));
    fireEvent.click(within(banner).getByRole('button', { name: 'Review' }));
    const view = await screen.findByRole('dialog', { name: 'Review “Idea”' });
    // The comparison's own controls: both sides, side by side or overlaid.
    expect(within(view).getByRole('tab', { name: 'Side by side' })).toBeTruthy();
    expect(within(view).getByRole('tab', { name: 'Overlay' })).toBeTruthy();
    expect((within(view).getByLabelText('Older side') as HTMLSelectElement).value).toBe('review-main');
    expect((within(view).getByLabelText('Newer side') as HTMLSelectElement).value).toBe('review-branch');
    const panel = within(view).getByRole('region', { name: 'Review' });
    expect(panel.textContent).toContain('Bigger buttons');
    // Changes need words; an approval does not.
    fireEvent.click(within(panel).getByRole('button', { name: 'Request changes' }));
    expect(within(panel).getByRole('alert').textContent).toBe('Say what should change.');
    fireEvent.change(within(panel).getByLabelText('Your comment'), { target: { value: 'Looks good' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(banner.querySelector('[data-review-status]')?.textContent).toBe('Approved'));
    expect(server.sent.find((call) => call.url === '/api/documents/b1/review/decision')?.body).toMatchObject({ decision: 'approve', comment: 'Looks good' });
    expect(within(panel).getByRole('list', { name: 'Reviewers' }).textContent).toContain('Looks good');
  });

  it('keeps a decision made offline and sends it, once, when back online', async () => {
    const review = reviewOf({ status: 'in_review', requestedBy: ana, reviewers: [{ user: ben, state: 'pending', comment: '', decidedAt: null, changedSince: false }], you: { reviewer: true, canRequest: false, canWithdraw: false, canOverride: false } });
    const server = fakeServer((call) => {
      if (call.url === '/api/documents/b1/branch') return { branch };
      if (call.url === '/api/documents/b1/review' || call.url === '/api/documents/b1/review/decision') return review;
      if (call.url === '/api/documents/b1/merge') return { mainId: 'm1', mainSeq: 9, baseSeq: 4, status: 'open', canMerge: false, changes: [], conflicts: [] };
      if (call.url.endsWith('/registers')) return { seq: 1, registers: [] };
      return [];
    });
    mount(server);
    await screen.findByRole('region', { name: 'Branch' });
    await waitFor(() => expect(versionsUi.getState().context.review?.status).toBe('in_review'));
    act(() => versionsActions.openBranchDialog('review'));
    const panel = within(await screen.findByRole('dialog', { name: 'Review “Idea”' })).getByRole('region', { name: 'Review' });
    server.setOnline(false);
    fireEvent.change(within(panel).getByLabelText('Your comment'), { target: { value: 'Rename the frame' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Request changes' }));
    expect(await screen.findByText('You are offline: this is sent when the server can be reached again.')).toBeTruthy();
    expect(within(panel).getByRole('status').textContent).toContain('1 review action is waiting to be sent');
    expect(new ReviewOutbox().list('ben')).toHaveLength(1);

    server.setOnline(true);
    act(() => void window.dispatchEvent(new Event('online')));
    expect(await screen.findByText('Sent 1 review action made offline.')).toBeTruthy();
    const decisions = server.sent.filter((call) => call.url === '/api/documents/b1/review/decision');
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.body).toMatchObject({ decision: 'changes', comment: 'Rename the frame' });
    expect(new ReviewOutbox().list('ben')).toEqual([]);
  });
});

describe('the offline queue', () => {
  it('queues only when the server cannot be reached, sends oldest first with the same actionId, and keeps each account’s apart', async () => {
    const kept = new Map<string, string>();
    const outbox = new ReviewOutbox({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value), removeItem: (key) => void kept.delete(key) });
    const calls: any[] = [];
    let mode: 'down' | 'up' | 'refuse' = 'down';
    const api = createReviewsApi({
      auth: () => ({ token: 't', guestToken: null }),
      fetch: async (url, init) => {
        if (mode === 'down') throw new TypeError('offline');
        calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
        if (mode === 'refuse') return Response.json({ error: 'This branch has already been merged' }, { status: 409 });
        return Response.json(reviewOf());
      },
    });
    expect(await outbox.sendOrQueue(api, 'ben', { kind: 'request', branchId: 'b1', reviewers: ['ana'], note: 'n' })).toEqual({ queued: true });
    expect(await outbox.sendOrQueue(api, 'ben', { kind: 'decision', branchId: 'b2', decision: 'approve', comment: '' })).toEqual({ queued: true });
    await outbox.sendOrQueue(api, 'cy', { kind: 'withdraw', branchId: 'b3' });
    const queued = outbox.list('ben');
    expect(queued.map((item) => item.kind)).toEqual(['request', 'decision']);

    // Still down: nothing is lost.
    expect((await outbox.flush(api, 'ben')).waiting).toBe(2);
    mode = 'up';
    const flushed = await outbox.flush(api, 'ben');
    expect(flushed.sent).toHaveLength(2);
    expect(calls.map((call) => call.body?.actionId)).toEqual(queued.map((item) => item.actionId));
    expect(outbox.list('ben')).toEqual([]);
    // Cy's stays for Cy.
    expect(outbox.list('cy')).toHaveLength(1);
    mode = 'refuse';
    expect((await outbox.flush(api, 'cy')).refused[0]?.error).toBe('This branch has already been merged');
    expect(outbox.list('cy')).toEqual([]);
    // A refusal online is not queued: it is said.
    await expect(outbox.sendOrQueue(api, 'ben', { kind: 'withdraw', branchId: 'b1' })).rejects.toBeInstanceOf(ApiError);
    expect(outbox.list('ben')).toEqual([]);
  });
});

describe('merging a branch in review', () => {
  it('is held back, and the owner of main may merge it anyway', async () => {
    const server = fakeServer((call) => {
      if (call.url === '/api/documents/b1/merge' && call.method === 'GET')
        return {
          mainId: 'm1',
          mainSeq: 9,
          baseSeq: 4,
          status: 'open',
          canMerge: true,
          canOverride: true,
          review: 'changes_requested',
          reviewHold: 'Changes were requested in the review of this branch',
          changes: [{ key: 'n:r:x', base: 1, value: 2 }],
          conflicts: [],
        };
      if (call.url === '/api/documents/b1/merge') return { mainSeq: 10, applied: 1, before: { name: 'Before merging Idea' }, after: {}, branch };
      if (call.url.endsWith('/registers')) return { seq: 1, registers: [] };
      return [];
    });
    render(<MergeDialog api={server.versions} branch={branch} onClose={() => undefined} />);
    const dialog = await screen.findByRole('dialog', { name: 'Merge “Idea” into main' });
    const note = await within(dialog).findByRole('note', { name: 'Review' });
    expect(note.textContent).toContain('Changes were requested');
    const button = within(dialog).getByRole('button', { name: 'Merge branch' });
    expect(button).toHaveProperty('disabled', true);
    fireEvent.click(within(note).getByRole('checkbox', { name: 'Merge without approval (you own “Website”)' }));
    expect(button).toHaveProperty('disabled', false);
    fireEvent.click(button);
    await waitFor(() => expect(server.sent.some((call) => call.method === 'POST' && call.url === '/api/documents/b1/merge')).toBe(true));
    expect(server.sent.find((call) => call.method === 'POST')!.body).toEqual({ resolutions: {}, override: true });
  });
});

describe('notifications', () => {
  it('say who asked for a review and who decided', () => {
    const base = { id: 'n', docId: 'b1', threadId: null, workspaceId: 'w', from: ana, text: 'Idea', createdAt: '', read: false };
    expect(notificationTitle({ ...base, kind: 'review_request' })).toBe('Ana asked you to review a branch');
    expect(notificationTitle({ ...base, kind: 'review_approved' })).toBe('Ana approved your branch');
    expect(notificationTitle({ ...base, kind: 'review_changes' })).toBe('Ana requested changes to your branch');
    expect(notificationTitle({ ...base, kind: 'review_merged' })).toBe('Ana merged your branch');
  });
});
