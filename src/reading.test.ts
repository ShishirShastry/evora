import { describe, expect, it } from 'vitest';
import { addLayer, approximateMeasurer, buildSite, createDocument, DEFAULT_TRANSITION, defaultSite, getPages, headingLevels, inReadingOrder, newAction, patchNode, Player, type Action, type Document, type LayerType, type NodeId, type TriggerType } from './core';

/** What a screen says to someone who cannot see it (core/scene/reading.ts): in the players and on websites. */

function screens(): { doc: Document; page: NodeId; add: (type: LayerType, parent: NodeId, props: Record<string, unknown>) => NodeId; on: (id: NodeId, action: Action, trigger?: TriggerType) => void; get: () => Document } {
  let doc = createDocument('Test');
  const page = getPages(doc)[0]!.id;
  return {
    doc,
    page,
    get: () => doc,
    add: (type, parent, props) => {
      const made = addLayer(doc, type, parent, props as never);
      doc = made.doc;
      return made.id;
    },
    on: (id, action, type = 'ON_CLICK') => {
      const node = doc.nodes[id] as { reactions: unknown[] };
      doc = patchNode(doc, id, { reactions: [...node.reactions, { id: `r${id}${node.reactions.length}`, trigger: { type }, actions: [action] }] } as never);
    },
  };
}

const act = (type: Action['type'], more: Partial<Action> = {}): Action => ({ ...newAction(type), transition: { ...DEFAULT_TRANSITION, type: 'INSTANT' }, ...more });

function shop(): { doc: Document; page: NodeId; home: NodeId; menu: NodeId; more: NodeId; open: NodeId; go: NodeId; close: NodeId; web: NodeId } {
  const { page, add, on, get } = screens();
  const home = add('FRAME', page, { name: 'Home', width: 400, height: 800 });
  // Made in another order than it is read in.
  const go = add('FRAME', home, { name: 'Button', x: 20, y: 600, width: 100, height: 40 });
  add('TEXT', go, { characters: 'See more', x: 10, y: 10, fontSize: 24 });
  add('TEXT', home, { characters: 'Fresh bread every morning, baked in the village since 1902.', x: 20, y: 200, fontSize: 14 });
  add('TEXT', home, { characters: 'Our breads', x: 20, y: 300, fontSize: 22 });
  add('TEXT', home, { characters: 'The bakery', x: 60, y: 20, fontSize: 40 });
  const open = add('RECTANGLE', home, { name: 'Menu', x: 20, y: 24, width: 30, height: 30 });
  const web = add('RECTANGLE', home, { name: 'Map', x: 200, y: 600, width: 40, height: 40 });
  add('RECTANGLE', home, { name: 'Loaves on a shelf', x: 20, y: 400, fills: [{ type: 'IMAGE', assetId: 'x', scaleMode: 'FILL', opacity: 1, visible: true }] });
  add('RECTANGLE', home, { name: 'Rectangle 9', x: 20, y: 700 });
  add('TEXT', home, { characters: 'Not shown', visible: false, x: 0, y: 0 });
  const menu = add('FRAME', page, { name: 'Menu overlay', x: 500, width: 200, height: 200 });
  const close = add('TEXT', menu, { characters: 'Close', x: 10, y: 100 });
  const more = add('FRAME', page, { name: 'More', x: 900, width: 400, height: 800 });
  on(go, act('NAVIGATE', { destinationId: more }));
  on(open, act('OPEN_OVERLAY', { destinationId: menu }));
  on(close, act('CLOSE_OVERLAY'));
  on(web, act('OPEN_LINK', { expression: 'https://example.com' }));
  // A look while the pointer is over or down is nothing a key can do.
  on(web, act('CHANGE_TO', { destinationId: more }), 'ON_PRESS');
  return { doc: get(), page, home, menu, more, open, go, close, web };
}

describe('a prototype is read', () => {
  it('in reading order, with headings, named pictures and what can be pressed', () => {
    const { doc, home } = shop();
    const player = new Player({ doc, startId: home, measurer: approximateMeasurer });
    const { items, overlay } = player.reading();
    expect(overlay).toBe(false);
    expect(items.map((item) => [item.kind, item.text, item.level])).toEqual([
      ['BUTTON', 'Menu', undefined],
      ['HEADING', 'The bakery', 1],
      ['TEXT', 'Fresh bread every morning, baked in the village since 1902.', undefined],
      ['HEADING', 'Our breads', 2],
      ['IMAGE', 'Loaves on a shelf', undefined],
      ['BUTTON', 'See more', undefined],
      ['LINK', 'Map', undefined],
    ]);
  });

  it('is pressed from the keyboard; an open overlay is all there is until it closes', () => {
    const { doc, home, menu, more, open, go, close, web } = shop();
    const player = new Player({ doc, startId: home, measurer: approximateMeasurer });
    expect(player.activate(open)).toBe(true);
    player.advance(1000);
    expect(player.reading()).toMatchObject({ rootId: menu, overlay: true, items: [{ kind: 'BUTTON', text: 'Close', id: close }] });
    expect(player.activate(close)).toBe(true);
    player.advance(2000);
    expect(player.reading().overlay).toBe(false);
    expect(player.activate(web)).toBe(true);
    expect(player.links).toEqual(['https://example.com']);
    expect(player.activate(go)).toBe(true);
    player.advance(3000);
    expect(player.screenId).toBe(more);
    // What is no longer there cannot be pressed.
    expect(player.activate(go)).toBe(false);
  });

  it('leaves out what has not come yet', () => {
    const { doc, home, go } = shop();
    const player = new Player({ doc, startId: home, measurer: approximateMeasurer });
    player.setVeil(new Map([[go, 0]]));
    expect(player.reading().items.some((item) => item.id === go)).toBe(false);
    expect(player.activate(go)).toBe(false);
  });

  it('keeps the order of Auto Layout, whatever is drawn where', () => {
    const { page, add, get } = screens();
    const frame = add('FRAME', page, { layoutMode: 'HORIZONTAL', width: 300, height: 100 });
    const a = add('RECTANGLE', frame, { y: 50 });
    const b = add('RECTANGLE', frame, { y: 0 });
    expect(inReadingOrder(get(), frame)).toEqual([a, b]);
  });
});

describe('a website', () => {
  it('has a main part, headings, and names for links that are only drawings', async () => {
    const { doc, page } = shop();
    const site = buildSite(doc, page, defaultSite(doc, page), { measurer: approximateMeasurer, reach: () => ({ left: 0, top: 0, right: 0, bottom: 0 }) as never, maskedBox: () => ({ x: 0, y: 0, width: 1, height: 1 }) });
    const html = site.pages[0]!.html;
    expect(html).toContain('<main class="screen');
    expect(html).toMatch(/<h1 [^>]*>The bakery<\/h1>/);
    expect(html).toMatch(/<h2 [^>]*>Our breads<\/h2>/);
    expect(html).toMatch(/<a [^>]*aria-label="Menu"/);
    expect(html).toMatch(/<a [^>]*aria-label="Map"/);
    // Words that are there are the name.
    expect(html).not.toContain('aria-label="Button"');
    expect(html.match(/<h[1-6]/g)).toHaveLength(2);
  });

  it('takes no long or ordinary text for a heading', () => {
    const { page, add, get } = screens();
    const frame = add('FRAME', page, { width: 800, height: 800 });
    add('TEXT', frame, { characters: 'word '.repeat(60), fontSize: 30 });
    const small = add('TEXT', frame, { characters: 'Small', fontSize: 14, y: 400 });
    expect(headingLevels(get(), frame).size).toBe(0);
    expect(headingLevels(patchNode(get(), small, { fontSize: 40 }), frame).get(small)).toBe(1);
  });
});
