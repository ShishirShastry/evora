/**
 * Writes `public/community/index.json`: the list of what the Community has
 * without a server (src/ui/community/included.ts reads it). Run it after adding or
 * changing a file or a plugin:
 *
 *   node community/build-index.ts
 *
 * - `community/resources/<slug>.json` describes a file: its kind, title,
 *   description, tags, licence and dates (and, optionally, `order`: lower
 *   comes first among the recommended). The file itself is
 *   `public/community/files/<slug>.evora` and its cover
 *   `public/community/covers/<slug>.png`.
 * - `public/community/plugins/<slug>.evora-plugin` is a plugin or widget,
 *   which describes itself.
 *
 * Everything here ships with Evora, so it must be made for Evora or have a
 * licence that lets it be given away.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncludedIndex, IncludedPlugin, IncludedResource } from '../src/ui/community/included.ts';
import { parseBundle } from '../src/plugins/manifest.ts';

const KINDS = ['template', 'ui-kit', 'components', 'icons', 'file'];

interface Description extends Omit<IncludedResource, 'id'> {
  slug: string;
  order?: number;
}

function names(folder: string, extension: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith(extension))
    .map((name) => name.slice(0, -extension.length))
    .sort();
}

/** The list, from the folders under `root` (the repository). Throws when a file, a cover or a description is missing. */
export function buildIndex(root: string): IncludedIndex {
  const out = join(root, 'public', 'community');
  const described = names(join(root, 'community', 'resources'), '.json');
  for (const slug of names(join(out, 'files'), '.evora')) if (!described.includes(slug)) throw new Error(`public/community/files/${slug}.evora has no community/resources/${slug}.json.`);

  const resources = described
    .map((slug) => {
      const entry = JSON.parse(readFileSync(join(root, 'community', 'resources', `${slug}.json`), 'utf8')) as Description;
      const where = `community/resources/${slug}.json`;
      if (!/^evora(-[a-z0-9]+)+$/.test(slug) || entry.slug !== slug) throw new Error(`${where}: "slug" must be the file's name, "evora-" and then lowercase letters, digits and "-".`);
      if (!KINDS.includes(entry.kind)) throw new Error(`${where}: "kind" must be one of ${KINDS.join(', ')}.`);
      for (const key of ['title', 'description', 'license', 'createdAt', 'updatedAt'] as const) if (!entry[key]) throw new Error(`${where}: "${key}" is missing.`);
      for (const file of [`files/${slug}.evora`, `covers/${slug}.png`]) if (!existsSync(join(out, file))) throw new Error(`public/community/${file} is missing.`);
      return entry;
    })
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.title.localeCompare(b.title, 'en'))
    .map(({ slug, kind, title, description, tags, license, createdAt, updatedAt }): IncludedResource => ({ id: slug, kind, title, description, tags: tags ?? [], license, createdAt, updatedAt }));

  // A bundle has no date of its own: a version keeps the date it was first listed with.
  const indexFile = join(out, 'index.json');
  const before = existsSync(indexFile) ? (JSON.parse(readFileSync(indexFile, 'utf8')) as IncludedIndex).plugins : [];
  const plugins = names(join(out, 'plugins'), '.evora-plugin')
    .map((slug): IncludedPlugin => {
      const { manifest } = parseBundle(JSON.parse(readFileSync(join(out, 'plugins', `${slug}.evora-plugin`), 'utf8')));
      const same = before.find((entry) => entry.id === manifest.id && entry.version === manifest.version);
      return {
        id: manifest.id,
        name: manifest.name,
        description: manifest.description,
        version: manifest.version,
        kind: manifest.kind,
        author: manifest.author,
        updatedAt: same?.updatedAt ?? new Date().toISOString(),
        file: `plugins/${slug}.evora-plugin`,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const twice = plugins.find((entry, index) => plugins.findIndex((other) => other.id === entry.id) !== index);
  if (twice) throw new Error(`Two plugins have the ID ${twice.id}.`);
  return { resources, plugins };
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const root = join(import.meta.dirname, '..');
  const index = buildIndex(root);
  writeFileSync(join(root, 'public', 'community', 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
  console.log(`public/community/index.json: ${index.resources.length} files, ${index.plugins.length} plugins and widgets`);
}
