// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApi } from './collab/api';
import { createFilesApi, type FileInfo } from './collab/files';
import type { Role, Workspace } from './collab/protocol';
import { WorkspacePage } from './ui/collab/HomeCollab';
import { failureText } from './ui/collab/SharedSelection';

/** Several shared files chosen at once in the file browser: how they are chosen, what each role may do, and what is said when some of it fails. */

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const person = { id: 'u1', name: 'Ana Lima', color: '#0d99ff' };
const workspace = { id: 'w1', name: 'Studio', role: 'editor', memberCount: 2, createdAt: '2026-11-10T00:00:00.000Z' } as unknown as Workspace;

function shared(id: string, name: string, role: Role, extra: Partial<FileInfo> = {}): FileInfo {
  return {
    id, name, role, workspaceId: 'w1', linkAccess: 'none', owner: person, createdAt: '2026-11-10T00:00:00.000Z', updatedAt: '2026-11-10T00:00:00.000Z',
    projectId: null, projectName: null, workspaceName: 'Studio', favorite: false, openedAt: null, mainId: null, branches: [], ...extra,
  };
}

function show(list: FileInfo[], refuse: Record<string, string> = {}) {
  const sent: string[] = [];
  const opened: string[] = [];
  const fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? 'GET';
    if (method === 'GET') {
      if (url === '/api/workspaces/w1/files') return Response.json(list);
      if (url === '/api/workspaces') return Response.json([workspace, { ...workspace, id: 'w2', name: 'Other' }]);
      if (url === '/api/workspaces/w1/projects') return Response.json([{ id: 'p1', workspaceId: 'w1', name: 'Launch', createdAt: '', fileCount: 0 }]);
      return Response.json([]);
    }
    const line = `${method} ${url}${typeof init.body === 'string' && init.body !== '{}' ? ` ${init.body}` : ''}`;
    sent.push(line);
    for (const [part, error] of Object.entries(refuse)) if (url.includes(part)) return Response.json({ error }, { status: 403 });
    return Response.json({ id: 'made' });
  };
  const options = { auth: () => ({ token: 't', guestToken: null }), fetch: fetch as typeof globalThis.fetch };
  render(<WorkspacePage api={createApi(options)} files={createFilesApi(options)} workspace={workspace} meId="u1" onOpenDoc={(doc) => opened.push(doc.id)} onChanged={() => undefined} onGone={() => undefined} onNavigate={() => undefined} />);
  return { sent, opened };
}

const box = (name: string): HTMLElement => screen.getByRole('checkbox', { name: `Select ${name}` });
const bar = (): HTMLElement => screen.getByRole('toolbar', { name: 'Selected files' });
const checked = (): string[] => screen.getAllByRole('checkbox').filter((entry) => entry.getAttribute('aria-checked') === 'true').map((entry) => entry.getAttribute('aria-label')!.replace('Select ', ''));

describe('choosing several shared files', () => {
  const four = [shared('a', 'Alpha', 'owner'), shared('b', 'Beta', 'owner'), shared('c', 'Gamma', 'editor'), shared('d', 'Delta', 'viewer')].map((file, index) => ({ ...file, updatedAt: `2026-11-${20 - index}T00:00:00.000Z` }));

  it('is done as on this device: the box, Ctrl and Shift with a click, Ctrl+A, Escape; a plain click opens', async () => {
    const { opened } = show(four);
    await screen.findByRole('list', { name: 'Shared files' });
    expect(screen.queryByRole('toolbar', { name: 'Selected files' })).toBeNull();
    fireEvent.click(box('Alpha'));
    fireEvent.click(screen.getByRole('button', { name: 'Open Gamma' }), { shiftKey: true });
    expect(checked()).toEqual(['Alpha', 'Beta', 'Gamma']);
    fireEvent.click(screen.getByRole('button', { name: 'Open Beta' }), { ctrlKey: true });
    expect(checked()).toEqual(['Alpha', 'Gamma']);
    expect(opened).toEqual([]);
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a', ctrlKey: true });
    expect(within(bar()).getByText('4 selected')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(checked()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Open Beta' }));
    expect(opened).toEqual(['b']);

    // The same in the list view.
    fireEvent.click(screen.getByRole('radio', { name: 'List view' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Delta' }), { metaKey: true });
    fireEvent.click(box('Beta'));
    expect(checked().sort()).toEqual(['Beta', 'Delta']);
    expect(opened).toEqual(['b']);
  });

  it('says that the files are in the trash also when none is left to list', async () => {
    const list = [shared('a', 'Alpha', 'owner'), shared('b', 'Beta', 'owner')];
    const { sent } = show(list);
    await screen.findByRole('list', { name: 'Shared files' });
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'Delete' });
    list.length = 0;
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete 2 files' }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Shared files' })).toBeNull());
    expect(sent).toHaveLength(2);
    expect(screen.getByRole('status').textContent).toBe('2 files moved to the trash');
  });

  it('moves only what one may edit and deletes only what one owns, and says what is left out', async () => {
    const { sent } = show(four);
    await screen.findByRole('list', { name: 'Shared files' });
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a', ctrlKey: true });
    fireEvent.click(within(bar()).getByRole('button', { name: 'Move to…' }));
    const move = await screen.findByRole('dialog', { name: 'Move 3 files' });
    expect(move.textContent).toContain('1 of the 4 chosen stay where they are: only the editors of a file can do this.');
    await within(move).findByRole('option', { name: 'Launch' });
    fireEvent.change(within(move).getByLabelText('Project'), { target: { value: 'p1' } });
    fireEvent.click(within(move).getByRole('button', { name: 'Move' }));
    await screen.findByText('3 files moved');
    expect(sent).toEqual(['a', 'b', 'c'].map((id) => `POST /api/documents/${id}/move {"workspaceId":"w1","projectId":"p1"}`));

    sent.length = 0;
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'Delete' });
    const confirm = await screen.findByRole('dialog', { name: 'Delete shared files' });
    expect(confirm.textContent).toContain('2 of the 4 chosen stay where they are: only the owner of a file can do this.');
    expect(sent).toEqual([]);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete 2 files' }));
    await screen.findByText('2 files moved to the trash');
    expect(sent).toEqual(['POST /api/documents/a/trash', 'POST /api/documents/b/trash']);
  });

  it('offers a viewer no move and no delete', async () => {
    show([shared('d', 'Delta', 'viewer')]);
    await screen.findByRole('list', { name: 'Shared files' });
    fireEvent.click(box('Delta'));
    const disabled = (name: string): boolean => (within(bar()).getByRole('button', { name }) as HTMLButtonElement).disabled;
    expect([disabled('Duplicate'), disabled('Add to favorites'), disabled('Move to…'), disabled('Move to trash…')]).toEqual([false, false, true, true]);
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('carries on past a file that fails, names it with the reason, and keeps it chosen', async () => {
    const { sent } = show(four, { '/b/': 'Viewers may not copy this file' });
    await screen.findByRole('list', { name: 'Shared files' });
    for (const name of ['Alpha', 'Beta', 'Gamma']) fireEvent.click(box(name));
    fireEvent.click(within(bar()).getByRole('button', { name: 'Duplicate' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Done for 2 of 3 files. Not done: “Beta”: Viewers may not copy this file');
    expect(sent).toHaveLength(3);
    await waitFor(() => expect(checked()).toEqual(['Beta']));
  });

  it('names at most five files that failed', () => {
    const failed = Array.from({ length: 7 }, (_, i) => ({ file: shared(`f${i}`, `F${i}`, 'owner'), reason: 'No.' }));
    expect(failureText({ done: [], failed })).toMatch(/^Done for 0 of 7 files\. Not done: “F0”: No\..*“F4”: No\. And 2 more\.$/);
    expect(failureText({ done: [], failed: [] })).toBeNull();
  });
});
