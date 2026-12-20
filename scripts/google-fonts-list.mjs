/**
 * Writes src/engine/text/googleFontsList.json, the list of Google Fonts
 * families bundled with Evora so that the font picker can search them without
 * a network: each family's name, category, styles and variable axes.
 *
 * The source is the data folder of the npm package `google-font-metadata`
 * (MIT; it records the Google Fonts Developer API's answers):
 *
 *   npm pack google-font-metadata && tar xzf google-font-metadata-*.tgz
 *   node scripts/google-fonts-list.mjs package/data
 *
 * Format: { "version", "source", "families": [[name, category, styles, axes]] }
 * - category: s sans-serif, e serif, d display, h handwriting, m monospace
 * - styles: comma-separated weight/100, "i" for italic ("4,4i,7")
 * - axes: space-separated "tag:min:max:default" ("" for a static family)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('Usage: node scripts/google-fonts-list.mjs <google-font-metadata data folder>');
  process.exit(1);
}
const api = JSON.parse(readFileSync(join(dir, 'api-response.json'), 'utf8'));
const variable = JSON.parse(readFileSync(join(dir, 'variable-response.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(dir, '..', 'package.json'), 'utf8'));
const CATEGORY = { 'sans-serif': 's', serif: 'e', display: 'd', handwriting: 'h', monospace: 'm' };
const axesOf = new Map(variable.map((entry) => [entry.family, entry.axes]));
const styleCode = (variant) => {
  if (variant === 'regular') return '4';
  if (variant === 'italic') return '4i';
  const match = /^(\d)00(italic)?$/.exec(variant);
  return match ? `${match[1]}${match[2] ? 'i' : ''}` : null;
};
const families = api
  .filter((entry) => CATEGORY[entry.category] && !/^Material (Icons|Symbols)/.test(entry.family))
  .map((entry) => {
    const styles = entry.variants.map(styleCode).filter(Boolean);
    const axes = Object.entries(axesOf.get(entry.family) ?? {})
      .map(([tag, axis]) => `${tag}:${Number(axis.min)}:${Number(axis.max)}:${Number(axis.default)}`)
      .join(' ');
    return [entry.family, CATEGORY[entry.category], styles.join(','), axes];
  })
  .sort((a, b) => a[0].localeCompare(b[0]));
const out = { version: 1, source: `google-font-metadata ${pkg.version}`, families };
writeFileSync(new URL('../src/engine/text/googleFontsList.json', import.meta.url), `${JSON.stringify(out).replace(/\],\[/g, '],\n[')}\n`);
console.log(`${families.length} families`);
