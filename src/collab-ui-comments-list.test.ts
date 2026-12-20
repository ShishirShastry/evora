import { describe, expect, it } from 'vitest';
import type { Thread } from './collab/protocol';
import { withEmoji } from './ui/collab/Comments';
import { clusterPins, commentLink, involves, isUnread, listThreads, matchesQuery, unreadCount } from './ui/collab/commentList';

const thread = (id: string, extra: Partial<Thread> = {}, comments: [string, string, string?][] = [['u1', '2026-01-01T00:00:00Z']]): Thread => ({
  id,
  docId: 'd',
  pageId: 'p1',
  x: 0,
  y: 0,
  nodeId: null,
  resolved: false,
  createdAt: comments[0]?.[1] ?? '2026-01-01T00:00:00Z',
  comments: comments.map(([author, at, body], index) => ({
    id: `${id}-${index}`,
    threadId: id,
    author: { id: author, name: author === 'me' ? 'Me' : 'Ana Lúcia', color: '#000' },
    body: body ?? `comment ${id}`,
    mentions: body?.includes('(me)') ? ['me'] : [],
    createdAt: at,
    editedAt: null,
  })),
  ...extra,
});

describe('the Comments panel list', () => {
  it('works out unread from when a thread was last read, ignoring your own comments', () => {
    const t = thread('a', {}, [['u1', '2026-01-02T00:00:00Z'], ['me', '2026-01-03T00:00:00Z']]);
    expect(isUnread(t, undefined, 'me')).toBe(true);
    expect(isUnread(t, '2026-01-02T12:00:00Z', 'me')).toBe(false);
    expect(isUnread(thread('b', {}, [['me', '2026-01-02T00:00:00Z']]), undefined, 'me')).toBe(false);
    expect(unreadCount([t, thread('c', { resolved: true })], {}, 'me')).toBe(1);
  });

  it('narrows to your threads, this page, and a search across words and authors', () => {
    const mine = thread('m', {}, [['me', '2026-01-01T00:00:00Z']]);
    const mention = thread('n', { pageId: 'p2' }, [['u1', '2026-01-01T00:00:00Z', 'hey @[Me](me)']]);
    const other = thread('o', { pageId: 'p2' }, [['u1', '2026-01-01T00:00:00Z', 'Logo spacing']]);
    expect(involves(mine, 'me') && involves(mention, 'me') && !involves(other, 'me')).toBe(true);
    const base = { resolved: false, sort: 'recent' as const, query: '', meId: 'me', pageId: 'p2', reads: {} };
    expect(listThreads([mine, mention, other], { ...base, scope: 'mine' }).map((t) => t.id).sort()).toEqual(['m', 'n']);
    expect(listThreads([mine, mention, other], { ...base, scope: 'page' }).map((t) => t.id).sort()).toEqual(['n', 'o']);
    expect(listThreads([mine, mention, other], { ...base, scope: 'all', query: 'SPACING' }).map((t) => t.id)).toEqual(['o']);
    expect(matchesQuery(other, 'ana lucia')).toBe(true);
  });

  it('sorts by newest, oldest, unread first and position on the canvas', () => {
    const early = thread('early', { x: 300, y: 0 }, [['u1', '2026-01-01T00:00:00Z']]);
    const late = thread('late', { x: 0, y: 500 }, [['u1', '2026-01-05T00:00:00Z']]);
    const read = thread('read', { x: 0, y: 0 }, [['u1', '2026-01-09T00:00:00Z']]);
    const reads = { read: '2026-02-01T00:00:00Z', late: '2026-02-01T00:00:00Z' };
    const base = { resolved: false, scope: 'all' as const, query: '', meId: 'me', pageId: 'p1', reads };
    expect(listThreads([early, late, read], { ...base, sort: 'recent' }).map((t) => t.id)).toEqual(['read', 'late', 'early']);
    expect(listThreads([early, late, read], { ...base, sort: 'oldest' }).map((t) => t.id)).toEqual(['early', 'late', 'read']);
    expect(listThreads([early, late, read], { ...base, sort: 'unread' }).map((t) => t.id)).toEqual(['early', 'read', 'late']);
    expect(listThreads([early, late, read], { ...base, sort: 'position' }).map((t) => t.id)).toEqual(['read', 'early', 'late']);
  });

  it('clusters pins close together at low zoom only', () => {
    const points = [
      { x: 10, y: 10 },
      { x: 20, y: 14 },
      { x: 300, y: 300 },
    ];
    expect(clusterPins(points, (p) => p, 1)).toHaveLength(3);
    const clusters = clusterPins(points, (p) => p, 0.25);
    expect(clusters.map((c) => c.items.length).sort()).toEqual([1, 2]);
    expect(clusters.find((c) => c.items.length === 2)).toMatchObject({ x: 15, y: 12 });
  });

  it('makes comment links and turns shortcodes into emoji', () => {
    expect(commentLink('https://e.example/', 'doc 1', 't1')).toBe('https://e.example/#/doc/doc%201/comment/t1');
    expect(withEmoji('ship it :rocket: :nope:')).toBe('ship it \u{1F680} :nope:');
  });
});
