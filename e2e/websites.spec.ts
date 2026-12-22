import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { difference, hostSite, makeSite, SITE, type MadeSite, type Spec } from './website-helpers';

/**
 * Windows draws a page's text with coloured edges (ClearType), which a canvas
 * picture does not have. Both are drawn with grey edges here, so that what is
 * compared is where the text is and how it looks, not the screen it is on.
 */
const test = base.extend<object, object>({
  launchOptions: [async ({ launchOptions }, use) => use({ ...launchOptions, args: [...(launchOptions.args ?? []), '--disable-lcd-text'] }), { scope: 'worker' }],
});

const text = (characters: string, props: Record<string, unknown> = {}): Spec => ({ type: 'TEXT', props: { characters, fontSize: 16, ...props } });
const box = (props: Record<string, unknown>, children: Spec[] = []): Spec => ({ type: 'FRAME', props, children });
const rect = (props: Record<string, unknown>): Spec => ({ type: 'RECTANGLE', props });
const shadow = (props: Record<string, unknown> = {}): unknown => ({ type: 'DROP_SHADOW', visible: true, color: { r: 0, g: 0, b: 0 }, opacity: 0.3, offsetX: 0, offsetY: 8, blur: 16, spread: 0, blendMode: 'NORMAL', ...props });
const linear = (from: [number, number], to: [number, number], ...colours: [number, [number, number, number], number?][]): unknown => ({
  type: 'GRADIENT_LINEAR', visible: true, opacity: 1, from: { x: from[0], y: from[1] }, to: { x: to[0], y: to[1] },
  stops: colours.map(([position, [r, g, b], opacity]) => ({ position, color: { r, g, b }, opacity: opacity ?? 1 })),
});
const auto = (layoutMode: string, props: Record<string, unknown> = {}): Record<string, unknown> => ({ layoutMode, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG', ...props });

/** A picture to fill layers with: four coloured quarters. */
const picture = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 80;
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    ['#e11d48', '#2563eb', '#16a34a', '#facc15'].forEach((colour, i) => {
      ctx.fillStyle = colour;
      ctx.fillRect((i % 2) * 60, Math.floor(i / 2) * 40, 60, 40);
    });
    return canvas.toDataURL();
  });

const FRAMES: Record<string, Spec[]> = {
  boxes: [
    rect({ x: 20, y: 20, width: 100, height: 80, fills: ['#2563eb'], cornerRadius: 12 }),
    rect({ x: 140, y: 20, width: 100, height: 80, fills: ['#fde68a'], strokes: ['#b45309'], strokeWeight: 6, strokeAlign: 'INSIDE', cornerRadii: [20, 0, 20, 0] }),
    rect({ x: 260, y: 20, width: 100, height: 80, fills: ['#fde68a'], strokes: ['#b45309'], strokeWeight: 6, strokeAlign: 'CENTER', cornerRadius: 10 }),
    rect({ x: 380, y: 20, width: 100, height: 80, fills: ['#fde68a'], strokes: ['#b45309'], strokeWeight: 6, strokeAlign: 'OUTSIDE' }),
    rect({ x: 500, y: 20, width: 80, height: 80, fills: ['#fde68a'], strokes: ['#b45309'], strokeWeight: 1, strokeSides: { top: 0, right: 8, bottom: 4, left: 0 }, strokeAlign: 'INSIDE' }),
    { type: 'ELLIPSE', props: { x: 20, y: 130, width: 120, height: 70, fills: ['#16a34a'], strokes: ['#000000'], strokeWeight: 3 } },
    { type: 'ELLIPSE', props: { x: 160, y: 130, width: 80, height: 80, fills: ['#16a34a'], arcSweep: 250, arcRatio: 0.5 } },
    rect({ x: 270, y: 140, width: 90, height: 50, fills: ['#7c3aed'], rotation: 30 }),
    { type: 'STAR', props: { x: 390, y: 130, width: 90, height: 80, fills: ['#e11d48'], strokes: ['#000000'], strokeWeight: 2, strokeAlign: 'CENTER' } },
    { type: 'LINE', props: { x: 500, y: 150, width: 80, strokes: ['#111827'], strokeWeight: 4, endArrow: 'TRIANGLE' } },
    rect({ x: 20, y: 230, width: 120, height: 80, fills: ['#ffffff'], effects: [shadow()], cornerRadius: 8 }),
    rect({ x: 170, y: 230, width: 120, height: 80, fills: ['#2563eb'], opacity: 0.4 }),
    rect({ x: 230, y: 250, width: 120, height: 80, fills: ['#e11d48'], blendMode: 'MULTIPLY' }),
    rect({ x: 380, y: 230, width: 90, height: 80, fills: ['#0891b2'], strokes: ['#000000'], strokeWeight: 4, dashPattern: [10, 6] }),
    rect({ x: 490, y: 230, width: 90, height: 80, fills: ['#f1f5f9'], effects: [shadow({ type: 'INNER_SHADOW', offsetY: 6, blur: 10, opacity: 0.6 })] }),
    box({ x: 20, y: 340, width: 180, height: 120, fills: ['#e2e8f0'], strokes: ['#0f172a'], strokeWeight: 8, strokeAlign: 'INSIDE', cornerRadius: 24 }, [rect({ x: -20, y: 60, width: 120, height: 90, fills: ['#f97316'] })]),
    box({ x: 220, y: 340, width: 140, height: 120, fills: ['#e2e8f0'], strokes: ['#0f172a'], strokeWeight: 8, strokeAlign: 'CENTER', clipsContent: false }, [rect({ x: 60, y: 60, width: 100, height: 40, fills: ['#f97316'] })]),
    { type: 'GROUP', props: { x: 400, y: 340, width: 100, height: 100, opacity: 0.5 }, children: [rect({ x: 0, y: 0, width: 70, height: 70, fills: ['#000000'] }), rect({ x: 40, y: 40, width: 60, height: 60, fills: ['#e11d48'] })] },
    rect({ x: 520, y: 350, width: 60, height: 60, fills: ['#22c55e'], effects: [{ type: 'LAYER_BLUR', visible: true, radius: 6 }] }),
  ],
  paints: [
    rect({ x: 20, y: 20, width: 160, height: 90, fills: [linear([0, 0], [1, 1], [0, [1, 0, 0]], [1, [0, 0, 1]])] }),
    rect({ x: 200, y: 20, width: 160, height: 90, fills: [linear([0.2, 0.5], [0.6, 0.5], [0, [1, 1, 0]], [0.5, [0, 0.6, 0]], [1, [0, 0, 0]])] }),
    rect({ x: 380, y: 20, width: 160, height: 90, fills: ['#e11d48', linear([0.5, 0], [0.5, 1], [0, [0, 0, 0], 0], [1, [0, 0, 0], 0.8])] }),
    rect({ x: 20, y: 130, width: 160, height: 90, fills: [{ asset: 'photo.png' }], cornerRadius: 16 }),
    rect({ x: 200, y: 130, width: 160, height: 90, fills: ['#e2e8f0', { asset: 'photo.png', scaleMode: 'FIT' }] }),
    rect({ x: 380, y: 130, width: 160, height: 90, fills: [{ asset: 'photo.png', scaleMode: 'TILE', tileScale: 0.5 }] }),
    rect({ x: 20, y: 240, width: 160, height: 90, fills: [{ asset: 'photo.png', scaleMode: 'CROP', crop: { x: 0.25, y: 0.1, width: 0.5, height: 0.6 } }] }),
    rect({ x: 200, y: 240, width: 160, height: 90, fills: [{ asset: 'photo.png', saturation: -1, flipX: true }] }),
    rect({ x: 380, y: 240, width: 160, height: 90, fills: [{ type: 'GRADIENT_RADIAL', visible: true, opacity: 1, from: { x: 0.5, y: 0.5 }, to: { x: 1, y: 0.5 }, stops: [{ position: 0, color: { r: 1, g: 1, b: 1 }, opacity: 1 }, { position: 1, color: { r: 0, g: 0, b: 0.5 }, opacity: 1 }] }] }),
    box({ x: 20, y: 350, width: 160, height: 110, fills: [{ asset: 'photo.png', exposure: 0.3 }], cornerRadius: 12 }, [text('Over a picture', { x: 20, y: 40, fontWeight: 700 })]),
    { type: 'GROUP', props: { x: 220, y: 350, width: 120, height: 100, name: 'Masked photo' }, children: [{ type: 'ELLIPSE', props: { x: 0, y: 0, width: 100, height: 100, isMask: true } }, rect({ x: 0, y: 20, width: 120, height: 80, fills: [{ asset: 'photo.png' }] })] },
    rect({ x: 380, y: 350, width: 160, height: 100, fills: ['#fecaca'], cornerRadius: 40, cornerSmoothing: 1 }),
  ],
  text: [
    text('Plain Inter text', { x: 20, y: 20 }),
    text('Big bold title', { x: 20, y: 50, fontSize: 40, fontWeight: 700, letterSpacing: -1 }),
    text('A paragraph that is wrapped at the width of its box, with enough words to run over several lines of text.', { x: 20, y: 110, width: 260, textAutoResize: 'HEIGHT', lineHeight: 24 }),
    text('Centred text that wraps over a few lines in its box', { x: 310, y: 110, width: 200, textAutoResize: 'HEIGHT', textAlign: 'CENTER', fills: ['#2563eb'] }),
    text('First paragraph\nSecond one\n\nAfter an empty line', { x: 20, y: 220, paragraphSpacing: 8 }),
    text('Milk\nBread that is long enough to need a second line\nEggs', { x: 220, y: 220, width: 180, textAutoResize: 'HEIGHT', listType: 'BULLETED' }),
    text('In the middle', { x: 420, y: 220, width: 150, height: 80, textAutoResize: 'NONE', verticalAlign: 'MIDDLE', textAlign: 'RIGHT' }),
    text('Small, BIG and red', { x: 20, y: 340, styleRanges: [{ start: 7, end: 10, fontSize: 32, fontWeight: 700 }, { start: 15, end: 18, color: { r: 1, g: 0, b: 0 }, textDecoration: 'UNDERLINE' }] }),
    text('This text has only two lines to be in, so the end of it is cut off with dots', { x: 250, y: 330, width: 200, height: 42, textAutoResize: 'NONE', textTruncation: 'ENDING' }),
    text('shouted', { x: 480, y: 340, textCase: 'UPPER', fontWeight: 600 }),
    text('Gradient', { x: 20, y: 400, fontSize: 48, fontWeight: 700, fills: [linear([0, 0], [1, 0], [0, [1, 0, 0]], [1, [0, 0, 1]])] }),
    text('Struck out', { x: 280, y: 410, textDecoration: 'STRIKETHROUGH' }),
    text('Trimmed', { x: 400, y: 400, fontSize: 40, leadingTrim: 'CAP_HEIGHT' }),
  ],
  layout: [
    box({ x: 20, y: 20, ...auto('HORIZONTAL', { itemSpacing: 12, paddingLeft: 16, paddingRight: 16, paddingTop: 8, paddingBottom: 8, counterAxisAlignItems: 'CENTER' }), fills: ['#1e293b'], cornerRadius: 8 }, [
      rect({ width: 24, height: 24, fills: ['#f97316'] }),
      text('Button label', { fills: ['#ffffff'] }),
    ]),
    box({ x: 20, y: 90, ...auto('HORIZONTAL', { itemSpacing: 10 }), layoutSizingHorizontal: 'FIXED', width: 540, fills: ['#f1f5f9'], paddingTop: 10, paddingBottom: 10 }, [
      rect({ width: 60, height: 40, fills: ['#2563eb'] }),
      rect({ width: 60, height: 30, fills: ['#16a34a'], layoutSizingHorizontal: 'FILL' }),
      rect({ width: 60, height: 20, fills: ['#e11d48'], layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'FILL' }),
    ]),
    box({ x: 20, y: 170, layoutMode: 'HORIZONTAL', primaryAxisAlignItems: 'SPACE_BETWEEN', counterAxisAlignItems: 'MAX', width: 540, height: 60, fills: ['#e0f2fe'] }, [
      rect({ width: 40, height: 40, fills: ['#2563eb'] }),
      rect({ width: 40, height: 50, fills: ['#16a34a'], rotation: 45 }),
      rect({ width: 40, height: 20, fills: ['#e11d48'] }),
    ]),
    box({ x: 20, y: 250, layoutMode: 'HORIZONTAL', layoutWrap: 'WRAP', itemSpacing: 8, counterAxisSpacing: 6, width: 200, height: 160, fills: ['#fef9c3'] }, [60, 80, 90, 50, 120].map((width, i) => rect({ width, height: 30 + i * 4, fills: ['#a16207'] }))),
    box({ x: 240, y: 250, layoutMode: 'HORIZONTAL', itemSpacing: -16, itemReverseZIndex: true, ...{ layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' }, fills: [] }, ['#e11d48', '#2563eb', '#16a34a'].map((fill) => ({ type: 'ELLIPSE', props: { width: 48, height: 48, fills: [fill], strokes: ['#ffffff'], strokeWeight: 3 } }))),
    box({ x: 240, y: 320, layoutMode: 'GRID', width: 320, height: 130, itemSpacing: 10, counterAxisSpacing: 10, gridColumnSizes: [{ type: 'FLEX', value: 1 }, { type: 'FLEX', value: 2 }, { type: 'FIXED', value: 60 }], gridRowSizes: [{ type: 'FLEX', value: 1 }, { type: 'FLEX', value: 1 }], fills: ['#ede9fe'] }, [
      rect({ width: 20, height: 20, layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'FILL', fills: ['#7c3aed'] }),
      rect({ width: 40, height: 20, fills: ['#db2777'] }),
      rect({ width: 20, height: 20, layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'FILL', gridRowSpan: 2, fills: ['#0891b2'] }),
      rect({ width: 20, height: 20, layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'FILL', gridColumnSpan: 2, fills: ['#65a30d'] }),
    ]),
    box({ x: 420, y: 20, width: 140, height: 60, layoutMode: 'VERTICAL', itemsReversed: true, counterAxisAlignItems: 'STRETCH', strokes: ['#000000'], strokeWeight: 4, strokesIncludedInLayout: true }, [rect({ width: 20, height: 20, fills: ['#e11d48'] }), rect({ width: 20, height: 12, fills: ['#2563eb'] })]),
    box({ x: 420, y: 250, width: 140, height: 50, layoutMode: 'HORIZONTAL', fills: ['#e2e8f0'] }, [rect({ width: 30, height: 30, fills: ['#0f172a'] }), rect({ x: 100, y: 10, width: 60, height: 20, layoutPositioning: 'ABSOLUTE', fills: ['#f97316'] })]),
  ],
};

/** A visitor's window on a website, with its fonts and pictures there. */
async function visit(context: BrowserContext, site: MadeSite, size: { width: number; height: number }, path = ''): Promise<Page> {
  const visitor = await context.newPage();
  await visitor.setViewportSize(size);
  await hostSite(visitor, site);
  await visitor.goto(`${SITE}${path}`);
  await settled(visitor);
  return visitor;
}

async function settled(visitor: Page): Promise<void> {
  await visitor.evaluate(() => document.fonts.ready);
  await visitor.evaluate(() => Promise.all([...document.images].filter((image) => image.offsetParent).map((image) => image.decode())));
}

/** Compares what a visitor sees with a picture from the canvas. The pictures are kept with EVORA_KEEP_PICTURES set. */
async function looksLike(page: Page, visitor: Page, drawn: string, name: string, slack = 0): Promise<number> {
  const shot = await visitor.screenshot();
  if (process.env.EVORA_KEEP_PICTURES) {
    mkdirSync('test-results/websites', { recursive: true });
    writeFileSync(`test-results/websites/${name}-page.png`, shot);
    writeFileSync(`test-results/websites/${name}-canvas.png`, Buffer.from(drawn.split(',')[1] as string, 'base64'));
    writeFileSync(`test-results/websites/${name}.html`, await visitor.content());
  }
  return difference(page, `data:image/png;base64,${shot.toString('base64')}`, drawn, slack);
}

for (const [name, children] of Object.entries(FRAMES)) {
  test(`a page looks as it does on the canvas: ${name}`, async ({ page, context }) => {
    await page.goto('/');
    const site = await makeSite(page, [{ type: 'FRAME', id: 'root', props: { name, width: 600, height: 480 }, children }], undefined, { 'photo.png': await picture(page) });
    const visitor = await visit(context, site, { width: 600, height: 480 });
    expect(await looksLike(page, visitor, site.pictures.root as string, name, name === 'text' ? 1 : 0)).toBeLessThan(0.005);
  });
}

const constraint = (horizontal: string, vertical = 'MIN'): unknown => ({ constraints: { horizontal, vertical } });

test('in a wider and a narrower window, constraints and Auto Layout do what they do in the editor', async ({ page, context }) => {
  await page.goto('/');
  const held: Spec = {
    type: 'FRAME',
    id: 'held',
    props: { name: 'Held', width: 600, height: 400, fills: ['#f8fafc'] },
    children: [
      rect({ x: 20, y: 20, width: 80, height: 40, fills: ['#e11d48'] }),
      rect({ x: 500, y: 20, width: 80, height: 40, fills: ['#2563eb'], ...(constraint('MAX') as object) }),
      rect({ x: 260, y: 20, width: 80, height: 40, fills: ['#16a34a'], ...(constraint('CENTER') as object) }),
      rect({ x: 20, y: 80, width: 560, height: 40, fills: ['#facc15'], strokes: ['#000000'], strokeWeight: 2, ...(constraint('STRETCH') as object) }),
      rect({ x: 120, y: 140, width: 180, height: 40, fills: ['#7c3aed'], ...(constraint('SCALE') as object) }),
      { type: 'GROUP', props: { x: 330, y: 140, width: 180, height: 60, ...(constraint('SCALE') as object) }, children: [rect({ x: 0, y: 0, width: 90, height: 60, fills: ['#0891b2'] }), rect({ x: 90, y: 20, width: 90, height: 40, fills: ['#0f172a'] })] },
      box({ x: 20, y: 220, width: 560, height: 60, layoutMode: 'HORIZONTAL', itemSpacing: 20, fills: ['#e2e8f0'], ...(constraint('STRETCH') as object) }, [rect({ width: 50, height: 60, fills: ['#0f172a'] }), rect({ width: 50, height: 60, layoutSizingHorizontal: 'FILL', fills: ['#f97316'] }), rect({ width: 50, height: 60, layoutSizingHorizontal: 'FILL', maxWidth: 200, fills: ['#65a30d'] })]),
      { type: 'STAR', props: { x: 20, y: 300, width: 560, height: 80, fills: ['#db2777'], ...(constraint('STRETCH') as object) } },
    ],
  };
  const site = await makeSite(page, [held], undefined, {}, [420, 900]);
  const visitor = await visit(context, site, { width: 600, height: 400 });
  expect(await looksLike(page, visitor, site.pictures.held as string, 'held')).toBeLessThan(0.005);
  for (const width of [900, 420]) {
    await visitor.setViewportSize({ width, height: 400 });
    expect(await looksLike(page, visitor, site.pictures[`held@${width}`] as string, `held-${width}`), `${width} wide`).toBeLessThan(0.005);
  }

  const column: Spec = {
    type: 'FRAME',
    id: 'column',
    props: { name: 'Column', width: 600, height: 400, layoutMode: 'VERTICAL', paddingTop: 20, paddingBottom: 20, paddingLeft: 20, paddingRight: 20, itemSpacing: 12, fills: ['#ffffff'] },
    children: [
      text('A heading over the whole width', { fontSize: 28, fontWeight: 700, layoutSizingHorizontal: 'FILL', textAutoResize: 'HEIGHT', width: 560 }),
      text('Words that are wrapped again when the window is narrower than the frame was, as the text fills the width it is given by the layout around it.', { layoutSizingHorizontal: 'FILL', textAutoResize: 'HEIGHT', width: 560 }),
      box({ layoutMode: 'HORIZONTAL', layoutWrap: 'WRAP', itemSpacing: 10, counterAxisSpacing: 10, layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG', width: 560, fills: [] }, ['#e11d48', '#2563eb', '#16a34a', '#facc15'].map((fill) => rect({ width: 130, height: 50, fills: [fill] }))),
      rect({ width: 100, height: 40, layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'FILL', fills: ['#0f172a'] }),
    ],
  };
  const flowing = await makeSite(page, [column], undefined, {}, [420, 900]);
  const second = await visit(context, flowing, { width: 600, height: 400 });
  expect(await looksLike(page, second, flowing.pictures.column as string, 'column', 1)).toBeLessThan(0.005);
  for (const width of [900, 420]) {
    await second.setViewportSize({ width, height: 400 });
    expect(await looksLike(page, second, flowing.pictures[`column@${width}`] as string, `column-${width}`, 1), `${width} wide`).toBeLessThan(0.005);
  }
});

const reaction = (action: Record<string, unknown>, trigger = 'ON_CLICK'): unknown => ({ id: `r${Math.random()}`, trigger: { type: trigger, delay: 0, key: '' }, actions: [{ destinationId: null, transition: { type: 'INSTANT', direction: 'LEFT', duration: 0, easing: 'LINEAR', bezier: [0, 0, 1, 1] }, variableId: null, expression: '', then: [], otherwise: [], ...action }] });

test('pages link to each other, and each window gets the frame made for it', async ({ page, context }) => {
  await page.goto('/');
  const site = await makeSite(
    page,
    [
      { type: 'FRAME', id: 'home-wide', props: { name: 'Home – Desktop', x: 0, width: 1200, height: 900 }, children: [text('Wide home', { x: 20, y: 20 }), text('About us', { x: 20, y: 60, reactions: [reaction({ type: 'NAVIGATE', destinationId: 'about' })] }), text('To the end', { x: 20, y: 100, reactions: [reaction({ type: 'SCROLL_TO', destinationId: 'end' })] }), { type: 'RECTANGLE', id: 'end', props: { name: 'The end', x: 20, y: 800, width: 50, height: 50 } }] },
      { type: 'FRAME', id: 'home-small', props: { name: 'Home – Mobile', x: 1300, width: 400, height: 600 }, children: [text('Small home', { x: 20, y: 20 })] },
      { type: 'FRAME', id: 'about', props: { name: 'About us', x: 1800, width: 1200, height: 700 }, children: [text('Read more here', { x: 20, y: 20, styleRanges: [{ start: 10, end: 14, hyperlink: 'https://example.com/more' }] }), rect({ name: 'Back', x: 20, y: 80, width: 60, height: 30, reactions: [reaction({ type: 'BACK' })] }), rect({ name: 'Hover me', x: 20, y: 130, width: 60, height: 30, reactions: [reaction({ type: 'OPEN_OVERLAY', destinationId: 'home-small' })] }), rect({ name: 'Bad link', x: 20, y: 180, width: 60, height: 30, reactions: [reaction({ type: 'OPEN_LINK', expression: 'javascript:alert(1)' })] })] },
    ],
  );
  expect(Object.keys(site.files).filter((path) => path.endsWith('.html'))).toEqual(['index.html', 'about-us.html']);
  expect(site.notes.find((note) => note.message.startsWith('Only links'))?.layers).toEqual(['Hover me']);
  const visitor = await visit(context, site, { width: 1200, height: 500 });
  await expect(visitor.getByText('Wide home')).toBeVisible();
  await expect(visitor.getByText('Small home')).toBeHidden();
  await visitor.setViewportSize({ width: 390, height: 500 });
  await expect(visitor.getByText('Wide home')).toBeHidden();
  await expect(visitor.getByText('Small home')).toBeVisible();
  await visitor.setViewportSize({ width: 1000, height: 500 });
  await expect(visitor.getByText('Wide home')).toBeVisible();

  await visitor.getByRole('link', { name: 'To the end' }).click();
  await expect.poll(() => visitor.evaluate(() => window.scrollY)).toBeGreaterThan(300);
  await visitor.getByRole('link', { name: 'About us' }).click();
  await expect(visitor).toHaveURL(`${SITE}about-us.html`);
  await expect(visitor).toHaveTitle('About us – Test site');
  const more = visitor.getByRole('link', { name: 'here' });
  await expect(more).toHaveAttribute('href', 'https://example.com/more');
  await expect(more).toHaveAttribute('rel', 'noopener noreferrer');
  expect(await visitor.content()).not.toContain('javascript:');
  await visitor.locator('[data-back]').click();
  await expect(visitor).toHaveURL(`${SITE}#layer-end`);
});
