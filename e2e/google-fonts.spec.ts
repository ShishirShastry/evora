import { readFileSync } from 'node:fs';
import { expect, test, type Download, type Page } from '@playwright/test';
import { button, canvas, canvasBox, draw, layer, newFile, select, set } from './v11-helpers';

/**
 * Google Fonts in the real browser, with the two Google hosts mocked (the
 * "downloaded" file is the bundled Inter's Latin woff2): the font picker's
 * Google Fonts section, a family fetched on demand and drawn, the file
 * embedded in the document and in a PDF export, and the setting that turns it
 * all off.
 */

const FILE = 'https://fonts.gstatic.com/s/lobster/v30/latin.woff2';
const CSS = `/* latin */
@font-face {
  font-family: 'Lobster';
  font-style: normal;
  font-weight: 400;
  src: url(${FILE}) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+2000-206F;
}
`;

async function saved(page: Page, trigger: () => Promise<void>): Promise<Buffer> {
  const [download] = (await Promise.all([page.waitForEvent('download'), trigger()])) as [Download, void];
  return readFileSync(await download.path());
}

test('Google Fonts: search, fetch on demand, draw, embed in the file and in a PDF; the setting turns it off', async ({ page }) => {
  const requests: string[] = [];
  await page.route('https://fonts.googleapis.com/**', (route) => {
    requests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/css', headers: { 'Access-Control-Allow-Origin': '*' }, body: CSS });
  });
  await page.route('https://fonts.gstatic.com/**', (route) => {
    requests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'font/woff2', headers: { 'Access-Control-Allow-Origin': '*' }, body: readFileSync('node_modules/@fontsource/inter/files/inter-latin-400-normal.woff2') });
  });
  const errors = await newFile(page);
  await draw(page, 'f', [100, 100], [500, 300]);
  await set(page, 'Fill 1 colour hex', 'FFFFFF');
  const box = await canvasBox(page);
  await canvas(page).focus();
  await page.keyboard.press('t');
  await page.mouse.click(box.x + 130, box.y + 200);
  await page.keyboard.type('Hello');
  await page.keyboard.press('Escape');
  await layer(page, 'Hello').click();

  // The bundled list is searched without a network; each family shows its category or that it is variable.
  const family = page.getByRole('button', { name: 'Font family' });
  await family.click();
  const fonts = page.getByRole('listbox', { name: 'Fonts' });
  await fonts.getByRole('textbox', { name: 'Search fonts' }).fill('lobster');
  await expect(fonts.locator('div.uppercase', { hasText: /^Google Fonts$/ })).toBeVisible();
  await expect(fonts.getByRole('option', { name: 'Lobster Two display' })).toBeVisible();
  await fonts.getByRole('textbox', { name: 'Search fonts' }).fill('roboto');
  await select(page, 'Google Fonts category').selectOption('monospace');
  // Only the Google section is filtered (this computer's own Roboto fonts stay listed).
  await expect(fonts.getByRole('option', { name: 'Roboto Mono variable' })).toBeVisible();
  await expect(fonts.getByRole('option', { name: 'Roboto Flex variable' })).toHaveCount(0);
  await select(page, 'Google Fonts category').selectOption('');
  expect(requests).toEqual([]);

  // Choosing a family fetches its Latin file, draws the text in it and embeds it in the file.
  await fonts.getByRole('textbox', { name: 'Search fonts' }).fill('lobster');
  await fonts.getByRole('option', { name: 'Lobster display' }).click();
  await expect(family).toHaveText('Lobster');
  await expect.poll(() => requests.includes(FILE)).toBe(true);
  expect(requests[0]).toBe('https://fonts.googleapis.com/css2?family=Lobster:wght@400&display=swap');
  await expect.poll(() => page.evaluate(() => document.fonts.check('400 16px Lobster', 'Hello') && [...document.fonts].some((face) => face.family.replace(/"/g, '') === 'Lobster' && face.status === 'loaded'))).toBe(true);
  await expect(page.getByRole('button', { name: 'Missing font: replace fonts' })).toHaveCount(0);
  // Cached for offline use.
  expect(await page.evaluate(async (url) => !!(await (await caches.open('evora-google-fonts-v1')).match(url)), FILE)).toBe(true);

  // A PDF export embeds a subset of it.
  await layer(page, 'Frame 1').click();
  await button(page, 'Add export setting').click();
  await select(page, 'Export 1 format').selectOption('PDF');
  const pdf = (await saved(page, () => button(page, 'Export Frame 1').click())).toString('latin1');
  expect(pdf).toMatch(/\/BaseFont \/[A-Z]{6}\+Lobster/);
  expect(pdf).toContain('/FontFile2');

  // Turned off: no Google Fonts section, and nothing more is fetched.
  const before = requests.length;
  await layer(page, 'Hello').click();
  await family.click();
  await fonts.getByRole('checkbox', { name: 'Use Google Fonts' }).uncheck();
  await fonts.getByRole('textbox', { name: 'Search fonts' }).fill('lobster');
  await expect(fonts.locator('div.uppercase', { hasText: /^Google Fonts$/ })).toHaveCount(0);
  await expect(fonts.getByRole('option', { name: /^Lobster/ })).toHaveCount(1);
  expect(await page.evaluate(() => localStorage.getItem('evora:google-fonts'))).toBe('{"enabled":false}');
  expect(requests.length).toBe(before);
  expect(errors).toEqual([]);
});
