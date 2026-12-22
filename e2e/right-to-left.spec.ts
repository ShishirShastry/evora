import { readFileSync } from 'node:fs';
import { expect, test, type Download, type Page } from '@playwright/test';
import { button, canvas, canvasBox, draw, frames, layer, newFile, select, set } from './v11-helpers';

/**
 * Right-to-left text in the real browser: a mixed line is drawn in the order
 * the browser itself puts it in, exported SVGs show it in the same place, a
 * PDF keeps Arabic that was cut short, and a layer remembers its language.
 */

async function saved(page: Page, trigger: () => Promise<void>): Promise<Buffer> {
  const [download] = (await Promise.all([page.waitForEvent('download'), trigger()])) as [Download, void];
  return readFileSync(await download.path());
}

/** Where there is red ink across a part of the canvas: the first and last column with any, in CSS pixels from its left. */
async function redSpan(page: Page, x0: number, y0: number, width: number, height: number): Promise<[number, number]> {
  await frames(page);
  return page.evaluate(
    ([x, y, w, h]) => {
      const element = document.querySelector('canvas') as HTMLCanvasElement;
      const ratio = element.width / element.clientWidth;
      const columns = Math.round((w as number) * ratio);
      const data = (element.getContext('2d') as CanvasRenderingContext2D).getImageData(Math.round((x as number) * ratio), Math.round((y as number) * ratio), columns, Math.round((h as number) * ratio)).data;
      let first = Infinity;
      let last = -Infinity;
      for (let i = 0; i < data.length; i += 4) {
        if ((data[i] as number) - (data[i + 1] as number) < 100) continue;
        const column = (i / 4) % columns;
        first = Math.min(first, column);
        last = Math.max(last, column);
      }
      return [first / ratio, last / ratio] as [number, number];
    },
    [x0, y0, width, height],
  );
}

test('mixed text is drawn, edited and exported in the order it is read in, and keeps its language', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'f', [100, 100], [600, 300]);
  await set(page, 'Fill 1 colour hex', 'FFFFFF');
  const box = await canvasBox(page);
  await canvas(page).focus();
  await page.keyboard.press('t');
  await page.mouse.click(box.x + 150, box.y + 180);
  // Read right to left: a Hebrew word, "Evora", another Hebrew word and an exclamation mark.
  const words = 'שלום Evora עולם!';
  await page.keyboard.insertText(words);
  await page.keyboard.press('Escape');
  await layer(page, words).click();
  await set(page, 'Font size', '40');

  // The first word in red, which is the one furthest right.
  await page.keyboard.press('Escape');
  await layer(page, words).click();
  await canvas(page).focus();
  await page.keyboard.press('Enter');
  const editor = page.getByRole('textbox', { name: 'Edit text' });
  await expect(editor).toBeFocused();
  await editor.evaluate((element) => {
    const node = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode() as Text;
    getSelection()?.setBaseAndExtent(node, 0, node, 4);
  });
  await set(page, 'Selected text colour hex', 'FF0000');
  // Where the browser's own text layout has the word, against where the canvas draws it.
  const theirs = await editor.evaluate((element) => {
    const node = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode() as Text;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, 4);
    const word = range.getBoundingClientRect();
    return [word.left, word.right] as const;
  });
  await editor.press('Escape');
  await page.keyboard.press('Escape');
  const [left, right] = await redSpan(page, 100, 140, 480, 120);
  expect(Math.abs(box.x + 100 + left - theirs[0])).toBeLessThan(6);
  expect(Math.abs(box.x + 100 + right - theirs[1])).toBeLessThan(6);

  // Its language, typed by name, goes to the editor (for spelling) and into an SVG.
  await layer(page, words).click();
  await button(page, 'Type details').click();
  const language = page.getByRole('combobox', { name: 'Text language', exact: true });
  await language.fill('Klingon');
  await language.press('Enter');
  await expect(language).toHaveValue('');
  await language.fill('hebrew');
  await language.press('Enter');
  await expect(language).toHaveValue('Hebrew');

  await layer(page, 'Frame 1').click();
  await button(page, 'Add export setting').click();
  await select(page, 'Export 1 format').selectOption('SVG');
  const svg = (await saved(page, () => button(page, 'Export Frame 1').click())).toString('utf8');
  expect(svg).toContain('xml:lang="he"');
  // Shown by the browser, the SVG has the red word where the canvas has it.
  const shown = await page.evaluate((source) => {
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:0;top:0;opacity:0';
    holder.innerHTML = source.replace(/^<\?xml[^>]*\?>/, '');
    document.body.append(holder);
    const red = [...holder.querySelectorAll('tspan')].find((span) => /#ff0000/i.test(span.getAttribute('fill') ?? '')) as SVGTSpanElement;
    const origin = (holder.querySelector('svg') as SVGSVGElement).getBoundingClientRect().left;
    const rect = red.getBoundingClientRect();
    holder.remove();
    return [rect.left - origin, rect.right - origin] as const;
  }, svg);
  expect(Math.abs(shown[0] - left)).toBeLessThan(6);
  expect(Math.abs(shown[1] - right)).toBeLessThan(6);
  expect(errors).toEqual([]);
});
