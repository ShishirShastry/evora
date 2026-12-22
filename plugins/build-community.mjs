// Bundles the plugins and widgets that fill the Community page of a fresh
// install: those in plugins/community/<slug>/ and the examples in
// plugins/examples/<slug>/, each into
// public/community/plugins/<slug>.evora-plugin, checked with the same rules
// Evora installs with. Run it with Node 22.18 or later:
//
//   node plugins/build-community.mjs
//
// Parts that several plugins share are put in where a file asks for them, by a
// path from the plugin's folder: `<!-- include <file> -->` for a window's
// styles or HTML, `// include <file>` for code, and `/* include <file> */ []`
// for data. So to try a plugin while changing it, bundle it first.
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeBundle, serializeBundle } from '../src/plugins/manifest.ts';

function read(dir, name) {
  return readFileSync(join(dir, name), 'utf8')
    .replace(/<!-- include (\S+\.html) -->/g, (_, file) => read(dir, file))
    .replace(/<!-- include (\S+\.css) -->/g, (_, file) => `<style>\n${readFileSync(join(dir, file), 'utf8')}</style>`)
    .replace(/^\/\/ include (\S+\.js)$/gm, (_, file) => readFileSync(join(dir, file), 'utf8').trim())
    .replace(/\/\* include (\S+) \*\/ \[\]/g, (_, file) => readFileSync(join(dir, file), 'utf8').trim());
}

/** The bundle of the plugin in a folder, with the files it includes put in. */
export function bundleFolder(dir) {
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  return makeBundle(manifest, read(dir, manifest.main ?? 'main.js'), manifest.ui ? read(dir, manifest.ui) : null);
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const out = join(import.meta.dirname, '..', 'public', 'community', 'plugins');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const source of ['examples', 'community']) {
    const root = join(import.meta.dirname, source);
    for (const slug of readdirSync(root).sort()) {
      const dir = join(root, slug);
      if (!statSync(dir).isDirectory()) continue;
      const bundle = bundleFolder(dir);
      writeFileSync(join(out, `${slug}.evora-plugin`), serializeBundle(bundle));
      console.log(`${slug}.evora-plugin: ${bundle.manifest.name} ${bundle.manifest.version} (${bundle.manifest.kind})`);
    }
  }
}
