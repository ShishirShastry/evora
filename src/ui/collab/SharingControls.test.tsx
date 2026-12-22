// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createApi } from '../../collab/api';
import type { DocInfo, Role } from '../../collab/protocol';
import type { SharingSettings } from '../../collab/sharing';
import { AccessGate } from './AccessGate';
import { GuestPrompt } from './Screens';
import { DocumentShareDialog } from './ShareDialog';

/**
 * The Share dialog's sharing controls (prototype-only link, password, expiry,
 * embed code and sites, viewers who may not copy, requests for access,
 * transfer of ownership) and what someone refused is offered (AccessGate).
 */

afterEach(cleanup);

const info: DocInfo = {
  id: 'd1',
  name: 'Landing page',
  workspaceId: 'w1',
  role: 'owner',
  linkAccess: 'view',
  owner: { id: 'u1', name: 'Ana Lima', color: '#0d99ff' },
  createdAt: '2026-11-17T10:00:00.000Z',
  updatedAt: '2026-11-17T10:00:00.000Z',
};

const members = {
  members: [
    { user: { id: 'u1', name: 'Ana Lima', email: 'ana@example.com', color: '#0d99ff' }, role: 'owner' },
    { user: { id: 'u2', name: 'Bob Stone', email: 'bob@example.com', color: '#14ae5c' }, role: 'viewer' },
  ],
  pending: [],
};

type Sent = { method: string; url: string; body: unknown };

function server() {
  const sent: Sent[] = [];
  let settings: SharingSettings = { linkScope: 'file', hasPassword: false, expiresAt: null, embed: 'off', embedOrigins: [], restrictViewers: false };
  let requests = [{ id: 'r1', docId: 'd1', user: { id: 'u9', name: 'Cleo Park', color: '#f24822', email: 'cleo@example.com' }, role: 'editor', message: 'For the review', status: 'pending', createdAt: '2026-11-17T10:00:00.000Z' }];
  const api = createApi({
    auth: () => ({ token: 'session', guestToken: null }),
    fetch: async (url, init) => {
      const method = init.method ?? 'GET';
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      sent.push({ method, url, body });
      if (url === '/api/documents/d1/members') return Response.json(members);
      if (url === '/api/workspaces/w1/members') return Response.json({ members: members.members, pending: [] });
      if (url === '/api/documents/d1/sharing' && method === 'GET') return Response.json({ scope: 'file', copyRestricted: false, canManage: true, settings });
      if (url === '/api/documents/d1/sharing' && method === 'PATCH') {
        const { password, ...rest } = body as Record<string, unknown>;
        settings = { ...settings, ...(rest as Partial<SharingSettings>), ...(password !== undefined ? { hasPassword: password !== null } : {}) };
        return Response.json({ scope: 'file', copyRestricted: false, canManage: true, settings });
      }
      if (url === '/api/documents/d1/access-requests') return Response.json(requests);
      if (url === '/api/access-requests/r1/grant' || url === '/api/access-requests/r1/deny') {
        requests = [];
        return Response.json({ id: 'r1', status: url.endsWith('grant') ? 'granted' : 'denied' });
      }
      if (url === '/api/documents/d1/transfer') return Response.json({ ...info, role: 'editor', owner: { id: 'u2', name: 'Bob Stone', color: '#14ae5c' } });
      return Response.json({ error: 'Not found' }, { status: 404 });
    },
  });
  return { api, sent, patches: () => sent.filter((s) => s.method === 'PATCH').map((s) => s.body) };
}

function show(role: Role) {
  const s = server();
  const changed: DocInfo[] = [];
  render(<DocumentShareDialog api={s.api} info={info} role={role} meId="u1" origin="https://evora.example/" onInfo={(next) => changed.push(next)} onClose={() => undefined} />);
  return { ...s, changed };
}

describe('the Share dialog’s sharing controls', () => {
  it('sets the link to open the prototype only, a password, an expiry, and keeps viewers from copying', async () => {
    const { patches } = show('owner');
    const scope = await screen.findByLabelText('What the link opens');
    fireEvent.change(scope, { target: { value: 'prototype' } });
    await waitFor(() => expect(patches()).toEqual([{ linkScope: 'prototype' }]));

    fireEvent.change(screen.getByLabelText('Link password'), { target: { value: 'open sesame' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    expect(await screen.findByText(/Password set/)).toBeTruthy();
    expect(patches()[1]).toEqual({ password: 'open sesame' });
    // The password typed is not kept in the field.
    expect(screen.getByLabelText('Link password')).toHaveProperty('value', '');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(patches()[2]).toEqual({ password: null }));

    fireEvent.change(screen.getByLabelText('Link expires at'), { target: { value: '2030-01-02T03:04' } });
    await waitFor(() => expect(patches()[3]).toEqual({ expiresAt: new Date('2030-01-02T03:04').toISOString() }));
    fireEvent.click(await screen.findByText('Never'));
    await waitFor(() => expect(patches()[4]).toEqual({ expiresAt: null }));

    const restrict = screen.getByLabelText(/Viewers can’t copy, export or use Dev Mode/);
    fireEvent.click(restrict);
    await waitFor(() => expect(patches()[5]).toEqual({ restrictViewers: true }));
    expect(restrict).toHaveProperty('checked', true);
  }, 30_000);

  it('turns embedding on for listed sites and gives the embed code of the prototype or the file', async () => {
    const { patches } = show('editor');
    fireEvent.change(await screen.findByLabelText('Who may embed'), { target: { value: 'listed' } });
    await waitFor(() => expect(patches()).toEqual([{ embed: 'listed' }]));
    const sites = await screen.findByRole('textbox', { name: 'Allowed sites' });
    fireEvent.change(sites, { target: { value: 'not a site' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save sites' }));
    expect(await screen.findByText(/Not a site address: not/)).toBeTruthy();
    fireEvent.change(sites, { target: { value: 'https://Blog.example.com/\nhttp://localhost:3000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save sites' }));
    await waitFor(() => expect(patches()[1]).toEqual({ embedOrigins: ['https://blog.example.com', 'http://localhost:3000'] }));
    const code = screen.getByRole('textbox', { name: 'Embed code' }) as HTMLInputElement;
    expect(code.value).toBe('<iframe style="border: 1px solid rgba(0, 0, 0, 0.1);" width="800" height="450" src="https://evora.example/embed/d1?mode=prototype" allowfullscreen></iframe>');
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Embed what' })).getByRole('radio', { name: 'File' }));
    expect(code.value).toContain('src="https://evora.example/embed/d1?mode=file"');
    // An editor does not transfer the file.
    expect(screen.queryByRole('region', { name: 'Transfer ownership' })).toBeNull();
  }, 30_000);

  it('lists requests for access and grants one with the role chosen', async () => {
    const { sent } = show('owner');
    const list = await screen.findByRole('region', { name: 'Requests for access' });
    expect(within(list).getByText('Cleo Park')).toBeTruthy();
    expect(within(list).getByText('“For the review”')).toBeTruthy();
    fireEvent.change(within(list).getByRole('combobox', { name: 'Role for Cleo Park' }), { target: { value: 'viewer' } });
    fireEvent.click(within(list).getByRole('button', { name: 'Grant' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Requests for access' })).toBeNull());
    expect(sent.find((s) => s.url === '/api/access-requests/r1/grant')?.body).toEqual({ role: 'viewer' });
  }, 30_000);

  it('transfers ownership to a member after asking to confirm', async () => {
    const { sent, changed } = show('owner');
    const section = await screen.findByRole('region', { name: 'Transfer ownership' });
    await within(section).findByRole('option', { name: /Bob Stone/ });
    fireEvent.change(within(section).getByRole('combobox', { name: 'New owner' }), { target: { value: 'u2' } });
    fireEvent.click(within(section).getByRole('button', { name: 'Transfer' }));
    expect(sent.some((s) => s.url === '/api/documents/d1/transfer')).toBe(false);
    fireEvent.click(within(section).getByRole('button', { name: 'Yes, transfer' }));
    expect(await screen.findByText('Bob Stone now owns this file.')).toBeTruthy();
    expect(sent.find((s) => s.url === '/api/documents/d1/transfer')?.body).toEqual({ userId: 'u2' });
    expect(changed[0]?.owner.id).toBe('u2');
  }, 30_000);

  it('is not shown to a viewer', async () => {
    const { sent } = show('viewer');
    await screen.findByText('Bob Stone');
    expect(screen.queryByRole('region', { name: 'Link settings' })).toBeNull();
    expect(sent.some((s) => s.url.endsWith('/sharing'))).toBe(false);
  });
});

function gateServer(status: { available?: boolean; passwordRequired: boolean; unlocked: boolean; expired: boolean } | null, wrongPassword = 'nope') {
  const sent: Sent[] = [];
  const api = createApi({
    auth: () => ({ token: null, guestToken: 'guest' }),
    fetch: async (url, init) => {
      const method = init.method ?? 'GET';
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      sent.push({ method, url, body });
      if (url === '/api/documents/d1/link') return status ? Response.json({ ...status, scope: 'file' }) : Response.json({ error: 'There is no such link' }, { status: 404 });
      if (url === '/api/documents/d1/unlock') return (body as { password: string }).password === wrongPassword ? Response.json({ error: 'That password is not right' }, { status: 403 }) : Response.json({ ok: true });
      if (url === '/api/documents/d1/access-requests') return Response.json({ id: 'r1', role: 'editor', status: 'pending' }, { status: 201 });
      return Response.json({ error: 'Not found' }, { status: 404 });
    },
  });
  return { api, sent };
}

describe('what someone without an account is offered first', () => {
  it('is only signing in, for a file that is not open to its link', async () => {
    const { api } = gateServer({ available: false, passwordRequired: false, unlocked: false, expired: false });
    render(<GuestPrompt docId="d1" api={api} signedOut onReady={() => undefined} onBack={() => undefined} />);
    expect(await screen.findByRole('region', { name: 'Sign in to open this file' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' }).className).toContain('ev-button-primary');
    expect(screen.queryByRole('button', { name: 'Continue as a guest' })).toBeNull();
  });

  it('is signing in before a guest’s name after signing out, and a guest’s name otherwise', async () => {
    const { api } = gateServer({ passwordRequired: false, unlocked: true, expired: false });
    const { unmount } = render(<GuestPrompt docId="d1" api={api} signedOut onReady={() => undefined} onBack={() => undefined} />);
    expect((await screen.findByRole('button', { name: 'Continue as a guest' })).className).not.toContain('ev-button-primary');
    expect(screen.getByRole('button', { name: 'Sign in' }).className).toContain('ev-button-primary');
    unmount();
    render(<GuestPrompt docId="d1" api={api} onReady={() => undefined} onBack={() => undefined} />);
    expect((await screen.findByRole('button', { name: 'Continue as a guest' })).className).toContain('ev-button-primary');
  });
});

describe('what someone refused a file is offered', () => {
  it('asks for the link’s password, says when it is wrong, and opens the file once it is right', async () => {
    const { api } = gateServer({ passwordRequired: true, unlocked: false, expired: false });
    let opened = 0;
    render(<AccessGate docId="d1" api={api} signedIn={false} onUnlocked={() => (opened += 1)} />);
    const field = await screen.findByLabelText('Password');
    fireEvent.change(field, { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('That password is not right')).toBeTruthy();
    fireEvent.change(field, { target: { value: 'open sesame' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(opened).toBe(1));
    // A guest cannot ask for access.
    expect(screen.getByText('Sign in to ask the owner for access.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('says that a link has expired, and sends a request for access with a note', async () => {
    const { api, sent } = gateServer({ passwordRequired: false, unlocked: true, expired: true });
    render(<AccessGate docId="d1" api={api} signedIn onUnlocked={() => undefined} />);
    expect(await screen.findByText(/This link has expired/)).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Access to ask for' }), { target: { value: 'editor' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Message to the owner' }), { target: { value: 'I am on the team' } });
    fireEvent.click(screen.getByRole('button', { name: 'Request access' }));
    expect(await screen.findByText(/Request sent/)).toBeTruthy();
    expect(sent.find((s) => s.url === '/api/documents/d1/access-requests')?.body).toEqual({ role: 'editor', message: 'I am on the team' });
  });

  it('offers only a request for access for a file without a link', async () => {
    const { api } = gateServer(null);
    render(<AccessGate docId="d1" api={api} signedIn onUnlocked={() => undefined} />);
    expect(await screen.findByRole('button', { name: 'Request access' })).toBeTruthy();
    expect(screen.queryByLabelText('Password')).toBeNull();
  });
});
