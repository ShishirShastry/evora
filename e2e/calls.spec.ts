import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { arrive, button, canvas, checkErrors, draw, newSharedFile, openAsGuest, signUp, status, type Person } from './v13-people';

/**
 * Audio calls in a shared file, with a browser for each person and Chromium's pretend microphone, which beeps: that
 * sound arrives is measured at the receiving end (the energy of the sound that came in), not taken from what is shown.
 */

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

let browser: Browser;
let ada: Person;
let ben: Person;
let cleo: Person;
let file = '';

/** Before the app's own code: keeps the page's connections and microphones, to measure them. */
function spy(): void {
  const page = window as unknown as { __links: RTCPeerConnection[]; __mics: MediaStreamTrack[]; __relayOnly?: boolean; __asked: number };
  page.__links = [];
  page.__mics = [];
  page.__asked = 0;
  const Original = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Original {
    constructor(config?: RTCConfiguration) {
      // With only a relay allowed and none there, two people cannot connect: as between two strict networks.
      super(localStorage.getItem('test.unreachable') ? { ...config, iceTransportPolicy: 'relay' } : config);
      page.__links.push(this);
    }
  };
  const devices = navigator.mediaDevices;
  const ask = devices.getUserMedia.bind(devices);
  devices.getUserMedia = async (constraints) => {
    page.__asked++;
    const stream = await ask(constraints);
    page.__mics.push(...stream.getTracks());
    return stream;
  };
}

/** The sound energy that has come in so far over each connection that is open. */
const energies = (page: Page): Promise<number[]> =>
  page.evaluate(async () => {
    const out: number[] = [];
    for (const link of (window as unknown as { __links: RTCPeerConnection[] }).__links) {
      if (link.connectionState !== 'connected') continue;
      (await link.getStats()).forEach((stat: { type: string; kind?: string; totalAudioEnergy?: number }) => {
        if (stat.type === 'inbound-rtp' && stat.kind === 'audio') out.push(stat.totalAudioEnergy ?? 0);
      });
    }
    return out;
  });
/** How much energy came in over each connection during `ms`. */
async function heard(page: Page, ms = 2500): Promise<number[]> {
  const before = await energies(page);
  await page.waitForTimeout(ms);
  return (await energies(page)).map((energy, i) => energy - (before[i] ?? 0));
}
/**
 * What silence measures at most in that time. A decoder given silence may still move the last of its 16 bits: that is
 * (1/32768)² for each second, 2.3e-9 in 2.5 seconds. The pretend microphone's beeps measure about 0.5.
 */
const SILENCE = 4 * 2.5 * (1 / 32768) ** 2;
const microphones = (page: Page) => page.evaluate(() => (window as unknown as { __mics: MediaStreamTrack[] }).__mics.map((track) => track.readyState));
const asked = (page: Page) => page.evaluate(() => (window as unknown as { __asked: number }).__asked);

const bar = (page: Page) => page.getByRole('group', { name: 'Call', exact: true });
const inCall = (page: Page) => bar(page).getByRole('list', { name: 'In the call' }).getByRole('listitem');
const joinButton = (page: Page) => page.getByRole('button', { name: /^Join call/ });
const connected = (page: Page, others: number) => expect.poll(async () => (await energies(page)).length, { timeout: 20_000 }).toBe(others);

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const { launchOptions, channel } = test.info().project.use;
  browser = await chromium.launch({ channel, ...launchOptions, args: [...(launchOptions?.args ?? []), '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  [ada, ben, cleo] = [await person('Ada'), await person('Ben'), await person('Cleo')];
  await signUp(ada);
  file = await newSharedFile(ada, 'Talking');
  await button(ada.page, 'Share').click();
  await ada.page.getByRole('radio', { name: /Anyone with the link can view/ }).click();
  await ada.page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  for (const guest of [ben, cleo]) {
    await openAsGuest(guest, file);
    await expect(status(guest.page)).toHaveText('Synced');
  }
});

async function person(name: string): Promise<Person> {
  const made = await arrive(browser, name);
  await made.context.addInitScript(spy);
  await made.page.close();
  // The page made with the context has not run the script yet.
  const page = await made.context.newPage();
  page.on('pageerror', (error) => made.errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && made.errors.push(message.text()));
  return { ...made, page };
}

const expected = new Map<Person, RegExp[]>();
test.afterEach(() => checkErrors([ada, ben, cleo], expected));
test.afterAll(() => browser?.close());

test('one starts a call after reading what it shows of them, another joins, and each hears the other', async () => {
  await expect(button(ada.page, 'Start call')).toBeVisible();
  expect(await asked(ada.page)).toBe(0);
  await button(ada.page, 'Start call').click();
  const told = ada.page.getByRole('dialog', { name: 'Audio calls' });
  await expect(told).toContainText('network (IP) address');
  await ada.page.screenshot({ path: test.info().outputPath('first-call.png') });
  expect(await asked(ada.page)).toBe(0);
  await told.getByRole('button', { name: 'Start the call' }).click();
  await expect(inCall(ada.page)).toHaveCount(1);
  await expect(inCall(ada.page).first()).toHaveAttribute('aria-label', /Ada \(you\)/);

  await expect(joinButton(ben.page)).toBeVisible();
  expect(await asked(ben.page)).toBe(0);
  await joinButton(ben.page).click();
  await ben.page.getByRole('button', { name: 'Enter the call' }).click();
  await connected(ada.page, 1);
  await connected(ben.page, 1);
  expect((await heard(ada.page))[0]).toBeGreaterThan(1e-4);
  expect((await heard(ben.page))[0]).toBeGreaterThan(1e-4);
  // Who speaks is shown, and no server outside was used for it.
  await expect(ada.page.locator('li[data-speaking][aria-label^="Ben"]')).toBeVisible({ timeout: 10_000 });
  await ada.page.screenshot({ path: test.info().outputPath('call.png') });
  expect(await ada.page.evaluate(() => (window as unknown as { __links: RTCPeerConnection[] }).__links.map((link) => link.getConfiguration().iceServers))).toEqual([[]]);
});

test('mute really silences, by the button and by the shortcut while typing', async () => {
  await button(ben.page, 'Mute microphone').click();
  await expect(ada.page.locator('li[aria-label="Ben, muted"]')).toBeVisible();
  await ada.page.waitForTimeout(700);
  expect((await heard(ada.page))[0]).toBeLessThan(SILENCE);
  expect((await heard(ben.page))[0]).toBeGreaterThan(1e-4);
  await canvas(ben.page).focus();
  await ben.page.keyboard.press('ControlOrMeta+Shift+m');
  await expect(button(ben.page, 'Mute microphone')).toHaveAttribute('aria-pressed', 'false');
  expect((await heard(ada.page))[0]).toBeGreaterThan(1e-4);

  // Ada writes a text: the shortcut works in it, and writes nothing.
  await draw(ada.page, 't', [200, 200], [500, 260]);
  await ada.page.keyboard.type('note');
  await ada.page.keyboard.press('ControlOrMeta+Shift+m');
  await expect(button(ada.page, 'Mute microphone')).toHaveAttribute('aria-pressed', 'true');
  await ada.page.keyboard.press('ControlOrMeta+Shift+m');
  await expect(button(ada.page, 'Mute microphone')).toHaveAttribute('aria-pressed', 'false');
  await ada.page.keyboard.press('Escape');
  await expect(ada.page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem', { name: 'note' })).toBeVisible();
});

test('a third person joins muted, hears both, and can choose the devices', async () => {
  await joinButton(cleo.page).click();
  const told = cleo.page.getByRole('dialog', { name: 'Audio calls' });
  await told.getByRole('checkbox', { name: 'Join calls muted' }).check();
  await told.getByRole('button', { name: 'Enter the call' }).click();
  for (const one of [ada, ben, cleo]) {
    await connected(one.page, 2);
    await expect(inCall(one.page)).toHaveCount(3);
  }
  await expect(button(cleo.page, 'Mute microphone')).toHaveAttribute('aria-pressed', 'true');
  for (const energy of await heard(cleo.page)) expect(energy).toBeGreaterThan(1e-4);
  const atAda = await heard(ada.page);
  expect(atAda.filter((energy) => energy > 1e-4)).toHaveLength(1);
  expect(atAda.filter((energy) => energy < SILENCE)).toHaveLength(1);
  await ada.page.screenshot({ path: test.info().outputPath('three.png') });

  await button(ben.page, 'Call settings').click();
  const settings = ben.page.getByRole('dialog', { name: 'Call settings' });
  const choices = settings.getByRole('combobox', { name: 'Microphone' }).locator('option');
  await expect.poll(() => choices.count()).toBeGreaterThan(1);
  await ben.page.screenshot({ path: test.info().outputPath('settings.png') });
  await settings.getByRole('combobox', { name: 'Microphone' }).selectOption({ index: 1 });
  await expect.poll(() => microphones(ben.page)).toEqual(['ended', 'live']);
  await settings.getByRole('combobox', { name: 'Speaker' }).selectOption({ index: 1 });
  await ben.page.keyboard.press('Escape');
  // The other microphone is what Ada hears now.
  expect((await heard(ada.page)).filter((energy) => energy > 1e-4)).toHaveLength(1);
});

test('the call goes on while the live connection is lost for a moment', async () => {
  const links = await ben.page.evaluate(() => (window as unknown as { __links: unknown[] }).__links.length);
  await ben.page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(ada.page.locator('li[aria-label="Ben, reconnecting"]')).toBeVisible();
  expect((await heard(ada.page)).filter((energy) => energy > 1e-4)).toHaveLength(1);
  await ben.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(status(ben.page)).toHaveText('Synced');
  await expect(ada.page.locator('li[aria-label^="Ben"]:not([aria-label*="reconnecting"])')).toBeVisible();
  expect(await heard(ben.page)).toHaveLength(2);
  // The same connections as before.
  expect(await ben.page.evaluate(() => (window as unknown as { __links: unknown[] }).__links.length)).toBe(links);
});

test('somebody who reloads is gone, and joins again without a ghost', async () => {
  await cleo.page.reload();
  // Opening a file again takes long on a busy computer.
  await expect(status(cleo.page)).toHaveText('Synced', { timeout: 30_000 });
  await expect(inCall(ada.page)).toHaveCount(2);
  await expect(joinButton(cleo.page)).toBeVisible();
  expect(await asked(cleo.page)).toBe(0);
  // One click now: what a call shows was read before, and muted is remembered.
  await joinButton(cleo.page).click();
  await expect(inCall(ada.page)).toHaveCount(3);
  await connected(cleo.page, 2);
  await expect(button(cleo.page, 'Mute microphone')).toHaveAttribute('aria-pressed', 'true');
});

test('leaving, and closing the file, let go of the microphone', async () => {
  await bar(ben.page).getByRole('button', { name: 'Leave' }).click();
  await expect(bar(ben.page)).toHaveCount(0);
  expect(new Set(await microphones(ben.page))).toEqual(new Set(['ended']));
  await expect(inCall(ada.page)).toHaveCount(2);
  expect(await microphones(cleo.page)).toEqual(['live']);
  await cleo.page.evaluate(() => (window.location.hash = '#/'));
  await expect.poll(() => microphones(cleo.page)).toEqual(['ended']);
  await expect(inCall(ada.page)).toHaveCount(1);
});

test('a frame in the page, as code layers and plugins have, gets no microphone', async () => {
  expected.set(ada, [/^Permissions policy violation: microphone is not allowed/]);
  // The browser here says yes to every page that may ask, and Ada's page is using the microphone at this moment.
  const answer = await ada.page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.srcdoc = `<script>Promise.resolve().then(() => navigator.mediaDevices.getUserMedia({ audio: true })).then(() => 'given', (error) => error.name).then((name) => parent.postMessage({ microphone: name }, '*'))</script>`;
        window.addEventListener('message', (event) => {
          if (event.data?.microphone) resolve(event.data.microphone as string);
        });
        document.body.append(frame);
      }),
  );
  expect(answer).toMatch(/^(NotAllowed|Security)Error$/);
});

test('two people who cannot connect are told whom they cannot hear', async () => {
  await ben.page.evaluate(() => localStorage.setItem('test.unreachable', '1'));
  await joinButton(ben.page).click();
  await expect(ben.page.getByRole('status').filter({ hasText: 'You and Ada cannot hear each other' })).toBeVisible({ timeout: 30_000 });
  await expect(ada.page.getByRole('status').filter({ hasText: 'You and Ben cannot hear each other' })).toBeVisible({ timeout: 30_000 });
  await ada.page.screenshot({ path: test.info().outputPath('unreachable.png') });
  await bar(ben.page).getByRole('button', { name: 'Leave' }).click();
  await expect(ada.page.getByText('cannot hear each other')).toHaveCount(0);
  await ben.page.evaluate(() => localStorage.removeItem('test.unreachable'));
});

test('a microphone that is refused is said, and one is not in the call', async () => {
  await ben.page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError'));
  });
  await joinButton(ben.page).click();
  await expect(ben.page.getByRole('alert').filter({ hasText: 'may not use the microphone' })).toBeVisible();
  await expect(inCall(ada.page)).toHaveCount(1);
  await ben.page.getByRole('alert').getByRole('button', { name: 'OK' }).click();
});

test('the owner switches calls off: the call ends and nobody can start one', async () => {
  await button(ada.page, 'Share').click();
  const share = ada.page.getByRole('dialog');
  await share.getByRole('checkbox', { name: /Audio calls in this file/ }).click();
  await expect(ada.page.getByRole('alert').filter({ hasText: 'switched calls off' })).toBeVisible();
  expect(new Set(await microphones(ada.page))).toEqual(new Set(['ended']));
  await share.screenshot({ path: test.info().outputPath('share.png') });
  await share.getByRole('button', { name: 'Close' }).click();
  await expect(joinButton(ben.page)).toHaveCount(0);
  await expect(button(ben.page, 'Start call')).toHaveCount(0);
  await expect(button(ada.page, 'Start call')).toHaveCount(0);
});
