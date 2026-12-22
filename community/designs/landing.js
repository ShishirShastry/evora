import { box, col, comp, ell, icon, lin, path, poly, rect, row, set, shadow, text, use } from '../lib/kit.js';

export const meta = {
  slug: 'evora-landing-page', kind: 'template', title: 'Landing page: Solbruk',
  description: 'A landing page for a made-up home solar monitor, at desktop and phone width. Every section is in auto layout; colours are variables, type is in text styles, and buttons and cards are components on their own page.',
  tags: ['landing page', 'website', 'marketing', 'responsive', 'template'],
};

/** A hillside with a house under the morning sun. */
export const hillside = (w, h) => {
  const s = h / 560;
  const house = box('House', { x: w * 0.5 - (w > 800 ? 330 : 270) * s, y: h - 368 * s, w: 520 * s, h: 330 * s, clip: false },
    path('Side wall', 'M300 120L460 120V300H300Z', { scale: s, bg: '#e7efe2' }),
    path('Front wall', 'M20 120L160 10L300 120V300H20Z', { scale: s, bg: '#fbfdf6' }),
    path('Roof', 'M160 0L380 0L500 122H312Z', { scale: s, bg: '#1b4d3e' }),
    path('Gable', 'M160 -4L-6 126L6 142L160 20L314 142L326 126Z', { scale: s, bg: '#12382d' }),
    ...[0, 1, 2].flatMap((i) => [0, 1].map((j) => {
      const at = (u, v) => { const x0 = 196 + v * 128 + u * 55; return `${x0} ${14 + v * 98}`; };
      const [v1, v2] = [j * 0.5 + 0.03, j * 0.5 + 0.46];
      return path(`Panel ${j * 3 + i + 1}`, `M${at(i + 0.05, v1)}L${at(i + 0.95, v1)}L${at(i + 0.95, v2)}L${at(i + 0.05, v2)}Z`, { scale: s, bg: lin(['#3f7fd0', '#1d3f86'], [0, 0], [1, 1]), stroke: '#a9d0ff', sw: 1.5 * s });
    })),
    rect('Door', { x: 134 * s, y: 196 * s, w: 56 * s, h: 104 * s, bg: '#e2725b', r: [28 * s, 28 * s, 0, 0] }),
    ell('Door handle', { x: 176 * s, y: 250 * s, w: 6 * s, h: 6 * s, bg: '#fff3d1' }),
    rect('Window left', { x: 56 * s, y: 176 * s, w: 50 * s, h: 58 * s, bg: '#ffd76a', r: 4 * s }),
    rect('Window right', { x: 218 * s, y: 176 * s, w: 50 * s, h: 58 * s, bg: '#ffd76a', r: 4 * s }),
    ell('Attic window', { x: 141 * s, y: 84 * s, w: 38 * s, h: 38 * s, bg: '#ffd76a' }),
    rect('Side window', { x: 344 * s, y: 172 * s, w: 74 * s, h: 58 * s, bg: '#ffd76a', r: 4 * s }));
  const tree = (name, x, y, k, a, b) => box(name, { x, y, w: 90 * k, h: 170 * k, clip: false },
    rect('Trunk', { x: 41 * k, y: 90 * k, w: 8 * k, h: 80 * k, bg: '#5c4632' }), ell('Leaves', { x: 0, y: 0, w: 90 * k, h: 122 * k, bg: a }), path('Shade', 'M45 0C70 0 90 27 90 61C90 95 70 122 45 122C58 100 62 30 45 0Z', { scale: k, bg: b }));
  return box('Hillside', { w, h, bg: lin([[0, '#cdeedd'], [0.55, '#eaf7dc'], [1, '#fff0b8']]) },
    ell('Glow', { x: w * 0.73 - 170 * s, y: 40 * s, w: 340 * s, h: 340 * s, bg: '#fff3c4', opacity: 0.7 }),
    ell('Sun', { x: w * 0.73 - 95 * s, y: 115 * s, w: 190 * s, h: 190 * s, bg: '#ffc93c' }),
    ...[[0.1, 70, 1], [0.42, 46, 0.7], [0.88, 60, 0.8]].map(([x, y, k], i) => path(`Cloud ${i + 1}`, 'M20 50C-6 50 -4 18 22 22C26 -4 66 -8 76 16C98 6 118 22 110 40C108 48 102 50 96 50Z', { x: w * x - 60, y: y * s, scale: 1.3 * k * s, bg: '#ffffff', opacity: 0.85 })),
    path('Far hills', `M0 120C${w * 0.2} 10 ${w * 0.34} 20 ${w * 0.5} 80C${w * 0.68} 140 ${w * 0.82} 20 ${w} 60V400H0Z`, { x: 0, y: h - 330 * s, scale: [1, s], bg: '#a6dcb4' }),
    path('Middle hills', `M0 40C${w * 0.18} 120 ${w * 0.3} 150 ${w * 0.55} 90C${w * 0.75} 40 ${w * 0.9} 60 ${w} 110V400H0Z`, { x: 0, y: h - 240 * s, scale: [1, s], bg: '#63b98a' }),
    tree('Tree 1', w * 0.5 - 430 * s, h - 250 * s, 1.05 * s, '#2f8a63', '#247353'), tree('Tree 2', w * 0.5 - 510 * s, h - 200 * s, 0.8 * s, '#3b9a70', '#2f8a63'), tree('Tree 3', w * 0.5 + 200 * s, h - 235 * s, 0.95 * s, '#2f8a63', '#247353'),
    house,
    path('Near hill', `M0 60C${w * 0.25} 0 ${w * 0.6} 0 ${w} 50V260H0Z`, { x: 0, y: h - 72 * s, scale: [1, s], bg: '#1f6b4d' }));
};

/** What the panels made in a day, hour by hour. */
const bars = (w, h, hot = 9) => row('Hours of the day', { w, h, align: 'end', gap: 'auto' }, [6, 12, 22, 38, 52, 68, 82, 94, 100, 96, 84, 70, 50, 32, 16, 7].map((v, i) => rect(`Hour ${i + 5}`, { w: Math.floor(w / 16) - 4, h: Math.round((h * v) / 100), r: 4, bg: i === hot ? '$sun' : '$leaf' })));

const readout = (o = {}) => col('Today card', { w: 340, p: 24, gap: 20, r: 24, bg: '$paper', shadow: 'Shadow/Float', ...o },
  row('Heading', { w: 'fill', gap: 'auto', align: 'center' }, text('Today', '@Text/Label', '$ink'), row('Live', { gap: 6, align: 'center', p: [4, 10], r: 99, bg: '$mint' }, ell('Dot', { w: 7, h: 7, bg: '$leaf' }), text('Live', [13, 600, 18], '$forest'))),
  row('Reading', { gap: 8, align: 'baseline' }, text('18.4', [56, 700, 60, -2.5], '$ink'), text('kWh made', '@Text/Body', '$muted')),
  bars(292, 96),
  row('Split', { w: 'fill', gap: 'auto' }, ...[['Used at home', '11.2 kWh'], ['Sent to the grid', '7.2 kWh']].map(([a, b]) => col(a, { gap: 2 }, text(a, [13, 500, 18], '$muted'), text(b, '@Text/Label', '$ink')))));

const nav = (phone) => row('Navigation', { w: 'fill', p: phone ? [20, 24] : [28, 80], gap: 'auto', align: 'center' },
  row('Logo', { gap: 10, align: 'center' }, box('Mark', { w: 32, h: 32, r: 16, bg: '$sun' }, path('Horizon', 'M0 14C10 8 22 8 32 14V32H0Z', { x: 0, y: 12, bg: '$forest' })), text('Solbruk', [22, 700, 28, -0.6], '$ink')),
  phone ? icon('menu', 26, '$ink') : row('Links', { gap: 36, align: 'center' }, ['How it works', 'Pricing', 'Questions'].map((l) => text(l, [16, 500, 24], '$ink')), use('Button', { is: { Type: 'Dark', Size: 'Small' }, set: { Label: 'Get started' } })));

const features = [['Know your best hours', 'Solbruk learns when your roof makes the most, and tells you when to run the washing machine.', 'sun', '$sunSoft'], ['Spot a tired panel', 'If one panel falls behind the others, you hear about it that evening, not at the next yearly check.', 'bolt', '$mint'], ['See where it goes', 'Fridge, car, heat pump: a plain list of what used your power today, in order.', 'home', '$sky']];
const questions = ['Does it work with the panels I have?', 'Do I need an electrician?', 'What happens when the internet is down?', 'Can my neighbours see my numbers?'];

const page = (phone) => {
  const W = phone ? 390 : 1440;
  const side = phone ? 24 : 80;
  const inner = W - side * 2;
  const stack = phone ? col : row;
  return col(phone ? 'Landing page / Phone' : 'Landing page / Desktop', { w: W, bg: '$paper', clip: true },
    col('Hero', { w: 'fill', bg: '$paper' }, nav(phone),
      col('Hero text', { w: 'fill', p: phone ? [32, 24, 36, 24] : [48, 80, 56, 80], gap: phone ? 24 : 32, align: phone ? 'start' : 'center' },
        text('Your roof is working.\nSee what it makes.', phone ? '@Display/Phone' : '@Display/Large', '$ink', { w: phone ? 'fill' : 1100, align: phone ? 'left' : 'center' }),
        text('Solbruk is a small box beside your meter and a clear app on your phone. It shows what your solar panels make, what your home uses, and what is left over.', phone ? '@Text/Body' : '@Text/Lead', '$muted', { w: phone ? 'fill' : 680, align: phone ? 'left' : 'center' }),
        stack('Actions', { gap: 12, ...(phone ? { w: 'fill' } : {}) }, use('Button', { is: { Type: 'Sun', Size: 'Large' }, set: { Label: 'Order the box' }, ...(phone ? { w: 'fill' } : {}) }), use('Button', { is: { Type: 'Outline', Size: 'Large' }, set: { Label: 'See a sample home' }, ...(phone ? { w: 'fill' } : {}) }))),
      box('Hero picture', { w: W, h: phone ? 632 : 640 }, box('Frame', { x: phone ? 0 : 40, y: 0, w: phone ? W : W - 80, h: phone ? 420 : 640, r: phone ? 0 : 40 }, { ...hillside(phone ? W : W - 80, phone ? 420 : 640), o: { ...hillside(phone ? W : W - 80, phone ? 420 : 640).o, x: 0, y: 0 } }), readout({ x: phone ? 25 : 960, y: phone ? 270 : 252 }))),
    col('Features', { w: 'fill', p: phone ? [72, 24] : [128, 80], gap: phone ? 32 : 64 },
      text('Three things you will use every week', phone ? '@Heading/Phone' : '@Heading/Large', '$ink', { w: phone ? 'fill' : 640 }),
      stack('Cards', { w: 'fill', gap: 24, ...(phone ? {} : { h: 282 }) }, features.map(([title, body, glyph, tint]) => use('Feature card', { w: 'fill', ...(phone ? {} : { h: 'fill' }), set: { Title: title, Body: body, Icon: { use: `Icon ${glyph}` } }, over: { Badge: { bg: tint } } })))),
    stack('How it works', { w: 'fill', bg: '$forest', p: phone ? [72, 24] : [112, 80], gap: phone ? 48 : 96, align: phone ? 'start' : 'center' },
      col('Steps', { w: phone ? 'fill' : 560, gap: 36 }, text('Set up before\nthe kettle boils', phone ? '@Heading/Phone' : '@Heading/Large', '$paper', phone ? { w: 'fill' } : {}),
        ...[['Clip', 'The box clips round the cable at your meter. Nothing is cut and nothing is rewired.'], ['Join', 'Open the app, choose your wifi, and the box finds your panels by itself.'], ['Watch', 'Your first reading arrives in about a minute. After a week it knows your best hours.']].map(([a, b], i) => row(`Step ${i + 1}`, { w: 'fill', gap: 20 }, col('Number', { w: 40, h: 40, r: 20, bg: '$sun', align: 'center', justify: 'center' }, text(String(i + 1), [17, 700, 24], '$ink')), col('Words', { w: 'fill', gap: 6 }, text(a, '@Heading/Small', '$paper', { w: 'fill' }), text(b, '@Text/Body', '$mist', { w: 'fill' }))))),
      box('Box on the wall', { w: phone ? 342 : 624, h: phone ? 320 : 520, r: 32, bg: '#17513f' },
        ...(() => { const k = phone ? 0.58 : 1; const cx = phone ? 171 : 312; return [
          ell('Halo', { x: cx - 220 * k, y: 40 * k, w: 440 * k, h: 440 * k, bg: '#1f6b4d' }),
          path('Cable', 'M0 0C0 120 30 150 30 260', { x: cx - 15 * k, y: 330 * k, scale: [k, k], stroke: '#0a2a20', sw: 12 * k, cap: 'ROUND' }),
          box('Solbruk box', { x: cx - 110 * k, y: 100 * k, w: 220 * k, h: 270 * k, r: 44 * k, bg: lin(['#ffffff', '#dfe9e2']), shadow: shadow(24 * k, 48 * k, 0.35, '#04140f') },
            ell('Ring', { x: 46 * k, y: 50 * k, w: 128 * k, h: 128 * k, bg: '#ffc93c', arc: [-90, 250, 0.8] }),
            ell('Ring rest', { x: 46 * k, y: 50 * k, w: 128 * k, h: 128 * k, bg: '#d3ddd6', arc: [166, 98, 0.8] }),
            text('2.8', [38 * k, 700, 44 * k, -1.2 * k], '#10231c', { x: 81 * k, y: 92 * k }),
            text('kW', [15 * k, 600, 20 * k], '#5a7368', { x: 99 * k, y: 204 * k })),
          ...[0, 1, 2].map((i) => ell(`Wave ${i + 1}`, { x: cx + (120 - 30 * i) * k - 60 * k, y: (60 - 30 * i + 40) * k, w: (120 + 60 * i) * k, h: (120 + 60 * i) * k, bg: '#ffc93c', arc: [-75, 60, 0.93 + i * 0.02], opacity: 1 - i * 0.28 })),
        ]; })())),
    stack('Questions', { w: 'fill', p: phone ? [72, 24] : [128, 80], gap: phone ? 32 : 96 }, text('Good questions', phone ? '@Heading/Phone' : '@Heading/Large', '$ink', { w: phone ? 'fill' : 420 }),
      col('List', { w: 'fill' }, questions.map((q, i) => col(`Question ${i + 1}`, { w: 'fill', p: [24, 0], gap: 12, stroke: '$line', sides: [i ? 0 : 1, 0, 1, 0] }, row('Row', { w: 'fill', gap: 16, align: 'center' }, text(q, phone ? '@Text/Label' : '@Heading/Small', '$ink', { w: 'fill' }), icon(i ? 'plus' : 'minus', 22, '$ink')), i ? null : text('Yes, if your home has a meter with a cable you can reach. The box measures the cable, so the make of the panels and the inverter does not matter.', '@Text/Body', '$muted', { w: 'fill' }))))),
    col('Closing', { w: 'fill', p: phone ? [0, 16, 16, 16] : [0, 40, 40, 40] }, col('Panel', { w: 'fill', r: phone ? 28 : 40, bg: '$sun', p: phone ? [56, 24] : [96, 40], gap: 28, align: 'center' },
      text(phone ? 'The sun is up.\nTake a look.' : 'The sun is up. Take a look.', phone ? '@Heading/Phone' : '@Display/Medium', '$ink', { align: 'center' }), text('One box, no monthly fee. Send it back within 60 days if it is not for you.', '@Text/Body', '$ink', { align: 'center', w: phone ? 'fill' : 600 }), use('Button', { is: { Type: 'Dark', Size: 'Large' }, set: { Label: 'Order the box' } }))),
    stack('Footer', { w: 'fill', p: phone ? [32, 24, 48, 24] : [40, 80, 56, 80], gap: phone ? 20 : 'auto' }, text('Solbruk, a made-up company for this template', '@Text/Small', '$muted', phone ? { w: 'fill' } : {}), row('Footer links', { gap: 28 }, ['Privacy', 'Terms', 'Contact'].map((l) => text(l, '@Text/Small', '$ink')))));
};

export function build(k) {
  k.variables('Colour', ['Day'], { ink: '#10231c', muted: '#4d6359', forest: '#0e3b2e', leaf: '#2f8a63', mint: '#dcf3e5', mist: '#bcd8cb', sun: '#ffc93c', sunSoft: '#fff0c2', sky: '#dcebfb', line: '#d5dfd8', paper: '#fcfefa', white: '#ffffff' });
  k.textStyles({ 'Display/Large': [88, 700, 92, -4], 'Display/Medium': [64, 700, 70, -2.6], 'Display/Phone': [46, 700, 50, -2], 'Heading/Large': [48, 700, 54, -1.8], 'Heading/Phone': [34, 700, 40, -1.1], 'Heading/Small': [22, 600, 30, -0.4], 'Text/Lead': [21, 400, 32, -0.2], 'Text/Body': [17, 400, 27, -0.1], 'Text/Label': [17, 600, 24, -0.1], 'Text/Small': [15, 400, 22] });
  k.effectStyles({ 'Shadow/Float': [shadow(20, 48, 0.18, '#0e3b2e')] });
  k.page('Landing page', [[page(false), page(true)]], { bg: '#e4ebe5', gap: 120 });
  const button = (bg, ink, small, stroke) => row('Button', { p: small ? [10, 20] : [17, 30], r: 99, bg, align: 'center', justify: 'center', ...(stroke ? { stroke, sw: 1.5 } : {}) }, text('Button', [small ? 15 : 17, 600, small ? 22 : 26], ink, { name: 'Label', prop: 'Label' }));
  k.page('Components', [[set('Button', [['Sun', '$sun', '$ink'], ['Dark', '$ink', '$paper'], ['Outline', '$paper', '$ink', '$ink']].flatMap(([Type, ...a]) => ['Large', 'Small'].map((Size) => [{ Type, Size }, button(a[0], a[1], Size === 'Small', a[2])])), { Label: 'Button' }, { w: 560 }, 'Sun for the one thing to do, Dark on yellow, Outline beside another button.')],
    [comp('Feature card', col('Feature card', { w: 400, p: 32, gap: 40, r: 28, bg: '$white', stroke: '$line' }, col('Badge', { w: 56, h: 56, r: 18, bg: '$sunSoft', align: 'center', justify: 'center' }, use('Icon sun', { name: 'Icon', prop: { componentId: 'Icon' } })), col('Words', { w: 'fill', gap: 10 }, text('Title', '@Heading/Small', '$ink', { name: 'Title', w: 'fill', prop: 'Title' }), text('Body', '@Text/Body', '$muted', { name: 'Body', w: 'fill', prop: 'Body' }))), { Title: 'Know your best hours', Body: 'What this does for the person reading, in two short lines.', Icon: { use: 'Icon sun' } }),
      ...['sun', 'bolt', 'home'].map((n) => comp(`Icon ${n}`, icon(n, 26, '$ink'))) ]], { bg: '#e4ebe5', gap: 60 });
}

export const cover = { bg: { stops: [[0, '#ffc93c'], [1, '#ffe08a']] }, items: [
  { text: 'Landing\npage', x: 72, y: 180, size: 104, weight: 700, spacing: -5, line: 100, color: '#10231c' },
  { text: 'Desktop and phone', x: 78, y: 352, size: 28, weight: 500, color: '#10231c' },
  { frame: 'Landing page / Desktop', x: 500, y: 90, w: 860, h: 900, r: 20 },
  { frame: 'Landing page / Phone', x: 300, y: 430, w: 250, h: 520, r: 30 },
] };
