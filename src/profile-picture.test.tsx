// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAccount, setAccount, setAccountStorage } from './collab/account';
import { ApiError, type EvoraApi } from './collab/api';
import type { User } from './collab/protocol';
import { Avatar } from './ui/collab/Avatar';
import { centred, cropSide, dragCrop, fitCrop } from './ui/collab/crop';
import { ProfilePictureDialog } from './ui/collab/ProfilePicture';

/**
 * Profile pictures in the app: which square of a picture is kept, an avatar
 * that goes back to initials when its picture cannot be had, and the dialog.
 */

const user: User = { id: 'u1', email: 'ana@example.com', name: 'Ana Lima', color: '#0d99ff', createdAt: '2026-11-17T10:00:00.000Z' };

beforeEach(() => {
  const kept = new Map<string, string>();
  setAccountStorage({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value), removeItem: (key) => void kept.delete(key) });
});
afterEach(() => {
  cleanup();
  setAccountStorage(null);
  vi.unstubAllGlobals();
});

describe('the square of a picture that is kept', () => {
  const wide = { width: 900, height: 300 };

  it('starts as the largest one in the middle', () => {
    expect(centred(wide)).toEqual({ x: 450, y: 150, zoom: 1 });
    expect(cropSide(wide, 1)).toBe(300);
  });

  it('follows the pointer and stays within the picture', () => {
    // 150 pixels of the screen show 300 of the picture, so each is worth two.
    expect(dragCrop(wide, centred(wide), { x: 50, y: 20 }, 150)).toEqual({ x: 350, y: 150, zoom: 1 });
    expect(dragCrop(wide, centred(wide), { x: 5000, y: 0 }, 150).x).toBe(150);
    expect(dragCrop(wide, centred(wide), { x: -5000, y: 0 }, 150).x).toBe(750);
  });

  it('is moved back within the picture when zooming out, and zooms only so far', () => {
    expect(fitCrop(wide, { x: 50, y: 290, zoom: 1 })).toEqual({ x: 150, y: 150, zoom: 1 });
    expect(fitCrop(wide, { ...centred(wide), zoom: 0.2 }).zoom).toBe(1);
    expect(fitCrop(wide, { ...centred(wide), zoom: 99 }).zoom).toBe(5);
  });
});

describe('an avatar', () => {
  it('shows the picture, and the initials when it cannot be loaded', () => {
    const { container, rerender } = render(<Avatar name="Ana Lima" color="#0d99ff" picture="one.webp" />);
    const image = container.querySelector('img') as HTMLImageElement;
    expect(image.getAttribute('src')).toBe('/api/pictures/one.webp');
    fireEvent.error(image);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe('AL');
    // A new picture gets its own chance.
    rerender(<Avatar name="Ana Lima" color="#0d99ff" picture="two.webp" />);
    expect(container.querySelector('img')).not.toBeNull();
  });

  it('is the initials without a picture', () => {
    const { container } = render(<Avatar name="Ana Lima" color="#0d99ff" />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe('AL');
  });
});

describe('the profile picture dialog', () => {
  it('removes the picture, also from the account kept on this device', async () => {
    setAccount({ token: 't', user: { ...user, picture: 'one.webp' } });
    expect(getAccount()?.user.picture).toBe('one.webp');
    const onClose = vi.fn();
    render(<ProfilePictureDialog user={{ ...user, picture: 'one.webp' }} onClose={onClose} api={{ removePicture: async () => user } as unknown as EvoraApi} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove picture' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(getAccount()?.user).not.toHaveProperty('picture');
  });

  it('says so when the team server is too old to keep one', async () => {
    const old = { removePicture: () => Promise.reject(new ApiError('Not found', 404)) } as unknown as EvoraApi;
    render(<ProfilePictureDialog user={{ ...user, picture: 'one.webp' }} onClose={() => undefined} api={old} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove picture' }));
    expect((await screen.findByRole('alert')).textContent).toContain('older version');
  });

  it('says so when the file is not a picture', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:one', revokeObjectURL: () => undefined }));
    render(<ProfilePictureDialog user={user} onClose={() => undefined} pick={async () => new File(['words'], 'notes.png', { type: 'image/png' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose a picture…' }));
    const image = await waitFor(() => {
      const found = document.querySelector('img[src="blob:one"]');
      if (!found) throw new Error('no picture yet');
      return found;
    });
    fireEvent.error(image);
    expect(screen.getByRole('alert').textContent).toContain('not a picture');
    expect(screen.getByRole('button', { name: 'Choose a picture…' })).toBeTruthy();
  });
});
