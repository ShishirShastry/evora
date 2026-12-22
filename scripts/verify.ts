/**
 * `npm run verify`: what GitHub checks on a pull request, on this computer, before pushing: types, unit
 * tests, the production build, the browser tests and the desktop app's tests. Parts that do not depend on
 * each other run at the same time. Each part's output goes to test-results/verify/, and the end of it is
 * shown when the part fails.
 *
 * The desktop app's window has the same size everywhere (QUIET_SIZE in electron/main.ts), the one that fits
 * GitHub's Windows machines. What this cannot show is how another system draws text: GitHub still runs the
 * tests on Windows, macOS and Linux.
 */
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';

const LOGS = 'test-results/verify';
const LINUX = process.platform === 'linux';
/** The screen of GitHub's Windows machines, for a computer without one. */
const SCREEN = '-screen 0 1024x768x24';
const EDGE = [
  '/opt/microsoft/msedge/msedge',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter((folder) => folder !== undefined).map((folder) => join(folder, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
];
const OTHERS = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];

const node = (...args: string[]): string[] => [process.execPath, ...args];
const playwright = (...args: string[]): string[] => node('node_modules/@playwright/test/cli.js', 'test', ...args);

const running = new Set<ReturnType<typeof spawn>>();
let failed = false;

/** Runs one part to its end. False when it fails. */
function part(name: string, command: string[], env: Record<string, string> = {}): Promise<boolean> {
  const started = performance.now();
  const path = join(LOGS, `${name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}.log`);
  const log = createWriteStream(path);
  return new Promise((resolve) => {
    const child = spawn(command[0] as string, command.slice(1), { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    const end = (ok: boolean, why = ''): void => {
      running.delete(child);
      log.end(why, () => {
        console.log(`${ok ? '✓' : '✗'} ${name} (${Math.round((performance.now() - started) / 1000)} s)`);
        if (!ok) {
          failed = true;
          console.log(`${readFileSync(path, 'utf8').trimEnd().split('\n').slice(-60).join('\n')}\n  All of it: ${path}\n`);
        }
        resolve(ok);
      });
    };
    child.on('error', (error) => end(false, `${error.message}\n`));
    child.on('close', (code) => end(code === 0));
  });
}

/** The package.json script as npm runs it. */
const script = (name: string, run: string, env?: Record<string, string>): Promise<boolean> =>
  part(name, process.platform === 'win32' ? ['cmd', '/d', '/s', '/c', `npm run ${run}`] : ['npm', 'run', run], env);

process.on('SIGINT', () => {
  for (const child of running) child.kill();
  process.exit(130);
});

rmSync(LOGS, { recursive: true, force: true });
mkdirSync(LOGS, { recursive: true });

const edge = EDGE.find((path) => existsSync(path));
const browser = edge ?? process.env.EVORA_E2E_BROWSER ?? OTHERS.find((path) => existsSync(path));
if (!browser) {
  console.error('The browser tests need Microsoft Edge, or another Chromium-based browser named by EVORA_E2E_BROWSER.');
  process.exit(1);
}
if (!edge) console.log(`No Microsoft Edge here: the browser tests use ${browser}.`);

// The build checks the types first. The desktop tests need it; the browser tests start a server of their own.
const [built] = await Promise.all([script('Types and builds', 'desktop:build'), script('Unit tests', 'test')]);

const shards = Math.max(1, Math.min(3, Math.floor(availableParallelism() / 2) + 1));
const browserTests = Array.from({ length: shards }, (_, index) =>
  part(`Browser tests ${index + 1} of ${shards}`, playwright('--shard', `${index + 1}/${shards}`), { EVORA_E2E_PORT: String(5181 + index), ...(edge ? {} : { EVORA_E2E_BROWSER: browser }) }),
);
const desktop = playwright('-c', 'e2e/desktop.config.ts');
const desktopTests = built ? part('Desktop tests', LINUX && !process.env.DISPLAY ? ['xvfb-run', '-a', '-s', SCREEN, ...desktop] : desktop) : undefined;
await Promise.all([...browserTests, desktopTests]);

if (!built) console.log('- Desktop tests: not run, because the build failed');
console.log(failed ? '\nNot ready to push.' : '\nEverything GitHub checks here passed.');
process.exit(failed ? 1 : 0);
