import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { button, canvas, layer } from './v11-helpers';

/**
 * Developer Mode as a developer uses it, in the real browser: searching the
 * file, taking its icons and the picture behind an image fill, comparing an
 * instance with its main component, the playground, and an old version.
 */

const HASH = 'b'.repeat(64);

/** A file with a button component, an instance changed in it, two icons and a photo, put in the browser's storage and opened. */
async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(button(page, 'New design file')).toBeVisible({ timeout: 30_000 });
  const id = await page.evaluate(async (hash) => {
    const load = (at: string): Promise<Record<string, any>> => import(/* @vite-ignore */ at); // eslint-disable-line @typescript-eslint/no-explicit-any
    const core = await load('/src/core/index.ts');
    const { IndexedDbStorage } = await load('/src/persistence/indexedDbStorage.ts');
    const { createEditorStore } = await load('/src/state/editorStore.ts');
    const { getBrowserMeasurer } = await load('/src/engine/text/measure.ts');
    const store = createEditorStore(core.createDocument('Handoff'), undefined, { measurer: getBrowserMeasurer() });
    const first = core.getPages(store.getState().doc)[0].id;
    const add = (type: string, parent: string, props: object): string => {
      let made = '';
      store.getState().apply('Add', (doc: unknown) => {
        const out = core.addLayer(doc, type, parent, props);
        made = out.id;
        return out.doc;
      });
      return made;
    };
    const change = (fn: (doc: any) => any): void => store.getState().apply('Change', fn); // eslint-disable-line @typescript-eslint/no-explicit-any
    const colour = (r: number, g: number, b: number) => core.solidPaint({ r, g, b });
    const straight = { tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } };
    const glyph = (parent: string, name: string, points: [number, number][], x: number, y: number): string =>
      add('VECTOR', parent, { name, x, y, width: 24, height: 24, fills: [colour(0.1, 0.1, 0.2)], strokes: [], network: { vertices: points.map(([px, py]) => ({ x: px, y: py })), segments: points.map((_, i) => ({ start: i, end: (i + 1) % points.length, ...straight })) } });
    // The button, in two states.
    const states = ['Default', 'Pressed'].map((state, i) => {
      const frame = add('FRAME', first, { name: `State=${state}`, x: 700, y: i * 100, width: 140, height: 44, cornerRadius: 8, fills: [i ? colour(0.1, 0.2, 0.6) : colour(0.2, 0.4, 1)] });
      const text = add('TEXT', frame, { name: 'Label', characters: 'Buy', x: 20, y: 12, fills: [colour(1, 1, 1)] });
      change((doc) => core.createComponent(doc, [frame]).doc);
      return { frame, text };
    });
    let set = '';
    change((doc) => {
      const out = core.createComponentSet(doc, states.map((state) => state.frame));
      set = out.id;
      return core.patchNode(out.doc, set, { name: 'Button', description: 'Use **one** on a screen. See the [guide](https://example.com/guide), not [this](javascript:alert(1)).\n- short words\n- `one` line' });
    });
    change((doc) => {
      const out = core.addComponentProp(doc, set, 'TEXT', 'Words');
      return states.reduce((d, state) => core.bindProp(d, state.text, 'TEXT', out.id), out.doc);
    });
    const screen = add('FRAME', first, { name: 'Checkout', width: 360, height: 420, fills: [colour(0.96, 0.96, 0.98)] });
    let instance = '';
    change((doc) => {
      const out = core.createInstance(doc, states[0]!.frame, { parentId: screen, at: { x: 40, y: 340 } });
      instance = out.id;
      return out.doc;
    });
    change((doc) => core.patchNode(doc, instance, { name: 'Pay', fills: [colour(0.8, 0.1, 0.2)] }));
    change((doc) => core.patchNode(doc, core.mirrorId(instance, states[0]!.text), { characters: 'Pay now' }));
    glyph(screen, 'arrow', [[0, 0], [24, 12], [0, 24]], 40, 40);
    glyph(screen, 'arrow copy', [[0, 0], [24, 12], [0, 24]], 80, 40);
    glyph(screen, 'house', [[0, 10], [12, 0], [24, 10], [24, 24], [0, 24]], 120, 40);
    const photo = add('RECTANGLE', screen, { name: 'Photo', x: 40, y: 90, width: 280, height: 180 });
    const drawn = document.createElement('canvas');
    drawn.width = 640;
    drawn.height = 400;
    const ctx = drawn.getContext('2d') as CanvasRenderingContext2D;
    ctx.fillStyle = '#e8b04a';
    ctx.fillRect(0, 0, 640, 400);
    ctx.fillStyle = '#c2453a';
    ctx.fillRect(0, 200, 640, 200);
    const bytes = await (await fetch(drawn.toDataURL('image/jpeg', 0.9))).arrayBuffer();
    store.getState().addAssets({ [hash]: { mimeType: 'image/jpeg', width: 640, height: 400, name: 'dunes.png' } });
    change((doc) => core.patchNode(doc, photo, { fills: [core.imagePaint(hash)] }));
    const doc = store.getState().doc;
    const storage = new IndexedDbStorage();
    await storage.saveAsset(hash, { mimeType: 'image/jpeg', bytes });
    const now = new Date().toISOString();
    await storage.save(core.toFile(doc, { createdAt: now, updatedAt: now }));
    return doc.id as string;
  }, HASH);
  await page.goto(`/#/file/${id}`);
  await page.reload();
  await expect(canvas(page)).toBeVisible();
  await expect(layer(page, 'Checkout')).toBeVisible();
  await page.getByRole('tab', { name: 'Inspect' }).click();
  return errors;
}

const picture = (page: Page, name: string) => (process.env.DEV_MODE_SHOTS ? page.screenshot({ path: `${process.env.DEV_MODE_SHOTS}/${name}.png` }) : Promise.resolve());

test('finds things across the file, and takes icons and the picture behind a fill', async ({ page }) => {
  const errors = await open(page);
  const inspect = page.getByRole('complementary', { name: 'Inspect' });
  await inspect.getByRole('searchbox', { name: 'Search the file' }).fill('pay');
  const found = inspect.getByRole('list', { name: 'Found in the file' });
  await expect(found.getByRole('button')).toHaveCount(2);
  await picture(page, 'search');
  await found.getByRole('button', { name: /^Pay Layer/ }).click();
  await expect(layer(page, 'Pay')).toHaveAttribute('aria-selected', 'true');
  await inspect.getByRole('searchbox', { name: 'Search the file' }).fill('checkout');
  await found.getByRole('button').first().click();
  await inspect.getByRole('button', { name: 'Clear the search' }).click();

  const icons = inspect.getByRole('list', { name: 'Icons in this layer' });
  await icons.scrollIntoViewIfNeeded();
  await expect(icons.getByRole('button', { name: /^Select icon/ })).toHaveCount(2);
  await expect(icons).toContainText('2 uses');
  await expect(icons.locator('[data-thumbnail="ready"]')).toHaveCount(2);
  await picture(page, 'icons');
  let saving = page.waitForEvent('download');
  await icons.getByRole('button', { name: 'Save icon house as PNG' }).click();
  let file = await saving;
  expect(file.suggestedFilename()).toBe('house.png');
  expect([...readFileSync(await file.path()).subarray(16, 24)]).toEqual([0, 0, 0, 24, 0, 0, 0, 24]);
  saving = page.waitForEvent('download');
  await inspect.getByRole('button', { name: 'All icons as SVG' }).click();
  file = await saving;
  expect(file.suggestedFilename()).toBe('Checkout icons.zip');
  const zip = readFileSync(await file.path()).toString('latin1');
  expect(zip).toContain('arrow.svg');
  expect(zip).toContain('house.svg');

  await layer(page, 'Photo').click();
  saving = page.waitForEvent('download');
  await inspect.getByRole('button', { name: 'Download dunes.png' }).click();
  file = await saving;
  // A JPEG, whatever the file it is in calls it, byte for byte.
  expect(file.suggestedFilename()).toBe('dunes.jpg');
  const bytes = readFileSync(await file.path());
  expect(bytes[0]).toBe(0xff);
  // Its own size, not that of the layer: read from the JPEG's frame header.
  const at = bytes.indexOf(Buffer.from([0xff, 0xc0]));
  expect([bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)]).toEqual([640, 400]);
  expect(errors).toEqual([]);
});

test('compares an instance with its main component, and tries the component without changing the file', async ({ page }) => {
  const errors = await open(page);
  await layer(page, 'Pay').click();
  const inspect = page.getByRole('complementary', { name: 'Inspect' });
  const changes = inspect.getByRole('list', { name: 'Changed from the main component' });
  await expect(changes).toContainText('Buy → Pay now');
  await expect(changes).toContainText('#3366FF → #CC1A33');
  // The description is Markdown, and only its safe link is one.
  await expect(inspect.getByRole('link', { name: 'guide' })).toHaveAttribute('href', 'https://example.com/guide');
  await expect(inspect.getByRole('link', { name: 'this' })).toHaveCount(0);
  await picture(page, 'instance');
  await inspect.getByRole('button', { name: 'Compare with main component' }).click();
  await expect(page.getByRole('region', { name: 'Older: Main component' })).toBeVisible();
  await picture(page, 'compare');
  await button(page, 'Done').click();

  await inspect.getByRole('button', { name: 'Open in playground' }).click();
  const play = page.getByRole('dialog', { name: 'Playground: Button' });
  const code = play.getByLabel(/code in the playground$/).last();
  await expect(code).toContainText('Pay now');
  await play.getByRole('combobox', { name: 'Variant State' }).selectOption('Pressed');
  const words = play.getByRole('textbox', { name: 'Property Words' });
  await words.fill('Order');
  await words.press('Enter');
  await expect(code).toContainText('Order');
  await picture(page, 'playground');
  await page.keyboard.press('Escape');
  await expect(play).toHaveCount(0);
  await expect(changes).toContainText('Buy → Pay now');
  await expect(page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem', { name: 'Playground' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('opens a version from its link and copies a layer out of it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const errors = await open(page);
  await canvas(page).focus();
  await page.keyboard.press('Control+Alt+Shift+KeyS');
  await page.getByRole('textbox', { name: 'Title' }).fill('With a photo');
  await button(page, 'Save').click();
  await expect(page.getByText('Saved “With a photo”')).toBeVisible();
  await layer(page, 'Photo').click();
  await canvas(page).focus();
  await page.keyboard.press('Delete');
  await expect(layer(page, 'Photo')).toHaveCount(0);

  const address = page.url();
  const versionId = await page.evaluate(async () => {
    const { localVersions } = (await import(/* @vite-ignore */ '/src/persistence/versions.ts' as string)) as { localVersions: () => { list: (id: string) => Promise<{ id: string; name: string }[]> } };
    return (await localVersions().list(location.hash.split('/')[2] as string)).find((version) => version.name === 'With a photo')?.id;
  });
  await page.goto(`${address}/version/${versionId}`);
  const viewer = page.getByRole('dialog', { name: 'Viewing With a photo' });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'Copy layer' })).toBeDisabled();
  await page.waitForTimeout(300);
  // The page is fitted to the view: the photo is found by its colour.
  const spot = await viewer.locator('canvas').evaluate((element: HTMLCanvasElement) => {
    const { data, width, height } = (element.getContext('2d') as CanvasRenderingContext2D).getImageData(0, 0, element.width, element.height);
    for (let y = 0; y < height; y += 3) for (let x = 0; x < width; x += 3) if (Math.abs((data[(y * width + x) * 4] as number) - 194) < 8 && Math.abs((data[(y * width + x) * 4 + 1] as number) - 69) < 8) return { x: x + 8, y: y + 8 };
    return null;
  });
  expect(spot).not.toBeNull();
  await viewer.locator('canvas').click({ position: spot as { x: number; y: number } });
  await expect(viewer.getByRole('button', { name: 'Copy layer' })).toBeEnabled();
  await picture(page, 'version');
  await page.keyboard.press('Control+c');
  await expect(viewer.getByRole('button', { name: 'Copied' })).toBeVisible();
  await viewer.getByRole('button', { name: 'Back to current' }).click();
  await button(page, 'Close version history').click();
  await canvas(page).focus();
  await page.keyboard.press('Control+v');
  await expect(layer(page, 'Photo')).toBeVisible();
  expect(errors).toEqual([]);
});
