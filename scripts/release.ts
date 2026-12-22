/**
 * The steps of a release that change files, run by .github/workflows/cut-release.yml,
 * release.yml and release-links.yml (see RELEASING.md). Runs on Node 24 with nothing installed.
 *
 *   node scripts/release.ts cut <patch|minor|major|X.Y.Z>   sets the version and dates the changelog; prints the version
 *   node scripts/release.ts notes <X.Y.Z>                   prints that version's section of CHANGELOG.md
 *   node scripts/release.ts assets <X.Y.Z>                  prints the files a complete release holds
 *   node scripts/release.ts links <X.Y.Z> [assets.json]     points README.md and website/index.html at that version;
 *                                                           assets.json ([{name, size}]) brings the download sizes up to date
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parts(version: string): [number, number, number] {
  const match = VERSION.exec(version);
  if (!match) throw new Error(`"${version}" is not a version like 1.4.0.`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** The version a release gets: the current one stepped up, or an exact version, which must be higher. */
export function nextVersion(current: string, step: string): string {
  const [major, minor, patch] = parts(current);
  if (step === 'major') return `${major + 1}.0.0`;
  if (step === 'minor') return `${major}.${minor + 1}.0`;
  if (step === 'patch') return `${major}.${minor}.${patch + 1}`;
  const wanted = parts(step);
  const at = wanted.findIndex((n, i) => n !== [major, minor, patch][i]);
  if (at < 0 || wanted[at]! < [major, minor, patch][at]!) throw new Error(`${step} is not higher than the current version, ${current}.`);
  return step;
}

/** The text under "## [name]", up to the next "## " heading. */
export function changelogSection(changelog: string, name: string): string {
  const lines = changelog.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`## [${name}]`));
  if (start < 0) return '';
  const length = lines.slice(start + 1).findIndex((line) => line.startsWith('## '));
  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join('\n').trim();
}

/** Turns "Unreleased" into the version's section, under a new, empty "Unreleased". */
export function cutChangelog(changelog: string, version: string, date: string): string {
  if (!changelogSection(changelog, 'Unreleased')) throw new Error('CHANGELOG.md has nothing under "## [Unreleased]", so there is nothing to release.');
  if (changelog.includes(`\n## [${version}]`)) throw new Error(`CHANGELOG.md already has a section for ${version}.`);
  return changelog.replace(/^## \[Unreleased\].*$/m, `## [Unreleased]\n\n## [${version}] - ${date}`);
}

/** package.json or package-lock.json with the app's version changed and nothing else. */
export function withVersion(json: string, version: string): string {
  const data = JSON.parse(json) as { version: string; packages?: Record<string, { version?: string }> };
  data.version = version;
  const root = data.packages?.[''];
  if (root) root.version = version;
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** Every file a complete release holds: electron-builder's names (package.json "build") and the self-host job's. */
export function releaseAssets(version: string): string[] {
  const mac = ['arm64', 'x64'].flatMap((arch) => [`Evora-${version}-${arch}.dmg`, `Evora-${version}-mac-${arch}.zip`]);
  return [
    `Evora-Setup-${version}.exe`,
    `Evora-Setup-${version}.exe.blockmap`,
    `Evora-${version}-portable.exe`,
    'latest.yml',
    ...mac,
    'latest-mac.yml',
    `Evora-${version}-x86_64.AppImage`,
    `evora_${version}_amd64.deb`,
    'latest-linux.yml',
    `evora-server-${version}.tar.gz`,
    `evora-server-${version}.tar.gz.sha256`,
    'evora-mcp.mjs',
  ];
}

/** Moves the download links to a version. The site's "Evora X.Y" news line is written by hand, so it stays. */
export function withDownloads(text: string, version: string): string {
  return text
    .replace(/(\/releases\/download\/v)\d+\.\d+\.\d+(\/[^\s"')]*)/g, (_, before: string, file: string) => `${before}${version}${file.replace(/\d+\.\d+\.\d+/, version)}`)
    .replace(/(evora-server-)\d+\.\d+\.\d+/g, `$1${version}`)
    .replace(/(<span data-version>)[^<]*/g, `$1${version}`)
    .replace(/("softwareVersion": ")[^"]*/g, `$1${version}`);
}

/** As website/assets/site.js writes sizes. */
function formatSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${Math.round(bytes / (1024 * 1024))} MB`;
}

/** The sizes beside the site's download links, from the release's files. A file that is not in the list keeps its size. */
export function withSizes(html: string, assets: { name: string; size: number }[]): string {
  let out = html;
  for (const [, file, key] of html.matchAll(/\/releases\/download\/v[^/"]+\/([^"]+)" data-asset="([^"]+)"/g)) {
    const asset = assets.find((each) => each.name === file);
    if (asset) out = out.replace(new RegExp(`(data-asset-size="${key}">)[^<]*`, 'g'), `$1${formatSize(asset.size)}`);
  }
  return out;
}

function change(file: string, edit: (text: string) => string): void {
  writeFileSync(file, edit(readFileSync(file, 'utf8')));
}

function main([command, value, extra]: string[]): void {
  if (!value) throw new Error('Usage: node scripts/release.ts cut|notes|assets|links <version>');
  if (command === 'cut') {
    const current = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;
    const version = nextVersion(current, value);
    // Checked first, so that a changelog with nothing to release leaves every file as it was.
    const changelog = cutChangelog(readFileSync('CHANGELOG.md', 'utf8'), version, new Date().toISOString().slice(0, 10));
    writeFileSync('CHANGELOG.md', changelog);
    for (const file of ['package.json', 'package-lock.json']) change(file, (text) => withVersion(text, version));
    console.log(version);
    return;
  }
  parts(value);
  if (command === 'notes') {
    const notes = changelogSection(readFileSync('CHANGELOG.md', 'utf8'), value);
    if (!notes) throw new Error(`CHANGELOG.md has nothing under "## [${value}]".`);
    console.log(notes);
  } else if (command === 'assets') console.log(releaseAssets(value).join('\n'));
  else if (command === 'links') {
    const assets = extra ? (JSON.parse(readFileSync(extra, 'utf8')) as { name: string; size: number }[]) : [];
    change('README.md', (text) => withDownloads(text, value));
    change('website/index.html', (text) => withSizes(withDownloads(text, value), assets));
  } else throw new Error(`Unknown command "${command}".`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
