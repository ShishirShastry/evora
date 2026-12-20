import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Register } from '../src/collab/protocol.ts';
import { statusFrom } from './reviews.ts';
import { call, clock, newDoc, signUp, testServer, TestSocket, type TestServer } from './testing.ts';

/**
 * Branch review (server/reviews.ts): asking chosen people to review a branch
 * with a note, approving or requesting changes with a comment, the status on
 * the branch, notifications to reviewers and author, merging held back until
 * approved (or overridden by the owner of main), the actions sent twice by the
 * offline queue done once, and BRANCH_REVIEW webhooks.
 */

let server: TestServer;
let hookServer: Server;
let hookUrl = '';
const hooks: any[] = [];

beforeAll(async () => {
  server = await testServer({ webhooks: { allowPrivateAddresses: true } });
  hookServer = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (body += chunk));
    req.on('end', () => {
      try {
        hooks.push(JSON.parse(body));
      } catch {
        // Not JSON.
      }
      res.writeHead(200);
      res.end('ok');
    });
  });
  await new Promise<void>((resolve) => hookServer.listen(0, '127.0.0.1', () => resolve()));
  const address = hookServer.address();
  hookUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/hook`;
}, 30_000);

afterAll(async () => {
  await server?.stop();
  await new Promise<void>((resolve) => hookServer.close(() => resolve()));
});

let tickMs = Date.now();
async function edit(docId: string, token: string, values: Record<string, unknown>, clientId = 'editorclient'): Promise<void> {
  const { socket } = await TestSocket.join(server, docId, { token }, clientId);
  const ops: Register[] = Object.entries(values).map(([k, v]) => ({ k, v, c: clock((tickMs += 1000), clientId) }));
  socket.send({ t: 'ops', id: 'e1', ops });
  await socket.next('ack');
  await socket.close();
}

/** An owner of main, the editor who makes the branch, two reviewers (an editor and a viewer), and someone outside. */
async function setUp(name: string) {
  const owner = await signUp(server, `${name}Owner`);
  const author = await signUp(server, `${name}Author`);
  const reviewer = await signUp(server, `${name}Reviewer`);
  const viewer = await signUp(server, `${name}Viewer`);
  const outsider = await signUp(server, `${name}Outsider`);
  const doc = await newDoc(server, owner.token, `${name} file`);
  for (const [who, role] of [
    [author, 'editor'],
    [reviewer, 'editor'],
    [viewer, 'viewer'],
  ] as const)
    await call(server, 'POST', `/api/documents/${doc.id}/members`, { token: owner.token, body: { email: who.user.email, role } });
  await edit(doc.id, owner.token, { 'n:rect:@': true, 'n:rect:type': 'RECTANGLE', 'n:rect:x': 10 }, 'ownerclient');
  const branch = (await call(server, 'POST', `/api/documents/${doc.id}/branches`, { token: author.token, body: { name: `${name} idea` } })).body;
  await edit(branch.id, author.token, { 'n:rect:x': 99 });
  return { owner, author, reviewer, viewer, outsider, doc, branch };
}

const review = (id: string, token: string) => call(server, 'GET', `/api/documents/${id}/review`, { token });
const ask = (id: string, token: string, body: Record<string, unknown>) => call(server, 'POST', `/api/documents/${id}/review`, { token, body });
const decide = (id: string, token: string, body: Record<string, unknown>) => call(server, 'POST', `/api/documents/${id}/review/decision`, { token, body });
const notes = async (token: string) => (await call(server, 'GET', '/api/notifications', { token })).body as { kind: string; docId: string; text: string; from: { name: string } }[];

describe('the status rule', () => {
  it('is draft until asked, then changes requested over approved over waiting', () => {
    expect(statusFrom(false, ['approved'])).toBe('draft');
    expect(statusFrom(true, ['pending', 'pending'])).toBe('in_review');
    expect(statusFrom(true, ['pending', 'approved'])).toBe('approved');
    expect(statusFrom(true, ['approved', 'changes_requested'])).toBe('changes_requested');
  });
});

describe('branch review', () => {
  it('is asked for by an editor, of people who can open the branch, who are told, and shows on the branch', async () => {
    const { owner, author, reviewer, viewer, outsider, branch } = await setUp('Ask');
    expect((await review(branch.id, author.token)).body).toMatchObject({ status: 'draft', reviewers: [], you: { canRequest: true, reviewer: false } });

    // Candidates: everyone with an account who can open the branch, but not the person asking.
    const candidates = (await call(server, 'GET', `/api/documents/${branch.id}/review/candidates`, { token: author.token })).body as { id: string }[];
    expect(candidates.map((c) => c.id).sort()).toEqual([owner.user.id, reviewer.user.id, viewer.user.id].sort());

    // A viewer may not ask; reviewers must be able to open the branch; not yourself alone.
    expect((await ask(branch.id, viewer.token, { reviewers: [reviewer.user.id] })).status).toBe(403);
    expect((await ask(branch.id, author.token, { reviewers: [outsider.user.id] })).status).toBe(400);
    expect((await ask(branch.id, author.token, { reviewers: ['nobody-at-all'] })).status).toBe(400);
    expect((await ask(branch.id, author.token, { reviewers: [author.user.id] })).status).toBe(400);
    expect((await ask(branch.id, author.token, { reviewers: 'everyone' })).status).toBe(400);
    expect((await ask(branch.id, author.token, { reviewers: [reviewer.user.id], note: 'x'.repeat(2001) })).status).toBe(400);
    expect((await review(branch.id, outsider.token)).status).toBe(403);

    const asked = await ask(branch.id, author.token, { reviewers: [reviewer.user.id, viewer.user.id], note: 'Bigger buttons, please look' });
    expect(asked.status).toBe(200);
    expect(asked.body).toMatchObject({ status: 'in_review', note: 'Bigger buttons, please look', requestedBy: { id: author.user.id }, mergeBlocked: true });
    expect(asked.body.reviewers.map((r: { user: { id: string }; state: string }) => [r.user.id, r.state])).toEqual([
      [reviewer.user.id, 'pending'],
      [viewer.user.id, 'pending'],
    ]);
    // The reviewers are told; the branch lists say where it stands.
    expect((await notes(reviewer.token))[0]).toMatchObject({ kind: 'review_request', docId: branch.id, text: 'Ask idea: Bigger buttons, please look', from: { name: 'AskAuthor' } });
    expect((await notes(viewer.token))[0]).toMatchObject({ kind: 'review_request' });
    expect((await call(server, 'GET', `/api/documents/${branch.id}/branch`, { token: viewer.token })).body.branch.review).toBe('in_review');
    expect((await review(branch.id, viewer.token)).body.you).toMatchObject({ reviewer: true, canRequest: false });
  });

  it('holds a merge back until approved, tells the author of each decision, and lets the owner of main override it', async () => {
    const { owner, author, reviewer, viewer, branch, doc } = await setUp('Decide');
    await ask(branch.id, author.token, { reviewers: [reviewer.user.id, viewer.user.id], note: '' });

    // In review: nobody but the owner of main merges, and the owner only by overriding.
    const preview = (await call(server, 'GET', `/api/documents/${branch.id}/merge`, { token: author.token })).body;
    expect(preview).toMatchObject({ review: 'in_review', canMerge: false, canOverride: false });
    expect((await call(server, 'GET', `/api/documents/${branch.id}/merge`, { token: owner.token })).body).toMatchObject({ canMerge: true, canOverride: true });
    expect((await call(server, 'POST', `/api/documents/${branch.id}/merge`, { token: author.token, body: {} })).status).toBe(409);
    expect((await call(server, 'POST', `/api/documents/${branch.id}/merge`, { token: author.token, body: { override: true } })).status).toBe(409);
    expect((await call(server, 'POST', `/api/documents/${branch.id}/merge`, { token: owner.token, body: {} })).status).toBe(409);

    // Only someone asked decides; changes need a comment.
    expect((await decide(branch.id, owner.token, { decision: 'approve' })).status).toBe(403);
    expect((await decide(branch.id, reviewer.token, { decision: 'maybe' })).status).toBe(400);
    expect((await decide(branch.id, reviewer.token, { decision: 'changes' })).status).toBe(400);
    const changes = await decide(branch.id, reviewer.token, { decision: 'changes', comment: 'The red is too loud' });
    expect(changes.body).toMatchObject({ status: 'changes_requested', mergeBlocked: true });
    expect((await notes(author.token))[0]).toMatchObject({ kind: 'review_changes', docId: branch.id, text: 'Decide idea: The red is too loud' });
    expect((await call(server, 'POST', `/api/documents/${branch.id}/merge`, { token: author.token, body: {} })).body.error).toMatch(/Changes were requested/);

    // Asked again after the fix: everyone waits again; one approval approves it.
    await edit(branch.id, author.token, { 'n:rect:x': 98 });
    expect((await ask(branch.id, author.token, { reviewers: [reviewer.user.id] })).body.status).toBe('in_review');
    const approved = await decide(branch.id, reviewer.token, { decision: 'approve', comment: 'Lovely' });
    expect(approved.body).toMatchObject({ status: 'approved', mergeBlocked: false, reviewers: [{ state: 'approved', comment: 'Lovely', changedSince: false }] });
    expect((await notes(author.token))[0]).toMatchObject({ kind: 'review_approved' });
    // Changed after approval: said, not refused.
    await edit(branch.id, author.token, { 'n:rect:y': 5 });
    expect((await review(branch.id, author.token)).body.reviewers[0].changedSince).toBe(true);
    // The history, oldest first.
    expect((await review(branch.id, author.token)).body.events.map((e: { action: string }) => e.action)).toEqual(['requested', 'changes_requested', 'requested', 'approved']);

    const merged = await call(server, 'POST', `/api/documents/${branch.id}/merge`, { token: author.token, body: {} });
    expect(merged.status).toBe(200);
    expect((await review(branch.id, author.token)).body.events.at(-1)).toMatchObject({ action: 'merged', by: { id: author.user.id } });
    // Merged: no more review.
    expect((await ask(branch.id, author.token, { reviewers: [reviewer.user.id] })).status).toBe(409);
    expect((await decide(branch.id, reviewer.token, { decision: 'approve' })).status).toBe(409);
    expect((await call(server, 'GET', `/api/documents/${doc.id}/registers`, { token: owner.token })).status).toBe(200);
  });

  it('is overridden by the owner of main, which is recorded and told to the author', async () => {
    const { owner, author, reviewer, branch } = await setUp('Override');
    await ask(branch.id, author.token, { reviewers: [reviewer.user.id] });
    const merged = await call(server, 'POST', `/api/documents/${branch.id}/merge`, { token: owner.token, body: { override: true } });
    expect(merged.status).toBe(200);
    const last = (await review(branch.id, author.token)).body.events.at(-1);
    expect(last).toMatchObject({ action: 'merged', by: { id: owner.user.id } });
    expect(last.text).toMatch(/without approval/);
    expect((await notes(author.token))[0]).toMatchObject({ kind: 'review_merged', docId: branch.id });
  });

  it('merges a branch nobody was asked to review as before, and can be withdrawn by who asked', async () => {
    const { owner, author, reviewer, viewer, branch } = await setUp('Withdraw');
    await ask(branch.id, author.token, { reviewers: [reviewer.user.id] });
    // A viewer of main who did not ask may not withdraw it.
    expect((await call(server, 'DELETE', `/api/documents/${branch.id}/review`, { token: viewer.token })).status).toBe(403);
    const withdrawn = await call(server, 'DELETE', `/api/documents/${branch.id}/review`, { token: author.token });
    expect(withdrawn.body).toMatchObject({ status: 'draft', reviewers: [], mergeBlocked: false });
    expect((await call(server, 'DELETE', `/api/documents/${branch.id}/review`, { token: author.token })).status).toBe(409);
    expect((await decide(branch.id, reviewer.token, { decision: 'approve' })).status).toBe(403);
    expect((await call(server, 'POST', `/api/documents/${branch.id}/merge`, { token: owner.token, body: {} })).status).toBe(200);
  });

  it('does a request or a decision sent again with the same actionId once', async () => {
    const { author, reviewer, branch } = await setUp('Again');
    const body = { reviewers: [reviewer.user.id], note: 'Once', actionId: 'offline-action-1' };
    await ask(branch.id, author.token, body);
    await ask(branch.id, author.token, body);
    expect((await notes(reviewer.token)).filter((n) => n.kind === 'review_request')).toHaveLength(1);
    await decide(branch.id, reviewer.token, { decision: 'approve', actionId: 'offline-action-2' });
    const again = await decide(branch.id, reviewer.token, { decision: 'approve', actionId: 'offline-action-2' });
    expect(again.body.events.map((e: { action: string }) => e.action)).toEqual(['requested', 'approved']);
    expect((await ask(branch.id, author.token, { ...body, actionId: 'bad id!' })).status).toBe(400);
  });

  it('refuses a file that is not a branch', async () => {
    const { owner, doc } = await setUp('NotBranch');
    expect((await review(doc.id, owner.token)).status).toBe(404);
  });

  it('fires BRANCH_REVIEW webhooks on the main file for each request, decision and merge', async () => {
    const { owner, author, reviewer, branch, doc } = await setUp('Hooked');
    const made = await call(server, 'POST', '/api/v1/webhooks', { token: owner.token, body: { event_type: 'BRANCH_REVIEW', file_key: doc.id, endpoint: hookUrl } });
    expect(made.status).toBe(201);
    await ask(branch.id, author.token, { reviewers: [reviewer.user.id], note: 'Have a look' });
    await decide(branch.id, reviewer.token, { decision: 'approve' });
    await call(server, 'POST', `/api/documents/${branch.id}/merge`, { token: author.token, body: {} });
    const mine = () => hooks.filter((h) => h.event_type === 'BRANCH_REVIEW' && h.branch_key === branch.id);
    const deadline = Date.now() + 8000;
    while (mine().length < 3 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mine().map((h) => [h.review_action, h.review_status])).toEqual([
      ['REQUESTED', 'IN_REVIEW'],
      ['APPROVED', 'APPROVED'],
      ['MERGED', 'APPROVED'],
    ]);
    expect(mine()[0]).toMatchObject({ file_key: doc.id, branch_name: 'Hooked idea', comment: 'Have a look', reviewers: [{ id: reviewer.user.id }], triggered_by: { id: author.user.id } });
  }, 20_000);
});
