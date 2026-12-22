import { box, col, ell, path, poly, rect, row, star, text } from '../lib/kit.js';

export const meta = {
  slug: 'evora-social-posts', kind: 'file', title: 'Social posts: Long Table food night',
  description: 'Six square posts and two stories for a made-up street food evening. Loud colours, very heavy type and simple food shapes. Change the words and the date and the set still holds together.',
  tags: ['social media', 'posts', 'stories', 'event', 'poster'],
};

const TOMATO = '$tomato', PINK = '$pink', COBALT = '$cobalt', BUTTER = '$butter', INK = '$ink', LEAF = '$leaf', WHITE = '$white';
const food = {
  lemon: (s) => box('Lemon', { w: s, h: s, clip: false }, ell('Peel', { w: s, h: s, bg: '#ffc400' }), ell('Pith', { x: s * 0.06, y: s * 0.06, w: s * 0.88, h: s * 0.88, bg: '#fff7cf' }), ...Array.from({ length: 8 }, (_, i) => ell(`Segment ${i + 1}`, { x: s * 0.11, y: s * 0.11, w: s * 0.78, h: s * 0.78, bg: '#ffd93b', arc: [i * 45 + 3, 39, 0.08] }))),
  chilli: (s) => box('Chilli', { w: s, h: s, clip: false }, path('Pod', 'M28 16C48 10 62 22 66 40C72 66 84 80 98 88C74 98 42 84 30 52C24 36 18 24 28 16Z', { scale: s / 100, bg: '#e5261a' }), path('Shine', 'M44 28C52 34 54 46 60 58', { scale: s / 100, stroke: '#ff8d7a', sw: s * 0.035, cap: 'ROUND' }), path('Cap', 'M20 26C22 14 38 8 50 16C44 24 32 30 20 26Z', { scale: s / 100, bg: '#1f7a3f' }), path('Stem', 'M30 14C28 8 24 4 18 2', { scale: s / 100, stroke: '#1f7a3f', sw: s * 0.045, cap: 'ROUND' })),
  bowl: (s) => box('Noodles', { w: s, h: s, clip: false }, ...[0, 1, 2].map((i) => path(`Steam ${i + 1}`, 'M0 26C-8 18 8 10 0 0', { x: s * (0.36 + i * 0.14), y: s * (0.02 + (i % 2) * 0.03), scale: s / 160, stroke: '#ffffff', sw: s * 0.022, cap: 'ROUND' })), path('Stick 1', 'M62 40L96 6', { scale: s / 100, stroke: '#12100e', sw: s * 0.03, cap: 'ROUND' }), path('Stick 2', 'M70 42L103 14', { scale: s / 100, stroke: '#12100e', sw: s * 0.03, cap: 'ROUND' }), ell('Broth', { x: s * 0.06, y: s * 0.3, w: s * 0.88, h: s * 0.28, bg: '#ff9d2e' }), ...[0, 1, 2, 3].map((i) => path(`Noodle ${i + 1}`, 'M0 8C10 -4 20 16 30 6S50 12 58 4', { x: s * (0.16 + i * 0.03), y: s * (0.36 + i * 0.035), scale: s / 100, stroke: '#ffe9a8', sw: s * 0.028, cap: 'ROUND' })), ell('Egg', { x: s * 0.62, y: s * 0.35, w: s * 0.2, h: s * 0.12, bg: '#ffffff' }), ell('Yolk', { x: s * 0.68, y: s * 0.375, w: s * 0.09, h: s * 0.065, bg: '#ff7a1a' }), path('Bowl', 'M6 45C20 60 80 60 94 45C94 74 76 94 50 94C24 94 6 74 6 45Z', { scale: s / 100, bg: '#1b36e0' }), path('Band', 'M12 66C30 76 70 76 88 66L85 73C68 82 32 82 15 73Z', { scale: s / 100, bg: '#ffe27a' })),
  fish: (s) => box('Fish', { w: s, h: s * 0.56, clip: false }, path('Tail', 'M74 28L100 4V52Z', { scale: s / 100, bg: '#1b36e0' }), path('Body', 'M0 28C14 4 54 -2 82 28C54 58 14 52 0 28Z', { scale: s / 100, bg: '#8ec5ff' }), path('Gill', 'M24 12C32 22 32 34 24 44', { scale: s / 100, stroke: '#1b36e0', sw: s * 0.025, cap: 'ROUND' }), ...[0, 1, 2].map((i) => path(`Scale ${i + 1}`, 'M0 0C6 6 6 14 0 20', { x: s * (0.4 + i * 0.1), y: s * 0.18, scale: s / 100, stroke: '#1b36e0', sw: s * 0.02, cap: 'ROUND' })), ell('Eye', { x: s * 0.12, y: s * 0.21, w: s * 0.05, h: s * 0.05, bg: '#12100e' })),
  tomato: (s) => box('Tomato', { w: s, h: s, clip: false }, ell('Fruit', { x: 0, y: s * 0.08, w: s, h: s * 0.9, bg: '#f2391d' }), star('Leaf', 6, 0.35, { x: s * 0.26, y: 0, w: s * 0.48, h: s * 0.34, bg: '#1f7a3f' })),
};
const place = (spec, x, y, rot = 0) => ({ ...spec, o: { ...spec.o, x, y, rot } });
const sticker = (words, bg, ink, x, y, s, rot = -10) => box('Sticker', { x, y, w: s, h: s, clip: false, rot }, star('Burst', 16, 0.86, { w: s, h: s, bg }), text(words, [s * 0.21, 900, s * 0.21, -s * 0.008], ink, { x: s * 0.1, y: s * (0.5 - 0.105 * words.split('\n').length), w: s * 0.8, align: 'center' }));
const mark = (ink, x, y) => row('Name', { x, y, gap: 14, align: 'center' }, row('Table', { gap: 5 }, [0, 1, 2].map((i) => rect(`Seat ${i + 1}`, { w: 14, h: 30, r: 7, bg: ink }))), text('Long Table', [32, 800, 38, -0.9], ink));
const checks = (w, h, s, a, b, o) => box('Tablecloth', { w, h, bg: a, ...o }, ...Array.from({ length: Math.ceil(w / s) * Math.ceil(h / s) }, (_, i) => { const n = Math.ceil(w / s); const [x, y] = [i % n, Math.floor(i / n)]; return (x + y) % 2 ? rect('Check', { x: x * s, y: y * s, w: s, h: s, bg: b }) : null; }));
const post = (name, bg, ...kids) => box(name, { w: 1080, h: 1080, bg }, kids);

export function build(k) {
  k.variables('Colour', ['Night'], { tomato: '#f2391d', pink: '#ff8fbe', cobalt: '#1b36e0', butter: '#ffe27a', leaf: '#1f7a3f', ink: '#12100e', white: '#ffffff' });
  const BIG = (s) => [s, 900, s * 0.88, -s * 0.055];
  const posts = [
    post('1 Announcement', TOMATO, mark(BUTTER, 72, 72), text('Bring a\nplate.', BIG(268), BUTTER, { x: 58, y: 170 }), place(food.bowl(420), 600, 650, 6), place(food.lemon(150), 396, 876, -20), text('Friday 12 June\n6 till late', [48, 800, 56, -1.6], WHITE, { x: 72, y: 700 }), text('Ferry Square', [48, 800, 56, -1.6], BUTTER, { x: 72, y: 934 })),
    post('2 Menu', PINK, text('What’s\ncooking', BIG(190), INK, { x: 60, y: 64 }), sticker('From\n€4', COBALT, WHITE, 780, 90, 230),
      col('Dishes', { x: 72, y: 470, w: 936 }, [['Hand-pulled noodles', 'chilli oil, greens'], ['Charred corn', 'lime, salty cheese'], ['Whole grilled fish', 'lemon, more lemon'], ['Plum dumplings', 'hot butter, sugar']].map(([a, b]) => row(a, { w: 'fill', p: [26, 0], gap: 'auto', align: 'baseline', stroke: INK, sides: [5, 0, 0, 0] }, text(a, [50, 800, 58, -1.8], INK), text(b, [30, 600, 38, -0.4], INK))))),
    post('3 Tablecloth', BUTTER, checks(1080, 1080, 135, BUTTER, WHITE, { x: 0, y: 0 }), place(food.lemon(330), 90, 96, -8), place(food.fish(600), 420, 140, -14), place(food.tomato(300), 670, 700, 8), place(food.chilli(360), 60, 650, 10), box('Panel', { x: 170, y: 440, w: 740, h: 250, r: 40, bg: COBALT, rot: -3 }, text('Pull up a chair', [96, 900, 104, -4.4], WHITE, { x: 20, y: 73, w: 700, align: 'center' }))),
    post('4 Count', COBALT, text('40', [660, 900, 560, -30], BUTTER, { x: 20, y: 96 }), text('metres of table.\nOne of them is yours.', [84, 900, 84, -3.6], WHITE, { x: 68, y: 700 }), text('No tickets, no numbers. Sit where there is room.', [34, 600, 44, -0.5], PINK, { x: 72, y: 930, w: 900 })),
    post('5 Lemon', LEAF, place(food.lemon(780), 490, 620, 12), text('If in\ndoubt,\nlemon.', BIG(210), WHITE, { x: 60, y: 76 }), mark(BUTTER, 72, 956)),
    post('6 Helpers', INK, text('We need\n20 pairs\nof hands', BIG(182), PINK, { x: 62, y: 72 }), row('Hands', { x: 72, y: 650, gap: 14 }, Array.from({ length: 10 }, (_, i) => rect(`Pair ${i + 1}`, { w: 81, h: 170, r: 40, bg: [TOMATO, BUTTER, PINK, COBALT, WHITE][i % 5] }))), text('Set up from 3, eat for free from 8.', [44, 800, 52, -1.3], WHITE, { x: 72, y: 872 }), text('hands@longtable.example', [36, 600, 44, -0.6], BUTTER, { x: 72, y: 938 })),
  ];
  const stories = [
    box('Story / Tonight', { w: 1080, h: 1920, bg: PINK }, mark(INK, 72, 140), text('To-\nnight', BIG(370), TOMATO, { x: 46, y: 250 }), place(food.bowl(760), 150, 1022, 0), checks(1080, 180, 90, WHITE, TOMATO, { x: 0, y: 1740 })),
    box('Story / Map', { w: 1080, h: 1920, bg: BUTTER }, text('Find\nthe table', BIG(220), INK, { x: 62, y: 150 }), box('Map', { x: 72, y: 620, w: 936, h: 860, r: 48, bg: '#bfe3f7' }, path('Land', 'M0 0H936V420C760 380 620 520 430 500S160 620 0 560Z', { bg: WHITE }), rect('Square', { x: 470, y: 120, w: 260, h: 200, r: 12, bg: PINK }), path('Street 1', 'M0 180H470M730 220H936M600 0V120M600 320V488', { stroke: INK, sw: 14 }), path('Street 2', 'M200 0V545', { stroke: INK, sw: 14 }), rect('The table', { x: 500, y: 200, w: 200, h: 34, r: 17, bg: TOMATO }), text('Ferry Square', [34, 800, 40, -0.8], INK, { x: 494, y: 264 }), text('River', [44, 800, 52, -1], COBALT, { x: 96, y: 680 }), row('Ferry', { x: 420, y: 640, p: [18, 28], gap: 10, r: 99, bg: COBALT }, text('Ferry, every 15 minutes', [32, 700, 40, -0.5], WHITE))), text('Two minutes from the ferry.\nFollow the smoke.', [56, 800, 66, -2], INK, { x: 72, y: 1570 }))];
  k.page('Posts', [posts.slice(0, 3), posts.slice(3)], { bg: '#e8e4e6', gap: 80 });
  k.page('Stories', [stories], { bg: '#e8e4e6', gap: 80 });
  k.page('Food shapes', [Object.values(food).map((f) => f(400))], { bg: '#ff8fbe', gap: 100 });
}

export const cover = { bg: '#12100e', items: [
  { frame: '1 Announcement', x: -30, y: -40, w: 420, rot: -5, shadow: false }, { frame: '3 Tablecloth', x: 420, y: -90, w: 420, rot: -5, shadow: false }, { frame: '5 Lemon', x: 870, y: -130, w: 420, rot: -5, shadow: false },
  { frame: '4 Count', x: 25, y: 405, w: 420, rot: -5, shadow: false }, { frame: '2 Menu', x: 475, y: 358, w: 420, rot: -5, shadow: false }, { frame: '6 Helpers', x: 920, y: 315, w: 420, rot: -5, shadow: false },
] };
