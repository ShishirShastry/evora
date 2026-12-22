// Makes the evora-icons library from Lucide's icons, through the app's own
// SVG import, so that every icon is a component of vector layers with strokes
// that can be changed. Run it with Node 22.18 or later:
//
//   node community/build-icons.mjs            the design file, its cover and its entry, from icons.json
//   node community/build-icons.mjs <folder>   first reads the icons again from an unpacked lucide-static package
//
// icons.json was made from lucide-static 1.95.0 (`npm pack lucide-static@1.95.0`;
// ISC licence, some icons from Feather under the MIT licence: see
// THIRD_PARTY_NOTICES.md). Lucide is not a dependency of Evora. The Icon
// inserter plugin carries the same icons.json: run plugins/build-community.mjs
// after a change to it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ICON_SECTIONS } from './icon-sections.mjs';
import { appModules, renderNode } from '../server/render.ts';

const LUCIDE_VERSION = '1.95.0';
const ROOT = join(import.meta.dirname, '..');
const DATA = join(import.meta.dirname, 'icons', 'icons.json');
const DATE = '2026-12-22T00:00:00.000Z';

/** Reads the chosen icons from an unpacked lucide-static package into icons.json. */
function readLucide(folder) {
  const { version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
  if (version !== LUCIDE_VERSION) throw new Error(`This is lucide-static ${version}; the notices and this script say ${LUCIDE_VERSION}. Change them together.`);
  const tags = JSON.parse(readFileSync(join(folder, 'tags.json'), 'utf8'));
  const icons = Object.entries(ICON_SECTIONS).flatMap(([section, names]) =>
    names.map((name) => {
      const svg = readFileSync(join(folder, 'icons', `${name}.svg`), 'utf8');
      const body = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>')).trim().replace(/\s*\n\s*/g, '');
      return { name, title: name.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()), section, tags: (tags[name] ?? []).slice(0, 12), body };
    }),
  );
  mkdirSync(join(import.meta.dirname, 'icons'), { recursive: true });
  writeFileSync(DATA, `[\n${icons.map((icon) => JSON.stringify(icon)).join(',\n')}\n]\n`);
}

if (process.argv[2]) readLucide(process.argv[2]);
const icons = JSON.parse(readFileSync(DATA, 'utf8'));

// The app's TypeScript, loaded the way the server does (server/render.ts).
await appModules();
const core = await import('../src/core/index.ts');
const { syncInstances } = await import('../src/core/components/instances.ts');
const hex = (code) => ({ r: parseInt(code.slice(1, 3), 16) / 255, g: parseInt(code.slice(3, 5), 16) / 255, b: parseInt(code.slice(5, 7), 16) / 255 });
const fill = (code, opacity = 1) => [core.solidPaint(hex(code), opacity)];
const INK = '#18181c';
const DIM = '#66666f';

let doc = core.createDocument('Evora icons');
const page = core.getPages(doc)[0].id;
doc = core.patchNodes(doc, { [page]: { name: 'Icons', backgroundColor: hex('#f1f1f4') } });
const add = (type, parentId, props) => {
  const added = core.addLayer(doc, type, parentId, props);
  doc = added.doc;
  return added.id;
};
/** A text in a box of its own width, whose height is worked out here as the app will. */
const text = (parentId, characters, props) => add('TEXT', parentId, { name: characters.slice(0, 40), characters, textAutoResize: 'HEIGHT', layoutSizingVertical: 'HUG', height: Math.round((props.fontSize ?? 12) * 1.21), fills: fill(INK), ...props });

const COLUMNS = 14;
const CELL = { width: 96, height: 80 };
const PAD = 64;
const width = PAD * 2 + COLUMNS * CELL.width;
const sheet = add('FRAME', page, { name: 'Evora icons', x: 0, y: 0, width, height: 100, fills: fill('#ffffff'), cornerRadius: 24, clipsContent: true });
text(sheet, 'Evora icons', { x: PAD, y: PAD, width: 800, fontSize: 44, fontWeight: 700 });
text(sheet, `${icons.length} icons at 24 px with 2 px strokes. Each is a component: place instances from Assets, and change size, stroke and colour as you like.`, { x: PAD, y: PAD + 64, width: 1000, fontSize: 16, fills: fill(DIM) });

let y = PAD + 64 + 72;
const made = new Map();
for (const section of Object.keys(ICON_SECTIONS)) {
  const members = icons.filter((icon) => icon.section === section);
  const rows = Math.ceil(members.length / COLUMNS);
  const frame = add('FRAME', sheet, { name: section, x: PAD, y, width: COLUMNS * CELL.width, height: 56 + rows * CELL.height, fills: [], clipsContent: false });
  add('RECTANGLE', frame, { name: 'Line', x: 0, y: 0, width: COLUMNS * CELL.width, height: 1, fills: fill('#e2e2e7') });
  text(frame, section, { x: 0, y: 20, width: 600, fontSize: 18, fontWeight: 600 });
  text(frame, String(members.length), { x: COLUMNS * CELL.width - 100, y: 22, width: 100, fontSize: 14, textAlign: 'RIGHT', fills: fill(DIM) });
  members.forEach((icon, i) => {
    const at = { x: (i % COLUMNS) * CELL.width, y: 60 + Math.floor(i / COLUMNS) * CELL.height };
    const svg = core.readSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icon.body}</svg>`);
    if (svg.warnings.length) throw new Error(`${icon.name}: ${svg.warnings.join(' ')}`);
    const placed = core.placeSvg(doc, frame, svg, icon.name, { x: at.x + (CELL.width - 24) / 2, y: at.y + 10 });
    const component = core.createComponent(placed.doc, [placed.id]);
    doc = core.patchNodes(component.doc, {
      [component.id]: { name: icon.name, description: icon.tags.join(', '), clipsContent: false },
      // The parts grow and shrink with the icon.
      ...Object.fromEntries(core.getChildIds(component.doc, component.id).map((id) => [id, { constraints: { horizontal: 'SCALE', vertical: 'SCALE' } }])),
    });
    made.set(icon.name, component.id);
    text(frame, icon.title, { x: at.x, y: at.y + 46, width: CELL.width, fontSize: 10, textAlign: 'CENTER', fills: fill(DIM) });
  });
  y += 56 + rows * CELL.height + 32;
}
text(sheet, 'Icons by Lucide (lucide.dev), ISC licence. Some of them come from Feather by Cole Bemis, MIT licence.', { x: PAD, y: y + 8, width: 1000, fontSize: 13, fills: fill(DIM) });
doc = core.patchNodes(doc, { [sheet]: { height: y + 8 + 16 + PAD } });

// The cover: a page of the same file, with instances of the icons on tiles.
const second = core.addPage(doc, 'Cover');
doc = core.patchNodes(second.doc, { [second.id]: { backgroundColor: hex('#f1f1f4') } });
const cover = add('FRAME', second.id, { name: 'Cover', width: 1280, height: 800, clipsContent: true, fills: fill('#ffd23f') });
text(cover, 'Evora icons', { x: 88, y: 268, width: 520, fontSize: 84, fontWeight: 700, letterSpacing: -2 });
text(cover, `${icons.length} open-source icons\nas editable components`, { x: 92, y: 392, width: 460, height: 78, fontSize: 32, fills: fill('#4a3c00') });
const SHOWN = ['heart', 'camera', 'rocket', 'bell', 'map-pin', 'palette', 'star', 'calendar', 'music', 'shopping-bag', 'cloud-rain', 'message-circle', 'search', 'coffee', 'chart-column', 'lightbulb', 'leaf', 'user', 'plane', 'lock', 'gift', 'sun', 'code', 'bike', 'mail'];
SHOWN.forEach((name, i) => {
  const [column, row] = [i % 5, Math.floor(i / 5)];
  const tile = add('FRAME', cover, { name: `Tile, ${name}`, x: 616 + column * 156, y: 20 + row * 156 - (column % 2 ? 0 : 78) + 30, width: 136, height: 136, cornerRadius: 32, fills: fill('#ffffff'), clipsContent: false });
  const before = doc;
  const instance = core.createInstance(doc, made.get(name), { parentId: tile, at: { x: 40, y: 40 } });
  doc = syncInstances(before, doc, true);
  doc = instance.doc;
  // What an instance shows is copied from its component; the editor does this after every change.
  doc = syncInstances(before, doc, false);
  // Scaled rather than resized, so that the strokes grow too.
  doc = core.rescaleNodes(doc, [instance.id], 56 / 24);
  doc = core.patchNodes(doc, { [instance.id]: { x: 40, y: 40 } });
});

const { doc: checked, repairs } = core.repairDocument(doc);
if (repairs.length) throw new Error(`The file needs repairs: ${repairs.join('; ')}`);
const out = (...path) => {
  const file = join(ROOT, ...path);
  mkdirSync(join(file, '..'), { recursive: true });
  return file;
};
writeFileSync(out('public', 'community', 'files', 'evora-icons.evora'), core.serializeFile(core.toFile(checked, { createdAt: DATE, updatedAt: DATE })));
const picture = await renderNode(checked, cover, 'png', 0.5, () => null);
writeFileSync(out('public', 'community', 'covers', 'evora-icons.png'), picture.bytes);
const entry = {
  slug: 'evora-icons',
  kind: 'icons',
  title: 'Evora icons',
  description: `${icons.length} clean 24 px icons for apps and websites, in ${Object.keys(ICON_SECTIONS).length} sections. Every icon is a component with editable strokes, so you can change its size, thickness and colour. Icons by Lucide.`,
  tags: ['icons', 'icon library', 'components', 'interface', 'outline', 'lucide'],
  license: 'ISC (Lucide); some icons MIT (Feather)',
  createdAt: '2026-12-22',
  updatedAt: '2026-12-22',
};
writeFileSync(out('community', 'resources', 'evora-icons.json'), `${JSON.stringify(entry, null, 2)}\n`);
console.log(`evora-icons: ${icons.length} icons`);
