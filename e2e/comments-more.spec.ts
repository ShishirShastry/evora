import { expect, test, type Locator, type Page } from '@playwright/test';
import { addFlow, addLayer, addReaction, createDocument, DEFAULT_TRANSITION, getPages, newAction, newTrigger, patchNode, type Document, type LayerPatch, type LayerType, type NodeId } from '../src/core';
import { makeClock } from '../src/collab/protocol';
import { registersFromDocument } from '../src/collab/registers';
import { arrive, button, canvas, checkErrors, comeBack, drag, openAsGuest, signUp, stage, status, type Person } from './v13-people';

/**
 * Comments on an area, in prototypes and slide shows, with any emoji, and
 * what each person is told of a file: against the real collaboration server,
 * each person in a browser of their own.
 */

const shot = async (page: Page, name: string): Promise<void> => {
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
};
const thread = (page: Page): Locator => page.getByRole('dialog', { name: 'Comment thread' });
const writing = (page: Page): Locator => page.getByRole('dialog', { name: 'New comment' }).getByRole('textbox', { name: 'Comment' });
const area = (page: Page): Locator => page.locator('[data-comment-area]');
const pin = (page: Page, by: string, words: string): Locator => page.getByRole('button', { name: new RegExp(`^Comment by ${by}( \\(unread\\))?: ${words}$`) });
const box = async (locator: Locator) => (await locator.boundingBox()) as { x: number; y: number; width: number; height: number };

/** A home screen that scrolls, with a button to a detail screen and one that opens an overlay. */
function design(slides = false): { doc: Document; ids: Record<string, NodeId> } {
  let doc = createDocument('Shop');
  const pageId = getPages(doc)[0]!.id;
  const ids: Record<string, NodeId> = { page: pageId };
  const add = (key: string, type: LayerType, parent: string, props: Record<string, unknown>): void => {
    const made = addLayer(doc, type, ids[parent] as NodeId, props as LayerPatch);
    doc = made.doc;
    ids[key] = made.id;
  };
  const paint = (r: number, g: number, b: number) => [{ type: 'SOLID', color: { r, g, b }, opacity: 1, visible: true }];
  if (slides) doc = patchNode(doc, pageId, { pageKind: 'SLIDES' } as never);
  add('home', 'FRAME', 'page', { name: 'Home', x: 0, y: 0, width: 400, height: 500, clipsContent: true, fills: paint(1, 1, 1) });
  add('detail', 'FRAME', 'page', { name: 'Detail', x: 600, y: 0, width: 400, height: 500, clipsContent: true, fills: paint(0.9, 0.95, 1) });
  add('go', 'RECTANGLE', 'home', { name: 'Go', x: 20, y: 20, width: 160, height: 60, fills: paint(0.1, 0.5, 0.9) });
  if (!slides) {
    add('sheet', 'FRAME', 'page', { name: 'Sheet', x: 1200, y: 0, width: 200, height: 120, fills: paint(1, 0.9, 0.6) });
    add('open', 'RECTANGLE', 'home', { name: 'Open', x: 220, y: 20, width: 160, height: 60, fills: paint(0.9, 0.4, 0.2) });
    add('list', 'FRAME', 'home', { name: 'List', x: 20, y: 280, width: 360, height: 200, clipsContent: true, overflow: 'VERTICAL', fills: paint(0.93, 0.93, 0.93) });
    add('low', 'RECTANGLE', 'list', { name: 'Low', x: 20, y: 300, width: 320, height: 80, fills: paint(0.3, 0.7, 0.4) });
  }
  const instant = { ...DEFAULT_TRANSITION, type: 'INSTANT' as const };
  const go = addReaction(doc, ids.go!, newTrigger('ON_CLICK'), [newAction('NAVIGATE', { destinationId: ids.detail, transition: instant })]);
  doc = go!.doc;
  if (!slides) {
    doc = addReaction(doc, ids.open!, newTrigger('ON_CLICK'), [newAction('OPEN_OVERLAY', { destinationId: ids.sheet, transition: instant })])!.doc;
    doc = addFlow(doc, ids.home!)!.doc;
  }
  return { doc, ids };
}

/** Puts a design on the server as a file of this person's, which anyone with the link can view. Answers with its ID. */
async function upload(person: Person, doc: Document, scope: 'file' | 'prototype' = 'file'): Promise<string> {
  const registers = registersFromDocument(doc, { last: makeClock(0, 0, 'seed'), clientId: 'seed' });
  return person.page.evaluate(
    async ({ registers, scope }) => {
      const { token } = JSON.parse(localStorage.getItem('evora:account') ?? '{}') as { token: string };
      const ask = async (method: string, path: string, body?: unknown) =>
        (await fetch(`/api${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json();
      const [workspace] = await ask('GET', '/workspaces');
      const made = await ask('POST', '/documents', { workspaceId: workspace.id, name: 'Shop', registers });
      await ask('PATCH', `/documents/${made.id}`, { linkAccess: 'view' });
      await ask('PATCH', `/documents/${made.id}/sharing`, { linkScope: scope });
      return made.id as string;
    },
    { registers, scope },
  );
}

/** Drags on the stage of a prototype or slide show, in units of the screen shown. */
async function onStage(page: Page, target: Locator, width: number, from: [number, number], to?: [number, number]): Promise<void> {
  const at = await box(target);
  const by = at.width / width;
  if (!to) return page.mouse.click(at.x + from[0] * by, at.y + from[1] * by);
  await page.mouse.move(at.x + from[0] * by, at.y + from[1] * by);
  await page.mouse.down();
  await page.mouse.move(at.x + to[0] * by, at.y + to[1] * by, { steps: 6 });
  await page.mouse.up();
}

test('a comment on an area of the canvas is drawn, moved, resized and seen by others; any emoji; what to be told of', async ({ browser }) => {
  test.setTimeout(120_000);
  const ada = await arrive(browser, 'Ada');
  const gil = await arrive(browser, 'Gil');
  try {
    await signUp(ada);
    const { doc } = design();
    const file = `/#/doc/${await upload(ada, doc)}`;
    await ada.page.goto(file);
    await expect(status(ada.page)).toHaveText('Synced');
    const { page } = ada;
    await canvas(page).focus();
    await page.keyboard.press('Shift+Digit1');
    await page.keyboard.press('c');
    await drag(page, [300, 200], [420, 280]);
    await expect(writing(page)).toBeFocused();
    await expect(area(page)).toHaveCount(1);
    await shot(page, 'area-writing');
    await page.keyboard.type('Too much here');
    await page.keyboard.press('Enter');
    await expect(thread(page)).toBeVisible();
    const drawn = await box(area(page));
    expect(Math.abs(drawn.width - 120)).toBeLessThan(2);
    expect(Math.abs(drawn.height - 80)).toBeLessThan(2);

    // By its corner, then with the arrow keys on its handles.
    const corner = page.getByRole('button', { name: 'Resize comment area' });
    const grip = await box(corner);
    await page.mouse.move(grip.x + 5, grip.y + 5);
    await page.mouse.down();
    await page.mouse.move(grip.x + 45, grip.y + 25, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => Math.round((await box(area(page))).width - drawn.width)).toBe(40);
    await page.getByRole('button', { name: 'Move comment area' }).focus();
    const kept = page.waitForResponse((response) => response.request().method() === 'PATCH' && response.url().includes('/api/threads/'));
    await page.keyboard.press('Shift+ArrowRight');
    expect((await kept).status()).toBe(200);
    const moved = await box(area(page));
    expect(moved.x).toBeGreaterThan(drawn.x);

    // An emoji by its name.
    await thread(page).getByRole('list', { name: 'Comments' }).getByRole('listitem').hover();
    await thread(page).getByRole('button', { name: 'Add reaction' }).click();
    const picker = page.getByRole('dialog', { name: 'Reactions' });
    await expect(picker.getByRole('searchbox')).toBeFocused();
    await shot(page, 'emoji');
    await page.keyboard.type('parrot');
    await page.keyboard.press('ArrowDown');
    await expect(picker.getByRole('button', { name: 'parrot' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(picker).toHaveCount(0);
    await expect(thread(page).getByRole('button', { name: '\u{1F99C}: 1 (Ada)' })).toHaveAttribute('aria-pressed', 'true');
    await shot(page, 'area-open');

    // Closed, the area shows while its pin is pointed at.
    await page.keyboard.press('Escape');
    await page.mouse.move(20, 400);
    await expect(thread(page)).toHaveCount(0);
    await page.mouse.move(640, 700);
    await expect(area(page)).toHaveCount(0);
    await pin(page, 'Ada', 'Too much here').hover();
    await expect(area(page)).toHaveCount(1);

    // A viewer sees it, and may not change it.
    await openAsGuest(gil, file);
    await expect(status(gil.page)).toHaveText('Synced');
    await pin(gil.page, 'Ada', 'Too much here').click();
    await expect(area(gil.page)).toHaveCount(1);
    await expect(gil.page.getByRole('button', { name: 'Resize comment area' })).toHaveCount(0);

    // What to be told of is each person's own, and stays.
    await page.getByRole('button', { name: 'Comments', exact: true }).or(page.getByRole('tab', { name: 'Comments', exact: true })).first().click();
    const level = page.getByRole('combobox', { name: 'Notify me about' });
    await level.selectOption({ label: 'Every comment' });
    await expect(page.getByText('In Evora, and by email if this server sends any.')).toBeVisible();
    await shot(page, 'level');
    await page.reload();
    await expect(status(page)).toHaveText('Synced');
    await page.getByRole('button', { name: 'Comments', exact: true }).or(page.getByRole('tab', { name: 'Comments', exact: true })).first().click();
    await expect(level).toHaveValue('all');
    checkErrors([ada, gil], new Map());
  } finally {
    await ada.context.close();
    await gil.context.close();
  }
});

test('comments in a prototype: on the screen, in what scrolls and in an overlay, and with a link to the prototype only', async ({ browser }) => {
  test.setTimeout(120_000);
  const ada = await arrive(browser, 'Ada');
  const gil = await arrive(browser, 'Gil');
  try {
    await signUp(ada);
    const { doc, ids } = design();
    const id = await upload(ada, doc, 'prototype');
    const address = `/#/doc/${id}/present`;
    const { page } = ada;
    const screen = page.getByRole('status', { name: 'Current screen' });
    await page.goto(address);
    await expect(screen).toHaveText('Home');
    const comments = button(page, 'Comments');
    await comments.click();
    await expect(comments).toHaveAttribute('aria-pressed', 'true');

    // A click on the button that leads to another screen comments on it instead.
    await onStage(page, stage(page), 400, [60, 50]);
    await expect(writing(page)).toBeFocused();
    await page.keyboard.type('Rename this, car keys');
    await page.keyboard.press('Enter');
    await expect(thread(page)).toBeVisible();
    await expect(screen).toHaveText('Home');
    await page.keyboard.press('Escape');
    await expect(thread(page)).toHaveCount(0);

    // On an area, of something scrolled to.
    const at = await box(stage(page));
    await page.mouse.move(at.x + at.width / 2, at.y + at.height * 0.75);
    await page.mouse.wheel(0, 2000);
    await expect.poll(async () => page.locator('[data-scrollbar]').count()).toBeGreaterThan(0);
    await onStage(page, stage(page), 400, [60, 410], [300, 450]);
    await writing(page).fill('This green');
    await shot(page, 'prototype-area');
    await writing(page).press('Enter');
    await expect(thread(page)).toBeVisible();
    await expect(area(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    const green = pin(page, 'Ada', 'This green');
    const before = await box(green);
    await page.mouse.move(at.x + at.width / 2, at.y + at.height * 0.6);
    await page.mouse.wheel(0, -30);
    await expect.poll(async () => (await box(green)).y - before.y).toBeGreaterThan(10);
    await page.mouse.wheel(0, -2000);
    await expect(green).toHaveCount(0);

    // With comments off the buttons work again; the overlay has comments of its own.
    await comments.click();
    await expect(pin(page, 'Ada', 'Rename this, car keys')).toHaveCount(0);
    await onStage(page, stage(page), 400, [300, 50]);
    await page.keyboard.press('c');
    await expect(comments).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Add a comment in the middle of the screen' }).press('Enter');
    await writing(page).fill('Smaller sheet');
    await writing(page).press('Enter');
    await expect(thread(page)).toBeVisible();
    await shot(page, 'prototype-overlay');
    await page.keyboard.press('Escape');
    await button(page, 'Restart').click();
    await expect(pin(page, 'Ada', 'Smaller sheet')).toHaveCount(0);
    await expect(pin(page, 'Ada', 'Rename this, car keys')).toBeVisible();

    // The same comments are on the canvas, on the layers they were made on.
    const listed = await page.evaluate(async (docId) => {
      const { token } = JSON.parse(localStorage.getItem('evora:account') ?? '{}') as { token: string };
      return (await (await fetch(`/api/documents/${docId}/threads`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { nodeId: string; width?: number }[];
    }, id);
    expect(listed.map((entry) => entry.nodeId)).toEqual([ids.go, ids.low, ids.sheet]);
    expect(Math.round(listed[1]!.width ?? 0)).toBe(240);

    // Gil's link opens the prototype only: he comments, and sees no one else's threads.
    await openAsGuest(gil, address);
    await button(gil.page, 'Comments').click();
    await expect(gil.page.getByText('You see the comments you take part in.')).toBeVisible();
    await onStage(gil.page, stage(gil.page), 400, [200, 180], [330, 240]);
    await writing(gil.page).fill('Nothing here?');
    await writing(gil.page).press('Enter');
    await expect(thread(gil.page)).toBeVisible();
    await expect(gil.page.getByRole('button', { name: /^Comment by Ada/ })).toHaveCount(0);

    // Ada answers in the prototype, Gil resolves.
    await comeBack(page);
    await pin(page, 'Gil', 'Nothing here\\?').click();
    await thread(page).getByRole('textbox', { name: 'Reply' }).fill('Soon');
    await thread(page).getByRole('textbox', { name: 'Reply' }).press('Enter');
    await expect(thread(page).getByRole('list', { name: 'Comments' })).toContainText('Soon');
    await comeBack(gil.page);
    await expect(thread(gil.page).getByRole('list', { name: 'Comments' })).toContainText('Soon');
    await thread(gil.page).getByRole('button', { name: 'Resolve' }).click();
    await expect(thread(gil.page)).toContainText('Resolved comment');
    await thread(gil.page).getByRole('button', { name: 'Close comment' }).click();
    await expect(gil.page.getByRole('button', { name: /^Comment by/ })).toHaveCount(0);
    // Escape leaves the comments, and the prototype plays.
    await gil.page.keyboard.press('Escape');
    await onStage(gil.page, stage(gil.page), 400, [60, 50]);
    await expect(gil.page.getByRole('status', { name: 'Current screen' })).toHaveText('Detail');
    checkErrors([ada, gil], new Map());
  } finally {
    await ada.context.close();
    await gil.context.close();
  }
});

test('comments in a slide show: a click comments and does not go on, also in full screen', async ({ browser }) => {
  const ada = await arrive(browser, 'Ada');
  try {
    await signUp(ada);
    const { doc } = design(true);
    const { page } = ada;
    await page.goto(`/#/doc/${await upload(ada, doc)}/present`);
    const show = page.getByRole('application', { name: 'Slide show' });
    const slide = page.getByRole('status', { name: 'Current slide' });
    await expect(slide).toContainText('Slide 1 of 2');
    await button(page, 'Full screen').click();
    await expect(button(page, 'Leave full screen')).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('c');
    await expect(page.getByText('Click the screen, or drag over an area, to comment.')).toBeVisible();
    await onStage(page, show, 400, [200, 300], [320, 380]);
    await writing(page).fill('More air');
    await writing(page).press('Enter');
    await expect(thread(page)).toBeVisible();
    await expect(slide).toContainText('Slide 1 of 2');
    await thread(page).getByRole('list', { name: 'Comments' }).getByRole('listitem').hover();
    await thread(page).getByRole('button', { name: 'Add reaction' }).click();
    await page.getByRole('dialog', { name: 'Reactions' }).getByRole('button', { name: 'thumbs up', exact: true }).click();
    await expect(thread(page).getByRole('button', { name: '+1: 1 (Ada)' })).toBeVisible();
    await shot(page, 'slide-comment');
    await thread(page).getByRole('button', { name: 'Close comment' }).click();
    // The keys go on; the comment stays on its slide.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('ArrowRight');
    await expect(slide).toContainText('Slide 2 of 2');
    await expect(pin(page, 'Ada', 'More air')).toHaveCount(0);
    await page.keyboard.press('ArrowLeft');
    await expect(pin(page, 'Ada', 'More air')).toBeVisible();
    await button(page, 'Done').click();
    await onStage(page, show, 400, [200, 300]);
    await expect(slide).toContainText('Slide 2 of 2');
    checkErrors([ada], new Map());
  } finally {
    await ada.context.close();
  }
});
