import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { canvas, draw, layer, menu, newFile } from './v11-helpers';
import { hostSite, makeSite, SITE, type MadeSite, type Spec } from './website-helpers';

/**
 * What happens on a website when a visitor does something: hovered and
 * pressed variants, overlays, animations and the pages of a collection, in a
 * browser, with the policy each page carries itself.
 */

const transition = (props: Record<string, unknown> = {}): Record<string, unknown> => ({ type: 'SMART_ANIMATE', direction: 'LEFT', duration: 200, delay: 0, easing: 'EASE_OUT', bezier: [0.42, 0, 0.58, 1], ...props });
const on = (trigger: string, type: string, destinationId: string | null, props: Record<string, unknown> = {}): unknown => ({
  id: `${trigger}-${type}`,
  trigger: { type: trigger, delay: 0, key: '' },
  actions: [{ type, destinationId, transition: transition(), variableId: null, expression: '', then: [], otherwise: [], ...props }],
});
const text = (characters: string, props: Record<string, unknown> = {}): Spec => ({ type: 'TEXT', props: { characters, name: characters, fontSize: 16, ...props } });
const frame = (id: string, props: Record<string, unknown>, children: Spec[] = []): Spec => ({ type: 'FRAME', id, props: { name: id, fills: ['#ffffff'], ...props }, children });

async function visit(context: BrowserContext, site: MadeSite, path = '', errors: string[] = []): Promise<Page> {
  const visitor = await context.newPage();
  visitor.on('pageerror', (error) => errors.push(error.message));
  visitor.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await visitor.setViewportSize({ width: 800, height: 600 });
  await hostSite(visitor, site);
  await visitor.goto(SITE + path);
  return visitor;
}

const button = (id: string, state: string, fill: string, label: string, reactions: unknown[], props: Record<string, unknown> = {}): Spec =>
  frame(id, { kind: 'COMPONENT', variantProps: { State: state }, width: 140, height: 44, y: ['Rest', 'Hover', 'Down'].indexOf(state) * 60, fills: [fill], reactions, ...props }, [text(label, { x: 20, y: 10, fills: ['#ffffff'] })]);

test('a button changes while it is hovered, focused and pressed', async ({ page, context }) => {
  await page.goto('/');
  const set = (name: string, label: string): Spec =>
    frame(`${name}-set`, { kind: 'COMPONENT_SET', x: 2000, width: 200, height: 200 }, [
      button(`${name}-rest`, 'Rest', '#ff0000', 'Go', [on('MOUSE_ENTER', 'CHANGE_TO', `${name}-hover`)]),
      button(`${name}-hover`, 'Hover', '#0000ff', label, [on('ON_PRESS', 'CHANGE_TO', `${name}-down`)], { cornerRadius: 12 }),
      button(`${name}-down`, 'Down', '#00ff00', label, []),
    ]);
  const site = await makeSite(page, [
    frame('home', { width: 800, height: 600 }, [
      frame('alike', { kind: 'INSTANCE', componentId: 'a-rest', x: 40, y: 40, width: 140, height: 44, reactions: [on('ON_CLICK', 'NAVIGATE', 'about')] }),
      frame('other', { kind: 'INSTANCE', componentId: 'b-rest', x: 40, y: 140, width: 140, height: 44, reactions: [on('ON_CLICK', 'NAVIGATE', 'about')] }),
    ]),
    frame('about', { x: 1000, width: 800, height: 600, fills: ['#fde68a'] }),
    set('a', 'Go'),
    set('b', 'Go now'),
  ]);
  expect(site.notes).toEqual([]);
  const errors: string[] = [];
  const visitor = await visit(context, site, '', errors);
  const links = visitor.getByRole('link');
  await expect(links).toHaveCount(2);

  // The same element, changed by CSS.
  const one = links.first();
  await expect(one).toHaveCSS('background-color', 'rgb(255, 0, 0)');
  await one.hover();
  await expect(one).toHaveCSS('background-color', 'rgb(0, 0, 255)');
  await expect(one).toHaveCSS('border-radius', '12px');
  await visitor.mouse.down();
  await expect(one).toHaveCSS('background-color', 'rgb(0, 255, 0)');
  await expect(one).toHaveCSS('border-radius', '0px');
  await visitor.mouse.move(600, 500);
  await visitor.mouse.up();
  await expect(one).toHaveCSS('background-color', 'rgb(255, 0, 0)');

  // Another label: one look over the other.
  const two = links.nth(1);
  await expect(two.getByText('Go now').first()).toBeHidden();
  await two.hover();
  await expect(two.getByText('Go now').first()).toBeVisible();
  await expect(two.getByText('Go', { exact: true })).toBeHidden();
  await visitor.mouse.move(600, 500);
  await expect(two.getByText('Go', { exact: true })).toBeVisible();

  await visitor.reload();
  await visitor.keyboard.press('Tab');
  await expect(one).toBeFocused();
  await expect(one).toHaveCSS('background-color', 'rgb(0, 0, 255)');
  await visitor.keyboard.press('Enter');
  await expect(visitor).toHaveURL(`${SITE}about.html`);
  expect(errors).toEqual([]);
});

test('overlays open, swap and close, by the pointer and by the keyboard', async ({ page, context }) => {
  await page.goto('/');
  const at = (x: number, y: number, name: string, reaction: unknown, fill = '#1d4ed8'): Spec => frame(name, { x, y, width: 120, height: 40, fills: [fill], reactions: [reaction] }, [text(name, { x: 10, y: 10, fills: ['#ffffff'] })]);
  const overlay = { overlayBackground: { color: { r: 0, g: 0, b: 0 }, opacity: 0.5 }, overlayCloseOutside: true };
  const site = await makeSite(page, [
    frame('home', { width: 800, height: 1200 }, [
      at(20, 20, 'Open dialog', on('ON_CLICK', 'OPEN_OVERLAY', 'dialog', { transition: transition({ type: 'MOVE_IN', direction: 'TOP' }) })),
      at(200, 100, 'Open menu', on('ON_CLICK', 'OPEN_OVERLAY', 'menu', { overlayOffset: { x: 5, y: 44 }, transition: transition({ type: 'INSTANT' }) })),
      at(400, 20, 'Open note', on('ON_CLICK', 'OPEN_OVERLAY', 'note', { transition: transition({ type: 'DISSOLVE' }) })),
      at(20, 200, 'Elsewhere', on('ON_CLICK', 'OPEN_LINK', null, { expression: 'https://example.com/' })),
    ]),
    frame('dialog', { x: 1000, width: 300, height: 200, overlayPosition: 'CENTER', ...overlay }, [
      at(20, 20, 'Next', on('ON_CLICK', 'SWAP_OVERLAY', 'second')),
      at(20, 100, 'Close', on('ON_CLICK', 'CLOSE_OVERLAY', null)),
    ]),
    frame('second', { x: 1000, y: 400, width: 200, height: 100, overlayPosition: 'BOTTOM_RIGHT', ...overlay }, [at(20, 20, 'Done', on('ON_CLICK', 'CLOSE_OVERLAY', null))]),
    frame('menu', { x: 1000, y: 800, width: 160, height: 120, overlayPosition: 'MANUAL', overlayCloseOutside: true, overlayBackground: null }, [text('Menu item', { x: 10, y: 10 })]),
    frame('note', { x: 1000, y: 1200, width: 160, height: 60, overlayPosition: 'TOP_RIGHT', overlayCloseOutside: false, overlayBackground: null }, [at(10, 10, 'Dismiss', on('ON_CLICK', 'CLOSE_OVERLAY', null))]),
  ]);
  expect(site.notes).toEqual([]);
  // The overlays are part of the page that opens them, not pages.
  expect(Object.keys(site.files).sort()).toEqual(expect.arrayContaining(['index.html', 'style.css']));
  expect(Object.keys(site.files).filter((path) => path.endsWith('.html'))).toEqual(['index.html']);
  const errors: string[] = [];
  const visitor = await visit(context, site, '', errors);
  const dialog = (name: string) => visitor.getByRole('dialog', { name });
  await expect(visitor.getByRole('dialog')).toHaveCount(0);

  await visitor.getByRole('button', { name: 'Open dialog' }).click();
  await expect(dialog('dialog')).toBeVisible();
  await expect.poll(async () => dialog('dialog').boundingBox()).toEqual({ x: 250, y: 200, width: 300, height: 200 });
  await expect(dialog('dialog').getByRole('button', { name: 'Next' })).toBeFocused();
  // Everything behind is out of reach until it is closed.
  await visitor.keyboard.press('Tab');
  await expect(dialog('dialog').getByRole('button', { name: 'Close' })).toBeFocused();
  await visitor.keyboard.press('Shift+Tab');
  await visitor.keyboard.press('Space');
  await expect(dialog('dialog')).toHaveCount(0);
  await expect.poll(async () => dialog('second').boundingBox()).toEqual({ x: 600, y: 500, width: 200, height: 100 });
  await visitor.keyboard.press('Enter');
  await expect(visitor.getByRole('dialog')).toHaveCount(0);
  await expect(visitor.getByRole('button', { name: 'Open dialog' })).toBeFocused();
  await visitor.keyboard.press('Enter');
  await expect(dialog('dialog')).toBeVisible();
  await visitor.keyboard.press('Escape');
  await expect(visitor.getByRole('dialog')).toHaveCount(0);
  await expect(visitor.getByRole('button', { name: 'Open dialog' })).toBeFocused();

  // Inside it nothing closes; beside it does.
  await visitor.getByRole('button', { name: 'Open dialog' }).click();
  await expect.poll(async () => (await dialog('dialog').boundingBox())?.y).toBe(200);
  await visitor.mouse.click(500, 380);
  await expect(dialog('dialog')).toBeVisible();
  await visitor.mouse.click(700, 550);
  await expect(dialog('dialog')).toHaveCount(0);

  await visitor.getByRole('button', { name: 'Open menu' }).click();
  expect(await dialog('menu').boundingBox()).toEqual({ x: 205, y: 144, width: 160, height: 120 });
  await visitor.mouse.click(700, 550);
  await expect(dialog('menu')).toHaveCount(0);

  // One that is not over anything leaves the page in use.
  await visitor.getByRole('button', { name: 'Open note' }).click();
  await expect(dialog('note')).toBeVisible();
  await visitor.mouse.click(700, 550);
  await expect(dialog('note')).toBeVisible();
  await visitor.getByRole('button', { name: 'Open dialog' }).click();
  await visitor.keyboard.press('Escape');
  await dialog('note').getByRole('button', { name: 'Dismiss' }).click();
  await expect(visitor.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('animations run when the page loads and as they are scrolled to, unless less motion is asked for', async ({ page, context }) => {
  await page.goto('/');
  const track = (nodeId: string, property: string, ...values: [number, unknown][]): unknown => ({ nodeId, property, keyframes: values.map(([time, value]) => ({ time, value, easing: 'LINEAR' })) });
  const site = await makeSite(page, [
    frame('home', { width: 800, height: 2000, motion: { duration: 200, loop: false, trigger: 'ON_LOAD', delay: 0, tracks: [track('title', 'opacity', [0, 0], [200, 1]), track('title', 'y', [0, 100], [200, 40])] } }, [
      frame('title', { x: 40, y: 40, width: 200, height: 40, opacity: 0, fills: ['#ff0000'] }, [text('Welcome', { x: 0, y: 0 })]),
      frame('section', { x: 40, y: 1500, width: 400, height: 200, clipsContent: false, motion: { duration: 300, loop: false, trigger: 'ON_LOAD', delay: 0, tracks: [track('card', 'x', [0, -300], [300, 20]), track('card', 'fill', [0, { r: 1, g: 0, b: 0 }], [300, { r: 0, g: 0, b: 1 }])] } }, [
        frame('card', { x: 20, y: 20, width: 100, height: 100, fills: ['#0000ff'] }, [text('Card', { x: 0, y: 0 })]),
      ]),
    ]),
  ]);
  expect(site.notes).toEqual([]);
  const errors: string[] = [];
  const visitor = await visit(context, site, '', errors);
  const title = visitor.getByText('Welcome').locator('..');
  const card = visitor.getByText('Card').locator('..');
  await expect(title).toHaveCSS('opacity', '1');
  expect((await title.boundingBox())?.y).toBe(40);
  // Further down nothing has moved yet.
  await visitor.waitForTimeout(500);
  await expect(card).toHaveCSS('background-color', 'rgb(255, 0, 0)');
  expect((await card.boundingBox())?.x).toBe(-260);
  await visitor.mouse.move(400, 300);
  await visitor.mouse.wheel(0, 1200);
  await expect(card).toHaveCSS('background-color', 'rgb(0, 0, 255)');
  expect((await card.boundingBox())?.x).toBe(60);
  expect(errors).toEqual([]);

  const still = await context.newPage();
  await still.emulateMedia({ reducedMotion: 'reduce' });
  await still.setViewportSize({ width: 800, height: 600 });
  await hostSite(still, site);
  await still.goto(SITE);
  await expect(still.getByText('Welcome').locator('..')).toHaveCSS('opacity', '1');
  await still.mouse.move(400, 300);
  await still.mouse.wheel(0, 1200);
  await expect(still.getByText('Card').locator('..')).toHaveCSS('background-color', 'rgb(0, 0, 255)');
});

test('each item of a collection has a page, and a place in a list', async ({ page, context }) => {
  await page.goto('/');
  const evil = '<img src=x onerror="alert(1)"></script><script>alert(2)</script>';
  const picture = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 10;
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(0, 0, 10, 10);
    return canvas.toDataURL();
  });
  const hash = await page.evaluate(async (url) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await (await fetch(url)).arrayBuffer()))].map((byte) => byte.toString(16).padStart(2, '0')).join(''), picture);
  const auto = { layoutMode: 'VERTICAL', itemSpacing: 10, layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'HUG' };
  const item = (id: string, title: string, props: Record<string, unknown> = {}): unknown => ({ id, title, slug: '', date: '2026-02-03', text: `About ${title}`, picture: '', ...props });
  const site = await makeSite(
    page,
    [
      frame('home', { width: 800, height: 600, ...auto, paddingTop: 20 }, [
        text('News'),
        frame('card', { ...auto, width: 300 }, [text('Title', { }), text('Date', {})].map((spec, i) => ({ ...spec, id: ['card-title', 'card-date'][i] as string }))),
        text('The end'),
      ]),
      frame('post', { x: 1000, width: 800, height: 600, ...auto }, [
        { ...text('Post title'), id: 'post-title' },
        { type: 'RECTANGLE', id: 'post-picture', props: { width: 60, height: 60, fills: [] } },
        { ...text('Post text'), id: 'post-text' },
        frame('back', { width: 80, height: 30, reactions: [on('ON_CLICK', 'NAVIGATE', 'home')] }, [text('Home', { x: 0, y: 0 })]),
      ]),
    ],
    {
      title: 'Journal',
      language: 'en',
      pages: [{ path: 'home', title: 'Home', frames: ['home'] }, { path: 'blog', title: 'Blog', frames: ['post'], collection: 'posts' }],
      collections: [{ id: 'posts', name: 'Posts', items: [item('1', 'First post', { picture: hash }), item('2', evil, { slug: '../../evil', text: `one\n${evil}` })] }],
      lists: [{ layer: 'card', collection: 'posts' }],
      bindings: [['card-title', 'title'], ['card-date', 'date'], ['post-title', 'title'], ['post-text', 'text'], ['post-picture', 'picture']].map(([layer, field]) => ({ layer, field })),
    },
    { green: picture },
  );
  expect(site.notes).toEqual([]);
  expect(Object.keys(site.files).filter((path) => path.endsWith('.html')).sort()).toEqual(['blog-evil.html', 'blog-first-post.html', 'index.html']);
  const errors: string[] = [];
  const visitor = await visit(context, site, '', errors);
  let asked = false;
  visitor.on('dialog', (dialog) => {
    asked = true;
    void dialog.dismiss();
  });
  await expect(visitor.getByRole('link')).toHaveCount(2);
  await expect(visitor.getByText('February 3, 2026')).toHaveCount(2);
  // One under another, with what comes after them below.
  const tops = await Promise.all([visitor.getByRole('link').first(), visitor.getByRole('link').nth(1), visitor.getByText('The end')].map(async (each) => (await each.boundingBox())?.y ?? 0));
  expect(tops[1]).toBeGreaterThan(tops[0] as number);
  expect(tops[2]).toBeGreaterThan(tops[1] as number);
  await visitor.getByRole('link', { name: 'First post' }).click();
  await expect(visitor).toHaveURL(`${SITE}blog-first-post.html`);
  await expect(visitor).toHaveTitle('First post – Journal');
  await expect(visitor.getByText('About First post')).toBeVisible();
  await expect.poll(() => visitor.evaluate(() => [...document.images].map((image) => image.naturalWidth))).toEqual([10]);
  await visitor.getByRole('link', { name: 'Home' }).click();
  await visitor.getByRole('link').nth(1).click();
  await expect(visitor).toHaveURL(`${SITE}blog-evil.html`);
  await expect(visitor.getByText(evil).first()).toBeVisible();
  await expect.poll(() => visitor.evaluate(() => [document.images.length, document.scripts.length])).toEqual([0, 0]);
  expect(asked).toBe(false);
  expect(errors).toEqual([]);
});

test('a blog is written, listed and previewed in the website window', async ({ page }) => {
  const errors = await newFile(page);
  // A card in an Auto Layout frame, and a second frame for the page of a post.
  await draw(page, 'f', [40, 60], [340, 400]);
  await page.keyboard.press('Shift+A');
  await draw(page, 'f', [60, 80], [260, 160]);
  await expect(layer(page, 'Frame 2')).toHaveAttribute('aria-level', '2');
  await draw(page, 't', [70, 90], [200, 120]);
  await page.keyboard.type('Title');
  await page.keyboard.press('Escape');
  await expect(layer(page, 'Title')).toHaveAttribute('aria-level', '3');
  await draw(page, 'f', [400, 60], [700, 400]);
  await draw(page, 't', [420, 90], [600, 120]);
  await page.keyboard.type('Text');
  await page.keyboard.press('Escape');
  await layer(page, 'Frame 2').click();

  await menu(page, 'File', 'Publish as website…');
  const site = page.getByRole('dialog', { name: 'Publish as website' });
  await site.getByRole('button', { name: 'New collection' }).click();
  await site.getByRole('button', { name: 'Add item' }).click();
  await site.getByLabel('Item title').fill('Hello world');
  await site.getByLabel('Item title').press('Enter');
  await expect(site.getByLabel('Item address')).toHaveValue('hello-world');
  await site.getByLabel('Item date').fill('2026-05-01');
  await site.getByLabel('Item text').fill('The <b>first</b> post');
  await site.getByLabel('Item picture').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNg+M/wHwAEAQH/7yMK/gAAAABJRU5ErkJggg==', 'base64') });
  await expect(site.getByText('dot.png')).toBeVisible();
  await site.getByRole('button', { name: 'Add item' }).click();
  await site.getByRole('button', { name: 'Repeat “Frame 2” for Blog' }).click();
  await expect(site.getByLabel('Title shows')).toHaveValue('title');
  const second = site.getByRole('group', { name: 'Page Frame 3' });
  await second.getByLabel('Collection for Frame 3').selectOption({ label: 'A page for each item of Blog' });
  await expect(site.getByLabel('Text shows')).toHaveValue('text');

  const preview = site.frameLocator('iframe[title="Website preview"]');
  await expect(preview.getByText('Hello world')).toBeVisible();
  await expect(site.getByLabel('Page to preview').getByRole('option')).toHaveText(['Frame 1', 'Item 2', 'Hello world']);
  await site.getByLabel('Page to preview').selectOption({ label: 'Hello world' });
  await expect(preview.getByText('The <b>first</b> post')).toBeVisible();
  if (process.env.EVORA_KEEP_PICTURES) await page.screenshot({ path: 'test-results/websites/content.png' });

  // Kept with the file.
  await site.getByRole('button', { name: 'Close' }).last().click();
  await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(canvas(page)).toBeVisible();
  await menu(page, 'File', 'Publish as website…');
  await expect(site.getByRole('button', { name: 'Hello world' })).toBeVisible();
  await expect(site.getByLabel('Collection for Frame 3')).not.toHaveValue('');
  expect(errors).toEqual([]);
});
