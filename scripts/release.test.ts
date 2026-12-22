import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { changelogSection, cutChangelog, nextVersion, releaseAssets, withDownloads, withSizes, withVersion } from './release';

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

describe('the next version', () => {
  it('steps up the current one', () => {
    expect(nextVersion('1.3.2', 'patch')).toBe('1.3.3');
    expect(nextVersion('1.3.2', 'minor')).toBe('1.4.0');
    expect(nextVersion('1.3.2', 'major')).toBe('2.0.0');
  });

  it('takes an exact version only when it is higher', () => {
    expect(nextVersion('1.9.0', '1.10.0')).toBe('1.10.0');
    for (const wrong of ['1.9.0', '1.8.5', '0.10.0', '1.10', 'v2.0.0', '01.10.0']) expect(() => nextVersion('1.9.0', wrong)).toThrow();
  });
});

describe('the changelog', () => {
  const log = '# Changelog\n\n## [Unreleased]\n\n### Added\n\n- New.\n\n## [1.3.0] - 2026-12-21\n\n- Old.\n';

  it('dates the unreleased notes and leaves an empty Unreleased above them', () => {
    const cut = cutChangelog(log, '1.4.0', '2026-12-25');
    expect(cut).toBe('# Changelog\n\n## [Unreleased]\n\n## [1.4.0] - 2026-12-25\n\n### Added\n\n- New.\n\n## [1.3.0] - 2026-12-21\n\n- Old.\n');
    expect(changelogSection(cut, '1.4.0')).toBe('### Added\n\n- New.');
    expect(changelogSection(cut, 'Unreleased')).toBe('');
    expect(changelogSection(cut, '1.3.0')).toBe('- Old.');
  });

  it('refuses to release nothing, or the same version twice', () => {
    expect(() => cutChangelog(cutChangelog(log, '1.4.0', '2026-12-25'), '1.5.0', '2026-12-26')).toThrow(/nothing to release/);
    expect(() => cutChangelog(log, '1.3.0', '2026-12-25')).toThrow(/already has/);
  });
});

describe('the repository’s own files', () => {
  it('change only their version', () => {
    for (const file of ['package.json', 'package-lock.json']) {
      const before = read(file).split('\n');
      const after = withVersion(read(file), '99.0.0').split('\n');
      expect(after.length).toBe(before.length);
      const changed = after.filter((line, i) => line !== before[i]);
      expect(changed.map((line) => line.trim())).toEqual(Array(file === 'package.json' ? 1 : 2).fill('"version": "99.0.0",'));
    }
  });

  it('link, after a release, only to files that release holds', () => {
    const assets = releaseAssets('99.0.0');
    for (const file of ['README.md', 'website/index.html']) {
      const links = [...withDownloads(read(file), '99.0.0').matchAll(/\/releases\/download\/v([^/]+)\/([^\s"')]+)/g)];
      expect(links.length).toBeGreaterThan(6);
      for (const [, tag, name] of links) {
        expect(tag).toBe('99.0.0');
        expect(assets).toContain(name);
      }
    }
  });

  it('show the new version and sizes on the website', () => {
    const page = withSizes(withDownloads(read('website/index.html'), '99.0.0'), [
      { name: 'Evora-Setup-99.0.0.exe', size: 200 * 1024 * 1024 },
      { name: 'evora-mcp.mjs', size: 500 * 1024 },
    ]);
    expect(page).toContain('data-asset-size="windows-installer">200 MB<');
    expect(page).toContain('data-asset-size="mcp">500 KB<');
    expect(page).toContain('"softwareVersion": "99.0.0"');
    expect([...page.matchAll(/data-version>([^<]*)/g)].every(([, version]) => version === '99.0.0')).toBe(true);
  });
});
