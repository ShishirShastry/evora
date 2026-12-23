import { expect, test, type Page } from '@playwright/test';
import { button, canvas, draw, field, layer, menu, newFile, pixel, section, set } from './v11-helpers';

/**
 * React components in code layers, in the real browser: writing one, what is
 * said about mistakes, its props while it runs, in instances, in a prototype
 * and on a website, and that the sandbox lets nothing through.
 */

const dialog = (page: Page, name = 'Add code layer') => page.getByRole('dialog', { name });

const SQUARE = `import { useState, useEffect } from 'react';

type Props = { label?: string; color?: Color; size?: number; loud?: boolean; tone?: 'calm' | 'wild' };

export default function Square({ label = 'Square', color = '#008000', size = 100, loud = false, tone = 'calm' }: Props) {
  const [clicks, setClicks] = useState<number>(0);
  useEffect(() => { document.title = label; }, [label]);
  return (
    <button style={{ width: '100%', height: '100vh', border: 0, background: color }} onClick={() => setClicks((n) => n + 1)}>
      {loud ? label.toUpperCase() : label} {size} {tone} {clicks > 0 && <b>{clicks}</b>}
    </button>
  );
}
`;

async function open(page: Page): Promise<void> {
  await menu(page, 'File', 'Add code layer…');
  await dialog(page).getByRole('combobox', { name: 'Kind of code' }).selectOption('react');
}

async function add(page: Page, source: string): Promise<void> {
  await open(page);
  await dialog(page).getByRole('textbox', { name: 'Component' }).fill(source);
  await dialog(page).getByRole('tab', { name: 'CSS' }).click();
  await dialog(page).getByRole('textbox', { name: 'CSS' }).fill('');
  await button(dialog(page), 'Add to canvas').click();
  await expect(dialog(page)).toHaveCount(0, { timeout: 15_000 });
}

const live = (page: Page) => page.frameLocator('iframe[title="Code"]').getByRole('button');

async function colour(page: Page): Promise<number[]> {
  const box = await page.locator('[data-code-run]').boundingBox();
  const host = await canvas(page).boundingBox();
  if (!box || !host) throw new Error('no Run button');
  return pixel(page, box.x + box.width - 300 - host.x, box.y + box.height + 40 - host.y);
}

test('a React component is written, with its mistakes shown by line, and React is loaded only for it', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', (request) => scripts.push(request.url()));
  await newFile(page);
  await open(page);
  expect(scripts.some((url) => url.includes('react-sandbox'))).toBe(false);
  await button(dialog(page), 'Run').click();
  const preview = dialog(page).frameLocator('iframe[title="Code preview"]');
  await preview.getByRole('button').click();
  await expect(preview.getByRole('button')).toHaveText('Clicked 1 times');
  expect(scripts.some((url) => url.includes('react-sandbox'))).toBe(true);
  await page.screenshot({ path: 'test-results/react-dialog.png' });

  const source = dialog(page).getByRole('textbox', { name: 'Component' });
  const alert = dialog(page).getByRole('alert');
  await source.fill('export default function A() {\n  return (\n    <p>\n      <b>x</i>\n    </p>\n  );\n}');
  await button(dialog(page), 'Run').or(button(dialog(page), 'Run again')).click();
  await expect(alert).toHaveText('Line 4: </i> does not fit <b>, which is open here.');
  // While it is drawn, in an effect, on a click, and before any of it.
  const cases: [string, string][] = [
    ['type P = {\n  a: string;\n};\nexport default function A(p: P) {\n  const b = 1;\n  return <p>{\n    missing}</p>;\n}', 'Line 7: missing is not defined'],
    ["import { useEffect } from 'react';\nexport default function A() {\n  useEffect(() => {\n    throw new Error('from an effect');\n  }, []);\n  return <p>x</p>;\n}", 'Line 4: from an effect'],
    ['const a = 1;\nconst b = missing;\nexport default function A() { return <p>x</p>; }', 'Line 2: missing is not defined'],
    ['export default function A() {\n  return <p>{{ a: 1 }}</p>;\n}', 'An object cannot be shown as it is. Show one of its values, or use a list.'],
    ['export default function A() {\n  Promise.reject(\n    new Error("late"));\n  return <p>x</p>;\n}', 'Line 3: late'],
    ['export default function A() {\n  return <p>x</p>;\n}\nconst B = 08n;', 'Line 4: '],
  ];
  for (const [code, message] of cases) {
    await source.fill(code);
    await button(dialog(page), 'Run').or(button(dialog(page), 'Run again')).click();
    await expect(alert).toContainText(message);
  }
  await source.fill("export default function A() {\n  return <button onClick={() => {\n    throw new Error('from a click');\n  }}>go</button>;\n}");
  await button(dialog(page), 'Run').or(button(dialog(page), 'Run again')).click();
  await preview.getByRole('button').click();
  await expect(alert).toHaveText('Line 3: from a click');
});

test('its props are fields that change it while it runs, and its picture', async ({ page }) => {
  const errors = await newFile(page);
  await add(page, SQUARE);
  await expect.poll(() => colour(page)).toEqual([0, 128, 0]);
  await button(page, 'Run Code').click();
  await expect(live(page)).toHaveText('Square 100 calm');
  await live(page).click();
  await expect(live(page)).toHaveText('Square 100 calm 1');

  const props = section(page, 'Props');
  await set(props, 'Prop label', 'Hello');
  await expect(live(page)).toHaveText('Hello 100 calm 1');
  await set(props, 'Prop size', '7');
  await props.getByRole('checkbox', { name: 'Prop loud' }).check();
  await props.getByRole('combobox', { name: 'Prop tone' }).selectOption('wild');
  await expect(live(page)).toHaveText('HELLO 7 wild 1');
  await field(props, 'Prop color hex').fill('0000ff');
  await field(props, 'Prop color hex').press('Enter');
  await expect(live(page)).toHaveCSS('background-color', 'rgb(0, 0, 255)');
  await page.screenshot({ path: 'test-results/react-props.png' });
  // It never started again, and its picture has followed.
  await expect(live(page)).toHaveText('HELLO 7 wild 1');
  await button(page, 'Stop Code').click();
  await expect.poll(() => colour(page)).toEqual([0, 0, 255]);
  await button(props, 'Reset prop color').click();
  await expect.poll(() => colour(page)).toEqual([0, 128, 0]);
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  await expect.poll(() => colour(page)).toEqual([0, 0, 255]);

  await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
  await page.reload();
  await layer(page, 'Code').click();
  await expect(field(page, 'Prop label')).toHaveValue('Hello');
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(errors).toEqual([]);
});

const HOSTILE = `export default function Bad() {
  const [out, setOut] = React.useState('waiting');
  React.useEffect(() => { (async () => {
    const out: Record<string, string> = {};
    const attempt = async (name: string, run: () => unknown) => { try { out[name] = String(await run()); } catch { out[name] = 'refused'; } };
    out.origin = String(self.origin);
    await attempt('storage', () => localStorage.length);
    await attempt('parent', () => parent.document.title);
    await attempt('api', async () => (await fetch('APP/api/health')).status);
    await attempt('evaluate', () => (0, eval)('1'));
    await attempt('script', () => new Promise((yes, no) => { const s = document.createElement('script'); s.src = 'APP/x.js'; s.onload = yes; s.onerror = no; document.head.append(s); setTimeout(no, 1500); }));
    await attempt('image', () => new Promise((yes, no) => { const i = new Image(); i.onload = yes; i.onerror = no; i.src = 'APP/icon.png'; }));
    setOut(JSON.stringify(out));
  })(); }, []);
  return <button>{out}</button>;
}`;

test('a component cannot reach the app or the internet', async ({ page }) => {
  await newFile(page);
  await add(page, HOSTILE.replaceAll('APP', new URL(page.url()).origin));
  await button(page, 'Run Code').click();
  await expect(live(page)).toContainText('image');
  const out = JSON.parse((await live(page).textContent()) ?? '{}') as Record<string, string>;
  expect(out).toEqual({ origin: 'null', storage: 'refused', parent: 'refused', api: 'refused', evaluate: 'refused', script: 'refused', image: 'refused' });
});

test('it runs in a prototype and on a website with the props of its layer', async ({ page, context }) => {
  await newFile(page);
  await draw(page, 'f', [40, 60], [700, 560]);
  await add(page, SQUARE);
  await expect(layer(page, 'Code')).toHaveAttribute('aria-level', '2');
  await set(page, 'Prop label', 'Web');
  await button(page, 'Present prototype').click();
  await expect(page.locator('iframe')).toHaveCount(0);
  await button(page, 'Run Code').click();
  await expect(live(page)).toHaveText('Web 100 calm');
  await live(page).click();
  await expect(live(page)).toHaveText('Web 100 calm 1');
  await button(page, 'Back to the editor').click();

  await menu(page, 'File', 'Publish as website…');
  const preview = page.locator('iframe[title="Website preview"]');
  await expect(preview).toBeVisible();
  const html = (await preview.getAttribute('srcdoc')) as string;
  const site = await context.newPage();
  const asked: string[] = [];
  site.on('request', (request) => asked.push(request.url()));
  await site.route('http://site.test/', (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await site.goto('http://site.test/');
  await expect(live(site)).toHaveText('Web 100 calm');
  await live(site).click();
  await expect(live(site)).toHaveText('Web 100 calm 1');
  expect(asked.filter((url) => !/^(?:data|about|blob):/.test(url))).toEqual(['http://site.test/']);
  expect(await site.locator('iframe').getAttribute('sandbox')).toBe('allow-scripts');
});
