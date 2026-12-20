// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { askPdfPassword, PdfPasswordDialog } from './PdfPasswordPrompt';

afterEach(cleanup);

describe('the PDF password prompt', () => {
  it('gives the password typed, says when the last one was wrong, and gives null when cancelled', () => {
    const done = vi.fn();
    const { rerender } = render(<PdfPasswordDialog fileName="Report.pdf" wrong={false} onDone={done} />);
    expect(screen.getByRole('dialog', { name: 'Password needed' }).textContent).toContain('“Report.pdf” is protected by a password');
    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByRole('button', { name: 'Open' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('PDF password'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(done).toHaveBeenLastCalledWith('secret');
    rerender(<PdfPasswordDialog fileName="Report.pdf" wrong onDone={done} />);
    expect(screen.getByRole('alert').textContent).toMatch(/not right/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(done).toHaveBeenLastCalledWith(null);
  });

  it('asks in a dialog of its own and takes it away when answered', async () => {
    const answer = askPdfPassword('Report.pdf')(true);
    await waitFor(() => expect(document.querySelector('[aria-label="PDF password"]')).not.toBeNull());
    fireEvent.change(document.querySelector('[aria-label="PDF password"]') as HTMLInputElement, { target: { value: 'pw' } });
    fireEvent.submit(document.querySelector('form#ev-pdf-password') as HTMLFormElement);
    await expect(answer).resolves.toBe('pw');
    await waitFor(() => expect(document.querySelector('[aria-label="PDF password"]')).toBeNull());
  });
});
