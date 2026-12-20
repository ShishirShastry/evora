import { describe, expect, it } from 'vitest';
import { mainHasUpdates, type BranchInfo, type VersionsApi } from './collab/versions';
import { branchesOnTab } from './ui/versions/BranchDialogs';
import { sharedSource, VERSION_PAGE } from './ui/versions/source';

const branch = (id: string, status: BranchInfo['status'], by = 'u1', seqs: { baseSeq?: number; mainSeq?: number } = {}): BranchInfo => ({
  id,
  name: id,
  mainId: 'm',
  mainName: 'Main',
  status,
  baseSeq: seqs.baseSeq ?? 5,
  mainSeq: seqs.mainSeq,
  createdBy: { id: by, name: by, color: '#000' },
  createdAt: '',
  mergedAt: null,
  mergedBy: null,
});

describe('branch list tabs and "main has updates"', () => {
  it('splits branches into active, archived (merged or archived) and yours', () => {
    const list = [branch('a', 'open'), branch('b', 'merged'), branch('c', 'archived', 'me')];
    expect(branchesOnTab(list, 'active', 'me').map((b) => b.id)).toEqual(['a']);
    expect(branchesOnTab(list, 'archived', 'me').map((b) => b.id)).toEqual(['b', 'c']);
    expect(branchesOnTab(list, 'yours', 'me').map((b) => b.id)).toEqual(['c']);
  });

  it('says main has updates only for an open branch behind main', () => {
    expect(mainHasUpdates(branch('a', 'open', 'u', { baseSeq: 5, mainSeq: 9 }))).toBe(true);
    expect(mainHasUpdates(branch('a', 'open', 'u', { baseSeq: 9, mainSeq: 9 }))).toBe(false);
    expect(mainHasUpdates(branch('a', 'archived', 'u', { baseSeq: 5, mainSeq: 9 }))).toBe(false);
    expect(mainHasUpdates(branch('a', 'open'))).toBe(false);
  });
});

describe('shared version history: paging and duplicating', () => {
  const version = (n: number) => ({ id: `v${n}`, docId: 'd', kind: 'named' as const, name: `V${n}`, description: '', seq: n, author: null, createdAt: new Date(1_700_000_000_000 + n * 1000).toISOString() });

  it('reads a page at a time, and older pages before the oldest shown', async () => {
    const calls: unknown[][] = [];
    const api = {
      listVersions: async () => [],
      listVersionsPage: async (...args: unknown[]) => {
        calls.push(args);
        return [version(2), version(1)];
      },
      duplicateVersion: async () => ({ id: 'new', name: 'Copy' }),
    } as unknown as VersionsApi;
    const source = sharedSource('d', api, () => 'Doc');
    const first = await source.list();
    expect(calls[0]).toEqual(['d', VERSION_PAGE]);
    await source.older?.(first[1] as never);
    expect(calls[1]).toEqual(['d', VERSION_PAGE, Date.parse(version(1).createdAt)]);
    expect(await source.duplicate?.(first[0] as never)).toEqual({ message: 'Made “Copy” from V2.', href: '#/doc/new' });
  });

  it('reads everything at once from an API without pages, and offers no duplicate', async () => {
    const source = sharedSource('d', { listVersions: async () => [version(1)] } as unknown as VersionsApi, () => 'Doc');
    expect((await source.list()).map((v) => v.id)).toEqual(['v1']);
    expect(source.older).toBeUndefined();
    expect(source.duplicate).toBeUndefined();
  });
});
