import { box, col, comp, ell, icon, path, poly, rect, row, text, use } from '../lib/kit.js';

export const meta = {
  slug: 'evora-portfolio', kind: 'template', title: 'Portfolio: Studio Oblong',
  description: 'A portfolio site for a small design studio that does not exist: a home page and one project page. A strict twelve-column grid, very large type, one colour, and four pieces of geometric artwork drawn as vectors.',
  tags: ['portfolio', 'website', 'studio', 'typography', 'template'],
};

const INK = '$ink', RED = '$red';
/** Artwork for the made-up projects. */
export const art = {
  kites: (w, h) => box('Artwork / Kites', { w, h, bg: '#1639ff' }, ...[[0.3, 0.42, 0.34, '#ffd400', '#ff9d00', -18], [0.68, 0.34, 0.22, '#ff6fae', '#e0357f', 14], [0.8, 0.72, 0.15, '#ffffff', '#c9d2ff', -8]].flatMap(([x, y, s, a, b, r], i) => { const k = (h * s) / 100; return [
    path(`String ${i + 1}`, `M0 0C${w * 0.06} ${h * 0.2} ${-w * 0.06} ${h * 0.4} ${w * 0.03} ${h * (1 - y) + 10}`, { x: w * x - (i === 2 ? 4 : 14), y: h * y + 40 * k, stroke: '#ffffff', sw: 2.5 }),
    box(`Kite ${i + 1}`, { x: w * x - 60 * k, y: h * y - 85 * k, w: 120 * k, h: 170 * k, clip: false, rot: r }, path('Left', 'M60 0L0 60L60 170Z', { scale: k, bg: a }), path('Right', 'M60 0L120 60L60 170Z', { scale: k, bg: b }))]; }),
    ...[0, 1, 2].map((i) => rect(`Wind ${i + 1}`, { x: w * (0.06 + i * 0.09), y: h * (0.82 + i * 0.05), w: w * 0.22, h: 6, r: 3, bg: '#5b75ff' }))),
  tides: (w, h) => box('Artwork / Tides', { w, h, bg: '#0b3d3a' }, ell('Moon', { x: w * 0.62, y: h * 0.12, w: h * 0.32, h: h * 0.32, bg: '#ffe9c7' }), ...[0, 1, 2, 3, 4].map((i) => { const a = 34 + i * 4; const n = Math.ceil(w / 160) + 2; return path(`Wave ${i + 1}`, `M0 ${a}` + Array.from({ length: n }, (_, j) => `Q${j * 160 + 40} ${j % 2 ? a * 2 : 0} ${j * 160 + 80} ${a}T${j * 160 + 160} ${a}`).join('') + `V${h}H0Z`, { x: -i * 46, y: h * (0.4 + i * 0.12), bg: ['#0f5a54', '#15796f', '#22a193', '#6fd0bd', '#d3f3e6'][i] }); })),
  bakery: (w, h) => { const n = Math.max(3, Math.round(w / 170)); const s = w / n; const m = Math.ceil(h / s); return box('Artwork / Bakery', { w, h, bg: '#ffb9a3' }, ...Array.from({ length: n * m }, (_, i) => { const [x, y] = [(i % n) * s, Math.floor(i / n) * s]; const kind = (i * 5 + Math.floor(i / n) * 3) % 5; const c = ['#7a2e12', '#ff5a36', '#fff1df', '#c8551f', '#ffd27a'];
    return kind === 0 ? ell(`Loaf ${i}`, { x: x + s * 0.08, y: y + s * 0.08, w: s * 0.84, h: s * 0.84, bg: c[0] }) : kind === 1 ? ell(`Ring ${i}`, { x: x + s * 0.08, y: y + s * 0.08, w: s * 0.84, h: s * 0.84, bg: c[2], arc: [0, 360, 0.42] }) : kind === 2 ? path(`Quarter ${i}`, 'M0 0H100A100 100 0 0 1 0 100Z', { x, y, scale: s / 100, bg: c[1] }) : kind === 3 ? path(`Half ${i}`, 'M0 50A50 50 0 0 1 100 50Z', { x, y: y + s * 0.25, scale: s / 100, bg: c[3] }) : rect(`Slice ${i}`, { x: x + s * 0.14, y: y + s * 0.14, w: s * 0.72, h: s * 0.72, r: [s * 0.36, s * 0.36, 0, 0], bg: c[4] }); })); },
  nights: (w, h) => box('Artwork / Night school', { w, h, bg: '#14121f' }, ...Array.from({ length: 7 }, (_, i) => rect(`Stair ${i + 1}`, { x: (w / 7) * i, y: h * (0.86 - i * 0.105), w: w / 7 + 1, h: h, bg: ['#2b2545', '#40356b', '#584894', '#755fc0', '#9a83e3', '#c0aef5', '#e5dcff'][i] })), ell('Lamp', { x: w * 0.14, y: h * 0.16, w: h * 0.24, h: h * 0.24, bg: '#ffe45c' }), rect('Door', { x: (w / 7) * 6 + w * 0.028, y: h * 0.06, w: w / 7 - w * 0.056, h: h * 0.17, r: [99, 99, 0, 0], bg: '#ff4a1c' })),
};
const work = [['High Wind', 'Posters for a kite weekend', 'kites'], ['Moonline', 'Signs for a tidal pool', 'tides'], ['Crumb & Sons', 'Name and bags for a bakery', 'bakery'], ['Night School', 'Course book, evening classes', 'nights']];
const header = () => row('Header', { w: 'fill', p: [32, 48], gap: 'auto', align: 'center' }, row('Name', { gap: 12, align: 'center' }, rect('Mark', { w: 44, h: 22, r: 11, bg: RED }), text('Studio Oblong', '@Text/Strong', INK)), row('Links', { gap: 40 }, text('Work', '@Text/Strong', INK), text('Studio', '@Text/Strong', INK), text('Write to us', '@Text/Strong', INK, { deco: 'UNDERLINE' })));
const footer = () => col('Footer', { w: 'fill', bg: RED, p: [72, 48, 40, 48], gap: 120 }, text('Have a thing\nthat needs a shape?', '@Display/Large', INK), row('Details', { w: 'fill', gap: 'auto', align: 'end' }, text('hello@oblong.example', '@Heading/Medium', INK), text('Unit 4, Ropewalk Yard. Tuesday to Friday.', '@Text/Body', INK)));

export function build(k) {
  k.variables('Colour', ['Paper'], { ink: '#111111', red: '#ff4a1c', paper: '#ffffff', grey: '#5f5f5f', line: '#111111', wash: '#f1f1f1' });
  k.textStyles({ 'Display/Huge': [184, 700, 166, -11], 'Display/Large': [104, 700, 104, -5], 'Heading/Large': [56, 600, 62, -2], 'Heading/Medium': [32, 600, 40, -0.9], 'Text/Lead': [24, 400, 36, -0.3], 'Text/Body': [18, 400, 28, -0.1], 'Text/Strong': [18, 600, 26, -0.2], 'Text/Label': [14, 500, 20] });
  const tile = ([name, note, a], w, h) => col(`Project / ${name}`, { w, gap: 18 }, art[a](w, h), use('Caption', { w: 'fill', set: { Name: name, Note: note } }));
  const grid = { pattern: 'COLUMNS', size: 10, count: 12, gutter: 24, offset: 48, alignment: 'STRETCH', sectionSize: 100, color: { r: 1, g: 0.29, b: 0.11 }, opacity: 0.08, visible: false };
  const home = col('Home', { w: 1440, bg: '$paper', clip: true, grid }, header(),
    col('Opening', { w: 'fill', p: [88, 48, 72, 48], gap: 72 }, text('Plain ideas,\nodd shapes.', '@Display/Huge', INK),
      row('Introduction', { w: 'fill', gap: 24 }, row('Shapes', { w: 'fill', gap: 12, align: 'center' }, rect('Oblong', { w: 168, h: 72, r: 36, bg: RED }), ell('Round', { w: 72, h: 72, bg: INK }), rect('Square', { w: 72, h: 72, bg: '$wash' }), path('Quarter', 'M0 0H72A72 72 0 0 1 0 72Z', { bg: INK })), text('We are four people who make names, signs, books and websites for places you can walk into. We start with the plainest version and stop when it feels like yours.', '@Text/Lead', INK, { w: 660 }))),
    col('Work', { w: 'fill', p: [0, 48, 120, 48], gap: 64 }, row('Row 1', { w: 'fill', gap: 24 }, tile(work[0], 892, 620), tile(work[1], 428, 620)), row('Row 2', { w: 'fill', gap: 24 }, tile(work[2], 428, 520), tile(work[3], 892, 520))),
    col('Services', { w: 'fill', p: [0, 48, 128, 48] }, [['Names and marks', 'A name that can be shouted across a street, and a mark that survives a rubber stamp.'], ['Signs and spaces', 'Way-finding, shop fronts and the small notice by the till.'], ['Books and print', 'Course books, menus, tickets. We like staples.'], ['Websites', 'Fast, legible, and easy for you to change on a Sunday.']].map(([a, b], i) => row(a, { w: 'fill', p: [28, 0], gap: 24, stroke: '$line', sides: [2, 0, i === 3 ? 2 : 0, 0], align: 'center' }, text(a, '@Heading/Medium', INK, { w: 660 }), text(b, '@Text/Body', INK, { w: 'fill' }), icon('arrowUpRight', 28, INK)))),
    footer());
  const project = col('Project', { w: 1440, bg: '$paper', clip: true, grid }, header(),
    col('Opening', { w: 'fill', p: [88, 48, 56, 48], gap: 40 }, row('Title', { w: 'fill', gap: 'auto', align: 'end' }, text('Night School', '@Display/Large', INK), text('Course book, 2026', '@Text/Strong', INK)), art.nights(1344, 720)),
    row('Story', { w: 'fill', p: [56, 48, 96, 48], gap: 24 }, col('Facts', { w: 428, gap: 20 }, [['For', 'An evening class programme'], ['We made', 'A 96-page book, 12 posters'], ['Took', 'Seven weeks']].map(([a, b]) => col(a, { gap: 4 }, text(a, '@Text/Label', '$grey'), text(b, '@Text/Strong', INK)))),
      col('Words', { w: 'fill', gap: 28 }, text('Every class is a stair. You can start on any of them.', '@Heading/Large', INK, { w: 'fill' }), text('The old course list ran in order of department, which only helps if you work there. We sorted it by how much time you have on a weekday evening, gave each step a colour, and let the colour run off the edge of the page so that you can find your place with a thumb.', '@Text/Lead', INK, { w: 760 }))),
    row('Pictures', { w: 'fill', p: [0, 48, 128, 48], gap: 24 }, [['#ffe45c', '1', 'One evening'], ['#c0aef5', '3', 'Three evenings'], ['#ff4a1c', '6', 'Six evenings']].map(([c, n, s]) => box(`Poster / ${s}`, { w: 432, h: 580, bg: c }, text(n, [420, 800, 420, -20], INK, { x: 28, y: 76 }), text(s, '@Heading/Medium', INK, { x: 32, y: 32 }), rect('Mark', { x: 32, y: 520, w: 56, h: 28, r: 14, bg: INK }))),),
    row('Next', { w: 'fill', p: [40, 48], gap: 'auto', align: 'center', stroke: '$line', sides: [2, 0, 0, 0] }, text('Next project', '@Text/Strong', '$grey'), row('Link', { gap: 20, align: 'center' }, text('High Wind', '@Heading/Large', INK), icon('arrowRight', 44, INK))), footer());
  k.page('Site', [[home, project]], { bg: '#dcdcdc', gap: 160, device: 'DESKTOP' });
  k.page('Components', [[comp('Caption', row('Caption', { w: 428, gap: 16 }, text('Project name', '@Text/Strong', INK, { name: 'Name', prop: 'Name' }), text('What we made', '@Text/Body', '$grey', { name: 'Note', prop: 'Note' })), { Name: 'Project name', Note: 'What we made' }, 'Goes under every picture of a project.')]], { bg: '#dcdcdc' });
}

export const cover = { bg: '#ff4a1c', items: [
  { frame: 'Home', x: 470, y: 70, w: 700, h: 900, r: 0 },
  { rect: [70, 90, 190, 84], r: 42, color: '#111111' }, { rect: [272, 90, 84, 84], r: 42, color: '#ffffff' },
  { text: 'Portfolio', x: 62, y: 640, size: 84, weight: 700, spacing: -5, color: '#111111' }, { text: 'Home and project page', x: 70, y: 694, size: 26, weight: 500, color: '#111111' },
] };
