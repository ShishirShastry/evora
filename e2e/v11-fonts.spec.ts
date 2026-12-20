import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { expect, test, type Download, type Page } from '@playwright/test';
import { button, canvas, canvasBox, draw, frames, layer, newFile, select, set } from './v11-helpers';

/**
 * OpenType features in the real browser: Type details offers what Inter has,
 * a feature changes the drawn glyphs, and a PDF export embeds a subset of the
 * real font with the shaped (featured) glyphs and a ToUnicode map.
 */

async function saved(page: Page, trigger: () => Promise<void>): Promise<Buffer> {
  const [download] = (await Promise.all([page.waitForEvent('download'), trigger()])) as [Download, void];
  return readFileSync(await download.path());
}

/** The content streams of a PDF, uncompressed. */
function pdfStreams(bytes: Buffer): string[] {
  const text = bytes.toString('latin1');
  const out: string[] = [];
  for (const match of text.matchAll(/<<([^>]*(?:>(?!>)[^>]*)*)>>\nstream\n/g)) {
    const start = (match.index as number) + match[0].length;
    const length = Number(/\/Length (\d+)/.exec(match[1] as string)?.[1]);
    const data = bytes.subarray(start, start + length);
    if ((match[1] as string).includes('/Subtype /Image')) continue;
    try {
      out.push((match[1] as string).includes('/FlateDecode') ? inflateSync(data).toString('latin1') : data.toString('latin1'));
    } catch {
      // A font file: not text.
    }
  }
  return out;
}

/** A fingerprint of the canvas pixels in a region: which ones are dark. */
async function inkMap(page: Page, x0: number, y0: number, x1: number, y1: number): Promise<string> {
  await frames(page);
  return page.evaluate(
    ([ax, ay, bx, by]) => {
      const element = document.querySelector('canvas') as HTMLCanvasElement;
      const ratio = element.width / element.clientWidth;
      const data = element.getContext('2d')?.getImageData(Math.round(ax * ratio), Math.round(ay * ratio), Math.round((bx - ax) * ratio), Math.round((by - ay) * ratio)).data;
      let out = '';
      if (data) for (let i = 0; i < data.length; i += 4) out += (data[i] as number) < 128 ? '1' : '0';
      return out;
    },
    [x0, y0, x1, y1],
  );
}

test('OpenType: Type details turns on a feature, the canvas and a PDF export show it, with the font embedded', async ({ page }) => {
  const errors = await newFile(page);
  // A white frame with a big "1/2 3/4" in Inter.
  await draw(page, 'f', [100, 100], [500, 300]);
  await set(page, 'Fill 1 colour hex', 'FFFFFF');
  const box = await canvasBox(page);
  await canvas(page).focus();
  await page.keyboard.press('t');
  await page.mouse.click(box.x + 130, box.y + 200);
  await page.keyboard.type('1/2 3/4');
  await page.keyboard.press('Escape');
  await layer(page, '1/2 3/4').click();
  await set(page, 'Font size', '48');
  const before = await inkMap(page, 110, 160, 490, 240);
  expect(before).toContain('1');

  // Type details lists the features the bundled Inter has (Fractions, tabular numbers…), and only those.
  await page.getByRole('button', { name: 'Type details' }).click();
  const features = page.locator('[data-opentype]');
  await expect(features).toContainText('OpenType features');
  const frac = features.getByRole('checkbox', { name: 'Fractions' });
  await expect(frac).not.toBeChecked();
  await expect(features.getByRole('checkbox', { name: 'Contextual alternates' })).toBeChecked();
  await expect(select(features, 'Spacing')).toBeVisible();
  await expect(features.getByRole('checkbox', { name: 'Slashed zero' })).toHaveCount(0);

  // The PDF before: the real font as a subset, with its glyph codes and a map back to the characters.
  await layer(page, 'Frame 1').click();
  await button(page, 'Add export setting').click();
  await select(page, 'Export 1 format').selectOption('PDF');
  const plainPdf = await saved(page, () => button(page, 'Export Frame 1').click());
  const plainText = plainPdf.toString('latin1');
  expect(plainText).toMatch(/\/BaseFont \/[A-Z]{6}\+Inter/);
  expect(plainText).toContain('/CIDFontType2');
  expect(plainText).toContain('/FontFile2');
  expect(plainText).toContain('/ToUnicode');
  expect(plainText).not.toContain('/BaseFont /Helvetica');
  const plainContent = pdfStreams(plainPdf).join('\n');
  // The ToUnicode map names "1" and "/" among the characters.
  expect(plainContent).toContain('<0031>');
  expect(plainContent).toMatch(/<002[fF]>/);

  // Fractions on: "1/2" is drawn as a fraction on the canvas…
  await layer(page, '1/2 3/4').click();
  if ((await frac.count()) === 0) await page.getByRole('button', { name: 'Type details' }).click();
  await frac.check();
  await expect(frac).toBeChecked();
  await expect.poll(() => inkMap(page, 110, 160, 490, 240)).not.toBe(before);

  // …and in the PDF: other glyphs (numerators, denominators) are drawn, still mapped back to the digits.
  await layer(page, 'Frame 1').click();
  const featuredPdf = await saved(page, () => button(page, 'Export Frame 1').click());
  expect(featuredPdf.toString('latin1')).toMatch(/\/BaseFont \/[A-Z]{6}\+Inter/);
  const featuredContent = pdfStreams(featuredPdf).join('\n');
  expect(featuredContent).toContain('<0031>');
  const shown = (content: string): string => [...content.matchAll(/<([0-9a-f]{4,})> Tj/g)].map((m) => m[1]).join(' ');
  expect(shown(featuredContent)).not.toBe('');
  expect(shown(featuredContent)).not.toBe(shown(plainContent));

  // Undo turns it off again.
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  await layer(page, '1/2 3/4').click();
  await expect.poll(() => inkMap(page, 110, 160, 490, 240)).toBe(before);
  expect(errors).toEqual([]);
});
