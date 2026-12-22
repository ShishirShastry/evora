// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { clearAccount, setAccount } from '../../collab/account';
import type { AuthResult } from '../../collab/protocol';
import { AccountMenu } from './AccountMenu';

afterEach(() => {
  cleanup();
  clearAccount();
});

const signIn = (): void => setAccount({ token: 't', user: { id: 'u1', email: 'ada@example.com', name: 'Ada', color: '#0d99ff', createdAt: '' } } as AuthResult);

describe('account settings', () => {
  it('open from the name in the account menu, lead to each setting and back, and close when signed out', async () => {
    signIn();
    render(<AccountMenu />);
    fireEvent.click(screen.getByRole('button', { name: 'Account: Ada' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ada' }));
    expect(screen.getByRole('dialog', { name: 'Account settings' }).textContent).toContain('ada@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Change password…' }));
    expect(screen.getByRole('dialog', { name: 'Change password' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('dialog', { name: 'Account settings' })).toBeTruthy();
    act(() => clearAccount());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    act(signIn);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
