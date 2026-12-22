import { alpha, box, col, comp, ell, icon, lin, path, rect, row, set, text, use } from '../lib/kit.js';

export const meta = {
  slug: 'evora-dashboard', kind: 'template', title: 'Dashboard: Northline freight',
  description: 'An operations dashboard for a made-up freight company, in light and dark. The dark screen is the same design with its variables switched to Dark. Sidebar items, tiles, badges and table rows are components.',
  tags: ['dashboard', 'data', 'dark mode', 'web app', 'template'],
};

/** A smooth line through values, in a box of w x h. */
const curve = (values, w, h, max, min = 0) => {
  const p = values.map((v, i) => [(w / (values.length - 1)) * i, h - ((v - min) / (max - min)) * h]);
  return p.reduce((d, [x, y], i) => { if (!i) return `M${x} ${y}`; const [a, b] = p[i - 1]; const m = (x - a) / 2.4; const before = p[i - 2] ?? p[i - 1]; const after = p[i + 1] ?? p[i]; const s1 = (y - before[1]) / (x - before[0] || 1); const s2 = (after[1] - b) / (after[0] - a || 1); return `${d}C${a + m} ${b + s1 * m} ${x - m} ${y - s2 * m} ${x} ${y}`; }, '');
};
const yOf = (v, h, max, min) => h - ((v - min) / (max - min)) * h;
const NOW = [212, 238, 226, 260, 284, 246, 232, 268, 301, 322, 309, 348], THEN = [178, 190, 204, 210, 222, 236, 228, 214, 231, 252, 262, 270];
const DAYS = ['1', '4', '7', '10', '13', '16', '19', '22', '25', '28'];

const nav = [['grid', 'Overview', true], ['truck', 'Shipments', false, '38'], ['map', 'Routes'], ['box', 'Warehouses'], ['users', 'Drivers'], ['chart', 'Reports']];
const tiles = [['Shipments moved', '8,142', '8.1%', 'Up', 'truck'], ['On time', '94.6%', '1.2 pts', 'Up', 'clock'], ['Empty kilometres', '11.8%', '0.9 pts', 'Down', 'map'], ['Cost per kilometre', '€1.34', '2.4%', 'Worse', 'card']];
const lanes = [['Rotterdam to Lyon', 428, '$blue'], ['Hamburg to Gdańsk', 371, '$blue'], ['Porto to Bilbao', 296, '$blue'], ['Turin to Vienna', 214, '$blue'], ['Malmö to Oslo', 163, '$blue']];
const rows = [['NL-20418', 'Rotterdam', 'Lyon', 'Truck 14', 'Today, 16:20', 'On time'], ['NL-20415', 'Hamburg', 'Gdańsk', 'Truck 07', 'Today, 18:05', 'Late'], ['NL-20409', 'Porto', 'Bilbao', 'Truck 31', 'Today, 21:40', 'On time'], ['NL-20402', 'Turin', 'Vienna', 'Truck 22', 'Tomorrow, 07:15', 'Loading'], ['NL-20397', 'Malmö', 'Oslo', 'Truck 03', 'Tomorrow, 09:30', 'On time'], ['NL-20391', 'Antwerp', 'Dijon', 'Truck 18', 'Tomorrow, 11:45', 'Loading']];

const screen = (name, mode) => {
  const card = (title, o, action, ...kids) => col(title, { bg: '$surface', stroke: '$border', r: 14, p: 24, gap: 20, ...o }, row('Heading', { w: 'fill', gap: 'auto', align: 'center' }, text(title, '@Heading/Card', '$text'), action), kids);
  const CW = 720, CH = 232;
  return row(name, { w: 1440, h: 1024, bg: '$canvas', mode, clip: true },
    col('Sidebar', { w: 232, h: 'fill', p: [24, 16], gap: 28, bg: '$surface', stroke: '$border', sides: [0, 1, 0, 0] },
      row('Logo', { p: [0, 8], gap: 10, align: 'center' }, box('Mark', { w: 30, h: 30, r: 8, bg: '$blue' }, path('Arrow', 'M0 14L7 0L14 14L7 10Z', { x: 8, y: 7, bg: '#ffffff' })), text('Northline', [18, 700, 24, -0.4], '$text')),
      col('Items', { w: 'fill', h: 'fill', gap: 4 }, nav.map(([g, l, on, n]) => use('Nav item', { name: l, w: 'fill', is: { State: on ? 'Current' : 'Default' }, set: { Label: l, Icon: { use: `Icon / ${g}` }, 'Show count': !!n, ...(n ? { Count: n } : {}) } }))),
      row('Account', { w: 'fill', p: 8, gap: 10, align: 'center' }, col('Avatar', { w: 36, h: 36, r: 18, bg: '$blueSoft', align: 'center', justify: 'center' }, text('IK', [13, 700, 18], '$blueText')), col('Words', { gap: 0 }, text('Ines K.', '@Text/Strong', '$text'), text('Dispatch', '@Text/Small', '$muted')))),
    col('Main', { w: 'fill', h: 'fill', p: [24, 32], gap: 20 },
      row('Top', { w: 'fill', gap: 'auto', align: 'center' }, col('Title', { gap: 2 }, text('Overview', '@Heading/Page', '$text'), text('1 to 30 November, all depots', '@Text/Body', '$muted')),
        row('Tools', { gap: 10, align: 'center' }, row('Search', { w: 240, h: 40, p: [0, 12], gap: 8, r: 10, bg: '$surface', stroke: '$border', align: 'center' }, icon('search', 18, '$muted'), text('Find a shipment', '@Text/Body', '$muted')), row('Period', { h: 40, p: [0, 14], gap: 8, r: 10, bg: '$surface', stroke: '$border', align: 'center' }, icon('calendar', 18, '$text'), text('Last 30 days', '@Text/Strong', '$text'), icon('chevronDown', 16, '$muted')), row('Export', { h: 40, p: [0, 16], r: 10, bg: '$blue', align: 'center' }, text('Export', '@Text/Strong', '#ffffff')))),
      row('Tiles', { w: 'fill', gap: 16 }, tiles.map(([l, v, c, t, g]) => use('Tile', { name: l, w: 'fill', is: { Trend: t }, set: { Label: l, Value: v, Change: c, Icon: { use: `Icon / ${g}` } } }))),
      row('Charts', { w: 'fill', h: 368, gap: 16 },
        card('Shipments each day', { w: 'fill', h: 'fill' }, row('Legend', { gap: 16, align: 'center' }, ...[['November', '$blue'], ['October', '$faint']].map(([l, c]) => row(l, { gap: 6, align: 'center' }, rect('Key', { w: 14, h: 3, r: 2, bg: c }), text(l, '@Text/Small', '$muted')))),
          box('Chart', { w: CW, h: 276, clip: false }, ...[400, 300, 200, 100].flatMap((v) => [rect(`Line ${v}`, { x: 40, y: yOf(v, CH, 400, 100) + 8, w: CW - 40, h: 1, bg: '$border' }), text(String(v), '@Text/Small', '$muted', { x: 0, y: yOf(v, CH, 400, 100) })]),
            path('November area', `${curve(NOW, CW - 56, CH, 400, 100)}V${CH}H0Z`, { x: 40, y: 8, bg: lin([[0, '#2f6bff', 0.24], [1, '#2f6bff', 0]]) }),
            path('October', curve(THEN, CW - 56, CH, 400, 100), { x: 40, y: 8, stroke: '$faint', sw: 2, cap: 'ROUND', join: 'ROUND', dash: [2, 6] }),
            path('November', curve(NOW, CW - 56, CH, 400, 100), { x: 40, y: 8, stroke: '$blue', sw: 2.5, cap: 'ROUND', join: 'ROUND' }),
            ell('Latest', { x: CW - 22, y: 2 + yOf(348, CH, 400, 100), w: 12, h: 12, bg: '$blue', stroke: '$surface', sw: 2, strokeAlign: 'OUTSIDE' }),
            row('Latest value', { x: CW - 90, y: yOf(348, CH, 400, 100) - 34, p: [4, 8], r: 6, bg: '$text' }, text('348 today', [12, 600, 16], '$surface')),
            ...DAYS.map((d, i) => text(`${d}`, '@Text/Small', '$muted', { x: 40 + ((CW - 56) / 9.6) * i, y: CH + 22, name: `Day ${d}` })))),
        card('Busiest routes', { w: 344, h: 'fill' }, text('Shipments', '@Text/Small', '$muted'), col('Bars', { w: 'fill', gap: 18 }, lanes.map(([l, v, c]) => col(l, { w: 'fill', gap: 7 }, row('Words', { w: 'fill', gap: 'auto' }, text(l, '@Text/Body', '$text'), text(String(v), '@Text/Strong', '$text')), box('Track', { w: 296, h: 8, r: 4, bg: '$track' }, rect('Bar', { w: Math.round((296 * v) / 450), h: 8, r: 4, bg: c }))))))),
      col('On the road', { w: 'fill', h: 'fill', bg: '$surface', stroke: '$border', r: 14, clip: true }, row('Heading', { w: 'fill', p: [18, 24], gap: 'auto', align: 'center' }, text('On the road', '@Heading/Card', '$text'), row('Link', { gap: 4, align: 'center' }, text('All 38', '@Text/Strong', '$blueText'), icon('chevronRight', 14, '$blueText'))),
        row('Table head', { w: 'fill', p: [8, 24], gap: 16, bg: '$canvas' }, [['Shipment', 120], ['From', 'fill'], ['To', 'fill'], ['Vehicle', 130], ['Arrives', 170], ['Status', 110]].map(([l, w]) => text(l, '@Text/Small', '$muted', { w }))),
        rows.map((r) => use('Table row', { name: r[0], w: 'fill', set: { Shipment: r[0], From: r[1], To: r[2], Vehicle: r[3], Arrives: r[4] }, over: { Status: { is: { Status: r[5] } } } })))));
};

export function build(k) {
  k.variables('Theme', ['Light', 'Dark'], { canvas: ['#f5f6f9', '#0d1017'], surface: ['#ffffff', '#161b26'], border: ['#e3e6ee', '#262d3c'], track: ['#edf0f6', '#262d3c'], text: ['#131722', '#f1f4fa'], muted: ['#5b6478', '#98a3ba'], faint: ['#98a2b8', '#6a758d'], blue: ['#2f6bff', '#2f6bff'], blueSoft: ['#e6edff', '#1c2b52'], blueText: ['#1f55dd', '#8fb0ff'], greenSoft: ['#ddf5e8', '#113527'], greenText: ['#11663f', '#6fdba6'], amberSoft: ['#fdeecb', '#3b2c0e'], amberText: ['#7e5200', '#f5c566'], redSoft: ['#fde4e1', '#421c1b'], redText: ['#a32a22', '#ff9d95'] });
  k.textStyles({ 'Heading/Page': [26, 700, 32, -0.6], 'Heading/Card': [16, 600, 24, -0.2], 'Number/Large': [30, 700, 36, -1], 'Text/Body': [14, 400, 20], 'Text/Strong': [14, 600, 20], 'Text/Small': [12, 500, 16] });
  k.page('Overview', [[screen('Overview / Light', 'Light'), screen('Overview / Dark', 'Dark')]], { bg: '#d9dce4', gap: 120, device: 'DESKTOP' });
  const badge = (l, a, b) => [{ Status: l }, row('Badge', { p: [4, 10], gap: 6, r: 99, bg: a, align: 'center' }, ell('Dot', { w: 6, h: 6, bg: b }), text(l, [12, 600, 16], b, { name: 'Label' }))];
  const item = (on) => row('Nav item', { w: 200, h: 40, p: [0, 12], gap: 12, r: 10, align: 'center', bg: on ? '$blueSoft' : alpha('$surface', 0) }, use('Icon / grid', { name: 'Icon', prop: { componentId: 'Icon' } }), text('Label', '@Text/Strong', on ? '$blueText' : '$text', { name: 'Label', w: 'fill', prop: 'Label' }), text('12', '@Text/Small', '$muted', { name: 'Count', prop: { characters: 'Count', visible: 'Show count' } }));
  const tile = (Trend, a, b, up) => [{ Trend }, col('Tile', { w: 276, p: 20, gap: 12, r: 14, bg: '$surface', stroke: '$border' }, row('Top', { w: 'fill', gap: 'auto', align: 'center' }, text('Label', '@Text/Body', '$muted', { name: 'Label', prop: 'Label' }), use('Icon / truck', { name: 'Icon', prop: { componentId: 'Icon' } })), row('Bottom', { w: 'fill', gap: 'auto', align: 'center' }, text('0', '@Number/Large', '$text', { name: 'Value', prop: 'Value' }), row('Change', { p: [3, 8], gap: 4, r: 99, bg: a, align: 'center' }, icon(up ? 'arrowUp' : 'arrowDown', 12, b, { weight: 2.6 }), text('0%', [12, 600, 16], b, { name: 'Change value', prop: 'Change' }))))];
  k.page('Components', [
    [set('Nav item', [[{ State: 'Default' }, item(false)], [{ State: 'Current' }, item(true)]], { Label: 'Label', Icon: { use: 'Icon / grid' }, 'Show count': true, Count: '12' }, { bg: '#ffffff' }), set('Badge', [badge('On time', '$greenSoft', '$greenText'), badge('Late', '$redSoft', '$redText'), badge('Loading', '$amberSoft', '$amberText')])],
    [set('Tile', [tile('Up', '$greenSoft', '$greenText', true), tile('Down', '$greenSoft', '$greenText', false), tile('Worse', '$redSoft', '$redText', true)], { Label: 'Label', Value: '0', Change: '0%', Icon: { use: 'Icon / truck' } }, { bg: '#f5f6f9' }, 'Down is good news in green; Worse is a rise that costs money.')],
    [comp('Table row', row('Table row', { w: 1144, h: 48, p: [0, 24], gap: 16, align: 'center', bg: '$surface', stroke: '$border', sides: [1, 0, 0, 0] }, text('NL-00000', '@Text/Strong', '$text', { name: 'Shipment', w: 120, prop: 'Shipment' }), text('From', '@Text/Body', '$text', { name: 'From', w: 'fill', prop: 'From' }), text('To', '@Text/Body', '$text', { name: 'To', w: 'fill', prop: 'To' }), text('Truck', '@Text/Body', '$muted', { name: 'Vehicle', w: 130, prop: 'Vehicle' }), text('Today', '@Text/Body', '$muted', { name: 'Arrives', w: 170, prop: 'Arrives' }), row('Status cell', { w: 110 }, use('Badge', { name: 'Status' }))), { Shipment: 'NL-00000', From: 'From', To: 'To', Vehicle: 'Truck 00', Arrives: 'Today, 12:00' })],
    [...new Set([...nav.map((n) => n[0]), 'clock', 'card'])].map((n) => comp(`Icon / ${n}`, icon(n, 20, '$muted'))),
  ], { bg: '#e9ebf0', gap: 48 });
}

export const cover = { bg: { stops: [[0, '#dfe7ff'], [1, '#b9cbff']], across: true }, items: [
  { text: 'Dashboard', x: 66, y: 128, size: 84, weight: 700, spacing: -4.5, color: '#101a3a' }, { text: 'Light and dark, from one set of variables', x: 70, y: 176, size: 27, weight: 500, color: '#26376f' },
  { frame: 'Overview / Light', x: 66, y: 236, w: 900, r: 18 }, { frame: 'Overview / Dark', x: 560, y: 380, w: 900, r: 18 },
] };
