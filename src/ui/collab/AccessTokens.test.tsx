// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createTokensApi, type AccessTokenInfo } from '../../collab/tokens';
import { AccessTokensDialog } from './AccessTokens';

/**
 * Account settings ▸ Access tokens: a token is made with a name, scope and
 * expiry and shown once; the list shows each with its last four characters;
 * Revoke removes it. Against a stand-in server for the token routes.
 */

function server() {
  const tokens: AccessTokenInfo[] = [];
  const requests: { method: string; path: string; body: unknown }[] = [];
  const fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? 'GET';
    const path = input.replace(/^\/api/, '');
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ method, path, body });
    if (method === 'GET' && path === '/me/tokens') return Response.json(tokens);
    if (method === 'POST' && path === '/me/tokens') {
      const token = `evp_${'x'.repeat(39)}ab12`;
      const info: AccessTokenInfo = { id: `t${tokens.length + 1}`, name: body.name, scopes: body.scopes, hint: 'ab12', createdAt: new Date().toISOString(), expiresAt: body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 86_400_000).toISOString() : null, lastUsedAt: null };
      tokens.unshift(info);
      return Response.json({ ...info, token }, { status: 201 });
    }
    const revoke = /^\/me\/tokens\/(.+)$/.exec(path);
    if (method === 'DELETE' && revoke) {
      tokens.splice(tokens.findIndex((t) => t.id === revoke[1]), 1);
      return Response.json({});
    }
    return Response.json({ error: 'Not found' }, { status: 404 });
  };
  return { api: createTokensApi({ fetch, auth: () => ({ token: 'session', guestToken: null }) }), requests, tokens };
}

afterEach(cleanup);

describe('the access tokens dialog', () => {
  it('makes a token, shows it once, lists it and revokes it', async () => {
    const stand = server();
    render(<AccessTokensDialog onClose={() => undefined} api={stand.api} />);
    await screen.findByText('You have no access tokens.');
    fireEvent.change(screen.getByPlaceholderText('Build script'), { target: { value: 'Deploy bot' } });
    fireEvent.change(screen.getByLabelText('Scope'), { target: { value: 'write' } });
    fireEvent.change(screen.getByLabelText('Expires'), { target: { value: 'never' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make token' }));
    const shown = (await screen.findByLabelText('New token')) as HTMLInputElement;
    expect(shown.value).toMatch(/^evp_/);
    expect(stand.requests.find((r) => r.method === 'POST')?.body).toEqual({ name: 'Deploy bot', scopes: ['read', 'write'], expiresInDays: null });
    const list = await screen.findByRole('list', { name: 'Your access tokens' });
    expect(list.textContent).toContain('Deploy bot');
    expect(list.textContent).toContain('…ab12');
    expect(list.textContent).toContain('Read and write');
    expect(list.textContent).toContain('never expires');
    fireEvent.click(screen.getByRole('button', { name: 'Revoke Deploy bot' }));
    await waitFor(() => expect(stand.tokens).toHaveLength(0));
    await screen.findByText('You have no access tokens.');
  });

  it('asks for a name first', async () => {
    const stand = server();
    render(<AccessTokensDialog onClose={() => undefined} api={stand.api} />);
    await screen.findByText('You have no access tokens.');
    fireEvent.click(screen.getByRole('button', { name: 'Make token' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/name/);
    expect(stand.requests.some((r) => r.method === 'POST')).toBe(false);
  });
});
