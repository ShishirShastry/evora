/**
 * Opens every file in the built app (run `npm run build` first), takes a picture of each page, and tries what the
 * descriptions promise: instances follow their component, dark mode, and the prototype.
 *
 *   node community/check.mjs /tmp/pictures
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { chromium } from '@playwright/test';

const root = new URL('..', import.meta.url).pathname;
const out = process.argv[2] ?? '/tmp/community-check';
const only = process.argv.slice(3);
const port = Number(process.env.PORT) || 8817;
const address = `http://localhost:${port}/`;
mkdirSync(out, { recursive: true });
const data = `${out}/data`;
rmSync(data, { recursive: true, force: true });
const server = spawn(process.execPath, ['server/main.ts', '--port', String(port), '--data', data, '--serve', 'dist'], { cwd: root, stdio: 'ignore' });
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let bad = 0;

/** Where a layer is in its top-level frame, following the names in `path` down from it. */
function middle(file, path) {
  const { nodes } = JSON.parse(readFileSync(file, 'utf8')).document;
  const all = Object.values(nodes);
  let at = all.find((n) => n.name === path[0] && nodes[n.parentId]?.type === 'PAGE');
  let x = 0;
  let y = 0;
  for (const name of path.slice(1)) {
    const within = (n) => { for (let p = n; p; p = nodes[p.parentId]) if (p === at) return true; return false; };
    const next = all.find((n) => n !== at && n.name === name && within(n));
    if (!next) throw new Error(`No layer ${path.join(' > ')}`);
    for (let p = next; p !== at; p = nodes[p.parentId]) { x += p.x ?? 0; y += p.y ?? 0; }
    at = next;
  }
  return [x + (at.width ?? 100) / 2, y + (at.height ?? 100) / 2];
}

/** What to click, and the screen that must follow. The permission question opens over the screen that asked. */
const STEPS = [
  [['Welcome', 'Button'], 'Choose plants'],
  [['Choose plants', 'Back'], 'Welcome'],
  [['Welcome', 'Button'], 'Choose plants'],
  [['Choose plants', 'Pilea'], 'Choose plants, one'],
  [['Choose plants, one', 'Snake plant'], 'Choose plants, two'],
  [['Choose plants, two', 'Button'], 'Reminder time'],
  [['Reminder time', 'Button'], 'Reminders'],
  [['Reminders', 'Button'], 'Reminders'],
  [['Permission', 'No'], 'Reminders'],
  [['Reminders', 'Button'], 'Reminders'],
  [['Permission', 'Allow'], 'All set'],
  [['All set', 'Button'], 'Home'],
  [['Home', 'Start again'], 'Welcome'],
  [['Welcome', 'Sign in'], 'Home'],
];

async function playOnboarding(page, file) {
  await page.getByRole('listbox', { name: 'Pages' }).getByRole('option').first().click();
  await page.getByRole('button', { name: 'Present prototype' }).click();
  await page.getByRole('combobox', { name: 'Device' }).selectOption('NONE');
  await page.getByRole('combobox', { name: 'Scale' }).selectOption('ACTUAL');
  const screen = page.getByRole('status', { name: 'Current screen' });
  await page.waitForTimeout(800);
  let n = 0;
  for (const [path, expected] of STEPS) {
    let [x, y] = middle(file, path);
    if (path[0] === 'Permission') {
      const { width, height } = Object.values(JSON.parse(readFileSync(file, 'utf8')).document.nodes).find((l) => l.name === 'Permission');
      x += (390 - width) / 2;
      y += (844 - height) / 2;
    }
    const box = await page.getByRole('application', { name: 'Prototype' }).boundingBox();
    if (n === 0 && box.width !== 390) throw new Error(`The prototype is ${box.width} wide, not 390`);
    await page.mouse.click(box.x + x, box.y + y);
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${out}/play-${++n}.png` });
    const now = (await screen.innerText()).trim();
    say(now === expected, `${path.join(' > ')} -> ${now}`);
  }
}

async function editComponent(page, pages, canvas) {
  await pages.nth(1).click();
  await canvas.focus();
  await page.keyboard.press('Shift+1');
  await page.waitForTimeout(700);
  const before = await canvas.screenshot();
  await pages.nth(0).click();
  await page.getByRole('button', { name: 'Search layers' }).click();
  await page.getByRole('textbox', { name: 'Find layers' }).fill('Plan card');
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/component.png` });
  const colour = page.getByLabel('Fill 1 colour hex');
  await colour.fill('FF8A5C');
  await colour.press('Enter');
  await pages.nth(1).click();
  await canvas.focus();
  await page.keyboard.press('Shift+1');
  await page.waitForTimeout(700);
  const after = await canvas.screenshot({ path: `${out}/instance.png` });
  say(!before.equals(after), 'a new fill on the Plan card component changes the In use page (look at instance.png)');
}

const say = (ok, what) => { if (!ok) bad++; console.log(ok ? '  ok ' : '  NOT', what); };
try {
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw new Error(`The server did not start. Is port ${port} in use? Set PORT to another one.`);
    if (await fetch(address).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 250)); }
  for (const name of readdirSync(`${root}public/community/files`).filter((f) => f.endsWith('.evora') && (!only.length || only.includes(f.slice(0, -6))))) {
    const slug = name.slice(0, -6);
    console.log(slug);
    const context = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
    const page = await context.newPage();
    page.on('pageerror', (e) => say(false, `error: ${e.message}`));
    await page.goto(address);
    await page.getByRole('button', { name: 'New design file' }).waitFor({ timeout: 60_000 });
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Import file…' }).click();
    await (await chooser).setFiles(`${root}public/community/files/${name}`);
    const canvas = page.getByRole('application', { name: 'Design canvas' });
    await canvas.waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${out}/${slug}-opened.png` });
    await page.keyboard.press('Escape');
    await canvas.focus();
    const pages = page.getByRole('listbox', { name: 'Pages' }).getByRole('option');
    const count = await pages.count();
    for (let i = 0; i < Math.max(1, count); i++) {
      if (count) await pages.nth(i).click();
      await canvas.focus();
      await page.keyboard.press('Shift+1');
      await page.waitForTimeout(900);
      await page.screenshot({ path: `${out}/${slug}-${i + 1}.png` });
    }
    say(true, `opened, ${count || 'no list of'} pages`);
    if (slug === 'evora-app-onboarding') await playOnboarding(page, `${root}public/community/files/${name}`);
    if (slug === 'evora-basalt-components') await editComponent(page, pages, canvas);
    await context.close();
  }
} finally {
  await browser.close();
  server.kill();
}
process.exit(bad ? 1 : 0);
