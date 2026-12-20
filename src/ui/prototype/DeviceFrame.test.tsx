// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccountStorage, setGuest, type KeyValueStore } from '../../collab/account';
import { createApi } from '../../collab/api';
import { createDocument, createLayer, getPages, type Document, type PrototypeSettings } from '../../core';
import { freshKeys } from '../../core/order';
import type { DocumentStorage } from '../../persistence/storage';
import { PrototypeScreen } from './PrototypeScreen';

/** 1.1: the presentation draws the page's device model round the screen, on its background. */

class MemoryKeyValues implements KeyValueStore {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

beforeEach(() => {
  setAccountStorage(new MemoryKeyValues());
  // jsdom has no layout or canvas: the stage is measured and painted in a real browser only.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  setAccountStorage(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const storage = { loadAsset: async () => null } as unknown as DocumentStorage;
const api = createApi({ auth: () => ({ token: null, guestToken: 'g' }), fetch: async () => Response.json({ error: 'Not found' }, { status: 404 }) });

function deviceDoc(settings: PrototypeSettings | undefined): { doc: Document; home: string } {
  const doc = createDocument('Device');
  const page = getPages(doc)[0]!;
  const [first] = freshKeys(1) as [string];
  const home = createLayer('FRAME', page.id, first, { name: 'Home', width: 412, height: 923 });
  return { doc: { ...doc, nodes: { ...doc.nodes, [page.id]: { ...page, ...(settings ? { prototypeSettings: settings } : {}) }, [home.id]: home } }, home: home.id };
}

function present(startId: string, doc: Document) {
  setGuest({ guestToken: 'g', guest: { id: 'g1', name: 'Alex', color: '#0d99ff' } } as Parameters<typeof setGuest>[0]);
  render(<PrototypeScreen source="shared" storage={storage} fileId="doc1" startId={startId} onExit={() => undefined} loadShared={async () => ({ doc })} api={api} />);
}

describe('device frames in the presentation', () => {
  it('draws the model of the prototype settings, on their background', async () => {
    const { doc, home } = deviceDoc({ device: 'PIXEL_9', orientation: 'PORTRAIT', model: 'green', background: { r: 1, g: 0, b: 0 }, scaling: 'FIT' });
    present(home, doc);
    await screen.findByRole('application', { name: 'Prototype' });
    const frame = document.querySelector('[data-device-frame]') as HTMLElement;
    expect(frame.dataset.device).toBe('PIXEL_9');
    expect(decodeURIComponent((frame.querySelector('img') as HTMLImageElement).src)).toContain('#bfd6c6');
    expect((screen.getByLabelText('Device') as HTMLSelectElement).value).toBe('SETTINGS');
    expect(screen.getByRole('option', { name: 'Pixel 9' })).toBeTruthy();
    expect(document.querySelector('[data-presentation-background]')?.getAttribute('data-presentation-background')).toBe('rgb(255, 0, 0)');
  });

  it('keeps the plain bezel of the older device setting, and draws no model when responsive', async () => {
    const { doc, home } = deviceDoc({ device: 'IPHONE_16', orientation: 'PORTRAIT', model: '', background: null, scaling: 'RESPONSIVE' });
    present(home, doc);
    await screen.findByRole('application', { name: 'Prototype' });
    expect(document.querySelector('[data-device-frame]')).toBeNull();
    expect(screen.getByRole('option', { name: 'Responsive' })).toBeTruthy();
    cleanup();
    const plain = deviceDoc(undefined);
    present(plain.home, plain.doc);
    await screen.findByRole('application', { name: 'Prototype' });
    expect(document.querySelector('[data-device-frame]')).toBeNull();
  });
});
