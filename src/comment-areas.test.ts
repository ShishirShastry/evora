import { describe, expect, it } from 'vitest';
import { addLayer, addReaction, approximateMeasurer, createDocument, DEFAULT_TRANSITION, getPages, getWorldBounds, newAction, newTrigger, patchNode, Player, STAGE_ID, type Document, type LayerPatch, type LayerType, type NodeId } from './core';
import { createApi } from './collab/api';
import { EMOJI_GROUPS, isReaction, searchEmoji } from './collab/emoji';
import type { Thread } from './collab/protocol';
import { besideComment, dragged } from './ui/collab/CommentArea';
import { areaOf, pinArea, threadAnchor } from './ui/collab/geometry';
import { createCollabSession } from './ui/collab/session';
import { stagePin, stagePlace } from './ui/prototype/stagePins';

/** Comments on an area, comments on the stage of a prototype, and the emoji to react with. */

const INSTANT = { ...DEFAULT_TRANSITION, type: 'INSTANT' as const };

/** A 200 × 300 screen that scrolls (its content is 600 high), with a card far down and a 100 × 60 overlay beside it. */
function file() {
  let doc: Document = createDocument('Areas');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const add = (type: LayerType, parent: NodeId, props: LayerPatch): NodeId => {
    const made = addLayer(doc, type, parent, props);
    doc = made.doc;
    return made.id;
  };
  const screen = add('FRAME', pageId, { x: 100, y: 50, width: 200, height: 300, clipsContent: true } as LayerPatch);
  const button = add('RECTANGLE', screen, { x: 20, y: 20, width: 100, height: 40 });
  const list = add('FRAME', screen, { x: 0, y: 100, width: 200, height: 150, clipsContent: true, overflow: 'VERTICAL' } as LayerPatch);
  const card = add('RECTANGLE', list, { x: 10, y: 400, width: 100, height: 50 });
  const overlay = add('FRAME', pageId, { x: 500, y: 0, width: 100, height: 60 });
  const label = add('RECTANGLE', overlay, { x: 10, y: 10, width: 50, height: 20 });
  doc = addReaction(doc, button, newTrigger('ON_CLICK'), [newAction('OPEN_OVERLAY', { destinationId: overlay, transition: INSTANT })])!.doc;
  return { doc, pageId, screen, button, list, card, overlay, label };
}
const thread = (at: Partial<Thread>): Thread => ({ id: 't', docId: 'd', pageId: 'p', x: 0, y: 0, nodeId: null, resolved: false, createdAt: '', comments: [], ...at });

describe('a comment on an area', () => {
  it('belongs to the smallest layer that holds it, or the outermost under it, or the page, and follows it', () => {
    const { doc, pageId, screen, button } = file();
    expect(pinArea(doc, pageId, { x: 125, y: 75, width: 30, height: 10 })).toEqual({ pageId, nodeId: button, x: 5, y: 5, width: 30, height: 10 });
    expect(pinArea(doc, pageId, { x: 110, y: 60, width: 120, height: 60 })).toMatchObject({ nodeId: screen, x: 10, y: 10 });
    // Reaching out of the screen on one side, it is still the screen's.
    expect(pinArea(doc, pageId, { x: 90, y: 60, width: 150, height: 60 })).toMatchObject({ nodeId: screen, x: -10, y: 10, width: 150 });
    expect(pinArea(doc, pageId, { x: -90, y: -60, width: 20, height: 20 })).toMatchObject({ nodeId: null, x: -90, y: -60 });
    const pin = thread(pinArea(doc, pageId, { x: 110, y: 60, width: 120, height: 60 }));
    expect(threadAnchor(patchNode(doc, screen, { x: 1000 } as never), pin)).toEqual({ x: 1010, y: 60 });
  });

  it('shows as a pin when its size is none', () => {
    expect(areaOf(thread({ width: 3, height: 4 }))).toEqual({ width: 3, height: 4 });
    for (const size of [{}, { width: 5 }, { width: 0, height: 5 }, { width: Number.NaN, height: 5 }, { width: 1e12, height: 5 }, { width: '5', height: '5' } as never]) expect(areaOf(thread(size))).toBeNull();
  });

  it('is moved as a whole and resized by a corner, never turned inside out', () => {
    const rect = { x: 10, y: 10, width: 50, height: 40 };
    const all = { left: true, top: true, right: true, bottom: true };
    expect(dragged(rect, all, 5, -5)).toEqual({ x: 15, y: 5, width: 50, height: 40 });
    expect(dragged(rect, { ...all, left: false, top: false }, 5, -5)).toEqual({ x: 10, y: 10, width: 55, height: 35 });
    expect(dragged(rect, { ...all, right: false, bottom: false }, 500, 5)).toEqual({ x: 52, y: 15, width: 8, height: 35 });
  });

  it('has its card beside it where there is room', () => {
    const size = { width: 1000, height: 600 };
    expect(besideComment({ x: 100, y: 100 }, { x: 100, y: 100, width: 300, height: 50 }, size, 300)).toEqual({ left: 412, top: 72 });
    expect(besideComment({ x: 500, y: 100 }, { x: 500, y: 100, width: 300, height: 50 }, size, 300).left).toBe(188);
    expect(besideComment({ x: 300, y: 100 }, { x: 300, y: 100, width: 400, height: 50 }, size, 300).left).toBe(size.width - 308);
    expect(besideComment({ x: 100, y: 100 }, null, size, 300).left).toBe(122);
  });

  it('is posted, moved and read with its size, and with the frame of the link', async () => {
    const calls: string[] = [];
    const api = createApi({
      auth: () => ({ token: 't', guestToken: null }),
      fetch: async (url, init) => {
        calls.push(`${init.method} ${url} ${String(init.body ?? '')}`);
        // As the server answers when the link's own frame is all that leads to the thread: without its place.
        if (init.method === 'PATCH') return Response.json(thread({ id: 'a', pageId: '', nodeId: null, resolved: true }));
        return Response.json(init.method === 'GET' ? [thread({ id: 'a', nodeId: 'n' })] : thread({ id: 'a', nodeId: 'n' }));
      },
    });
    const session = createCollabSession({ docId: 'd', api, start: 'f 1' });
    await session.postThread({ pageId: 'p', nodeId: 'n', x: 1, y: 2, width: 3, height: 4 }, 'Hi');
    await session.setResolved('a', true);
    expect(session.store.getState().threads.a).toMatchObject({ pageId: 'p', nodeId: 'n', resolved: true });
    await session.refreshThreads();
    expect(session.store.getState().threads.a).toMatchObject({ resolved: false });
    expect(calls).toEqual([
      'POST /api/documents/d/threads?start=f%201 {"pageId":"p","nodeId":"n","x":1,"y":2,"width":3,"height":4,"body":"Hi"}',
      'PATCH /api/threads/a {"resolved":true}',
      'GET /api/documents/d/threads?start=f%201 ',
    ]);
  });
});

describe('comments on the stage of a prototype', () => {
  const play = (doc: Document, startId: NodeId): Player => {
    const player = new Player({ doc, startId, measurer: approximateMeasurer, viewport: null });
    player.advance(0);
    player.restart();
    return player;
  };

  it('are kept on the layer pressed, in the same place as on the canvas', () => {
    const { doc, pageId, screen, button } = file();
    const player = play(doc, screen);
    const pin = stagePin(doc, player.stage(), player.screenId, { x: 30, y: 45 });
    expect(pin).toEqual({ pageId, nodeId: button, x: 10, y: 25 });
    expect(threadAnchor(doc, thread(pin!))).toEqual({ x: 130, y: 95 });
    expect(stagePlace(doc, player.stage(), player.size, thread(pin!))).toEqual({ x: 30, y: 45, area: null });
    expect(stagePin(doc, player.stage(), player.screenId, { x: 0, y: 0, width: 200, height: 80 })).toEqual({ pageId, nodeId: screen, x: 0, y: 0, width: 200, height: 80 });
  });

  it('go with what is scrolled, and are not seen once it is out of view', () => {
    const { doc, pageId, screen, card } = file();
    const player = play(doc, screen);
    const pin = thread({ pageId, nodeId: card, x: 5, y: 5 });
    const area = thread({ ...pin, width: 60, height: 40 });
    expect(stagePlace(doc, player.stage(), player.size, pin)).toBeNull();
    expect(stagePlace(doc, player.stage(), player.size, area)).toBeNull();
    player.wheel({ x: 50, y: 150 }, 0, 280);
    const box = getWorldBounds(player.stage(), card);
    expect(box.y).toBeLessThan(250);
    expect(stagePlace(doc, player.stage(), player.size, pin)).toMatchObject({ x: 15, y: box.y + 5 });
    // An area is cut to what is seen of it.
    expect(stagePlace(doc, player.stage(), player.size, area)?.area).toEqual({ x: 15, y: box.y + 5, width: 60, height: Math.min(40, 250 - box.y - 5) });
    expect(stagePin(doc, player.stage(), player.screenId, { x: 20, y: box.y + 10 })).toMatchObject({ nodeId: card, x: 10, y: 10 });
  });

  it('are found in an overlay while it is open, and hidden under it', () => {
    const { doc, pageId, screen, overlay, label, button } = file();
    const player = play(doc, screen);
    const inOverlay = thread({ pageId, nodeId: label, x: 2, y: 2 });
    // The overlay is in the middle of the screen: 50 to 150 across, 120 to 180 down.
    const under = thread({ pageId, nodeId: screen, x: 100, y: 150 });
    expect(stagePlace(doc, player.stage(), player.size, inOverlay)).toBeNull();
    expect(stagePlace(doc, player.stage(), player.size, under)).not.toBeNull();
    player.pointerDown({ x: 30, y: 30 });
    player.pointerUp({ x: 30, y: 30 });
    expect(player.overlays).toEqual([overlay]);
    expect(stagePlace(doc, player.stage(), player.size, inOverlay)).toMatchObject({ x: 62, y: 132 });
    expect(stagePlace(doc, player.stage(), player.size, under)).toBeNull();
    expect(stagePlace(doc, player.stage(), player.size, thread({ pageId, nodeId: button, x: 1, y: 1 }))).not.toBeNull();
    expect(stagePin(doc, player.stage(), player.screenId, { x: 65, y: 135 })).toMatchObject({ nodeId: label, x: 5, y: 5 });
  });

  it('on another screen, a hidden layer or the page away from the screen are not shown; on the page under it they are', () => {
    const { doc, pageId, screen, button, label } = file();
    const hidden = patchNode(doc, button, { visible: false });
    const place = (from: Document, at: Partial<Thread>) => stagePlace(from, play(from, screen).stage(), { width: 200, height: 300 }, thread({ pageId, ...at }));
    expect(place(hidden, { nodeId: button, x: 1, y: 1 })).toBeNull();
    expect(place(doc, { nodeId: label })).toBeNull();
    expect(place(doc, { x: 20, y: 20 })).toBeNull();
    expect(place(doc, { x: 120, y: 80 })).toEqual({ x: 20, y: 30, area: null });
    expect(place(doc, { nodeId: 'gone', x: 120, y: 80 })).toEqual({ x: 20, y: 30, area: null });
    expect(play(doc, screen).stage().nodes[STAGE_ID]).toBeDefined();
  });
});

describe('the emoji to react with', () => {
  it('are each there once, with a name, and found by it', () => {
    const all = EMOJI_GROUPS.flatMap((group) => group.entries);
    expect(all.length).toBeGreaterThan(800);
    expect(new Set(all.map((entry) => entry.emoji)).size).toBe(all.length);
    expect(all.every((entry) => entry.name.length > 1 && entry.emoji.length <= 3 && isReaction(entry.code))).toBe(true);
    const found = (query: string): string[] => searchEmoji(query).flatMap((group) => group.entries.map((entry) => entry.code));
    expect(found('parrot')).toEqual(['\u{1F99C}']);
    expect(found('rocket')).toContain('rocket');
    expect(found('+1')).toEqual(['+1']);
    expect(found('Smiling  CAT')).toContain('\u{1F63A}');
    expect(found('zzz nothing')).toEqual([]);
    expect(found('')).toHaveLength(all.length);
    expect(isReaction('toString')).toBe(false);
  });
});
