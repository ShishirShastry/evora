// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { savedLanguage } from '../i18n/language';
import { LANGUAGES } from '../i18n/languages';
import { LanguageDialog } from './LanguageDialog';

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete (globalThis as { evoraDesktop?: unknown }).evoraDesktop;
});

describe('LanguageDialog', () => {
  it('lists every language by its own name, with the one in use chosen', () => {
    render(<LanguageDialog onClose={() => undefined} />);
    expect(screen.getAllByRole('radio').map((radio) => radio.closest('label')?.textContent)).toEqual(LANGUAGES.map(({ name }) => name));
    expect((screen.getByRole('radio', { name: 'English' }) as HTMLInputElement).checked).toBe(true);
  });

  it('remembers the choice, tells the desktop app and reloads', () => {
    const reload = vi.fn(() => Promise.resolve());
    const setSettings = vi.fn();
    (globalThis as { evoraDesktop?: unknown }).evoraDesktop = { setSettings };
    render(<LanguageDialog onClose={() => undefined} reload={reload} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Français' }));
    expect(savedLanguage()).toBe('en');
    fireEvent.click(screen.getByRole('button', { name: 'Change language' }));
    expect(savedLanguage()).toBe('fr');
    expect(setSettings).toHaveBeenCalledWith({ language: 'fr' });
    expect(reload).toHaveBeenCalledOnce();
  });

  it('only closes when the language stays the same', () => {
    const reload = vi.fn(() => Promise.resolve());
    const onClose = vi.fn();
    render(<LanguageDialog onClose={onClose} reload={reload} />);
    fireEvent.click(screen.getByRole('button', { name: 'Change language' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
  });

  it('takes a language it does not know for English', () => {
    localStorage.setItem('evora:language', 'xx');
    expect(savedLanguage()).toBe('en');
  });
});
