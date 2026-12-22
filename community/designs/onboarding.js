import { box, col, comp, ell, icon, path, rect, row, set, shadow, text, use } from '../lib/kit.js';
import { plant } from './plants.js';

export const meta = {
  slug: 'evora-app-onboarding', kind: 'template', title: 'App onboarding: Sprig',
  description: 'The first five minutes of a made-up plant care app: seven phone screens linked into a prototype you can click through. Press Present to try it: pick plants, choose a time, switch reminders on.',
  tags: ['mobile', 'onboarding', 'prototype', 'app', 'template'],
};

const status = (ink = '$ink') => row('Status bar', { w: 'fill', h: 54, p: [18, 28, 0, 34], gap: 'auto', align: 'center' }, text('9:41', [16, 600, 22, -0.3], ink), row('System', { gap: 6, align: 'center' }, icon('signal', 18, ink), icon('wifi', 18, ink), box('Battery', { w: 26, h: 13, r: 4, stroke: ink, sw: 1.5 }, rect('Charge', { x: 3, y: 3, w: 17, h: 7, r: 2, bg: ink }))));
const dots = (at) => row('Progress', { gap: 6, align: 'center' }, [0, 1, 2, 3].map((i) => rect(`Dot ${i + 1}`, { w: i === at ? 26 : 8, h: 8, r: 4, bg: i === at ? '$ink' : '$quiet' })));
const top = (at, back) => row('Top bar', { w: 'fill', h: 56, p: [0, 24], gap: 'auto', align: 'center' }, box('Back', { w: 40, h: 40, r: 20, bg: '$white', link: { back: true, ...(back ? {} : {}) } }, icon('chevronLeft', 20, '$ink', { x: 9, y: 10 })), dots(at), row('Skip', { w: 40, h: 40, align: 'center', justify: 'end', link: { to: 'Home', anim: 'DISSOLVE' } }, text('Skip', [15, 600, 20], '$ink')));
const push = (to) => ({ to, anim: 'SMART_ANIMATE', ms: 450, ease: 'EASE_IN_OUT' });
const foot = (...kids) => col('Actions', { w: 'fill', p: [16, 24, 40, 24], gap: 12, align: 'center' }, kids);
const button = (label, to, o = {}) => use('Button', { w: 'fill', set: { Label: label }, ...(to ? { link: push(to) } : {}), ...o });
const phone = (name, bg, ...kids) => col(name, { w: 390, h: 844, bg, clip: true, r: 44 }, status(), kids);
const PLANTS = [['Snake plant', 'tongue', 'Water every 3 weeks', '$lilac'], ['Pilea', 'round', 'Water every week', '$butter'], ['Cactus', 'cactus', 'Water once a month', '$rose'], ['Fern', 'fern', 'Water every 3 days', '$mint']];

const choose = (name, picked, tap, next) => phone(name, '$paper', top(1),
  col('Words', { w: 'fill', p: [16, 24, 24, 24], gap: 8 }, text('Who lives with you?', '@Title/Large', '$ink', { w: 'fill' }), text(picked.length ? 'You can add more later.' : 'Tap the plants you have at home.', '@Text/Body', '$muted', { w: 'fill' })),
  row('Plants', { w: 'fill', h: 'fill', p: [0, 24], gap: 14, lineGap: 14, wrap: true }, PLANTS.map(([n, , note]) => use('Plant card', { name: n, w: 164, is: { Plant: n, Picked: picked.includes(n) ? 'Yes' : 'No' }, ...(tap?.[0] === n ? { link: { to: tap[1], anim: 'SMART_ANIMATE', ms: 220 } } : {}), set: { Note: note } }))),
  foot(next ? button(picked.length > 1 ? `Continue with ${picked.length} plants` : 'Continue', next) : use('Button', { w: 'fill', is: { State: 'Waiting' }, set: { Label: 'Pick at least one' } })));

const times = [['Morning', '8:00', 'With your coffee', 'sun'], ['Afternoon', '14:00', 'After lunch', 'leaf'], ['Evening', '19:30', 'When you are home', 'moon']];
const task = (n, kind, note, tint, done) => row(n, { w: 'fill', p: [12, 16, 12, 12], gap: 14, r: 24, bg: '$white', align: 'center' }, box('Picture', { w: 64, h: 64, r: 18, bg: tint }, plant(kind, 0.24, { x: 8, y: 4 })), col('Words', { w: 'fill', gap: 2 }, text(n, '@Text/Strong', '$ink'), text(note, '@Text/Small', '$muted')), box('Tick', { w: 32, h: 32, r: 16, ...(done ? { bg: '$leaf' } : { stroke: '$quiet', sw: 2 }) }, done ? icon('check', 18, '$white', { x: 7, y: 7 }) : null));

export function build(k) {
  k.variables('Colour', ['Day'], { ink: '#2a1f4e', muted: '#6a6186', quiet: '#cfc6e8', paper: '#f7f4ff', white: '#ffffff', lilac: '#ddd2ff', butter: '#ffe7a3', rose: '#ffd3d6', mint: '#cdeedb', leaf: '#2f8f5d', pot: '#f0836c' });
  k.textStyles({ 'Title/Hero': [42, 800, 46, -1.6], 'Title/Large': [30, 800, 36, -0.9], 'Title/Small': [20, 700, 26, -0.3], 'Text/Body': [16, 400, 24], 'Text/Strong': [16, 700, 22, -0.1], 'Text/Small': [13, 500, 18] });
  k.effectStyles({ 'Shadow/Soft': [shadow(8, 24, 0.12, '#2a1f4e')] });

  const welcome = phone('Welcome', '$lilac',
    box('Shelf', { w: 390, h: 420, clip: false },
      ell('Blob', { x: 35, y: 30, w: 320, h: 320, bg: '#c9b9ff' }), ell('Lamp glow', { x: 210, y: 10, w: 130, h: 130, bg: '#ffe7a3' }),
      rect('Board', { x: 28, y: 352, w: 334, h: 14, r: 7, bg: '$ink' }), plant('tongue', 1.1, { x: -2, y: 90, name: 'Snake plant' }), plant('fern', 0.72, { x: 252, y: 180, name: 'Fern' }, { pot: '#ffc65c', rim: '#eba92f' }), plant('round', 0.95, { x: 114, y: 124, name: 'Pilea' }, { leaf: '#6cc48f', dark: '#3f9e6c', pot: '#6f56d9', rim: '#5a41c4' })),
    col('Words', { w: 'fill', h: 'fill', p: [0, 28], gap: 12, align: 'center' }, dots(0), text('Keep your plants\nalive this time', '@Title/Hero', '$ink', { align: 'center' }), text('Sprig remembers who needs water, and when. You just pour.', '@Text/Body', '$ink', { w: 290, align: 'center' })),
    foot(button('Get started', 'Choose plants'), row('Sign in', { h: 32, align: 'center', link: { to: 'Home' } }, text('I have an account', '@Text/Strong', '$ink'))));

  const time = phone('Reminder time', '$paper', top(2),
    col('Words', { w: 'fill', p: [16, 24, 24, 24], gap: 8 }, text('When do you water?', '@Title/Large', '$ink', { w: 'fill' }), text('One nudge on the days that need it. None on the days that do not.', '@Text/Body', '$muted', { w: 'fill' })),
    col('Times', { w: 'fill', h: 'fill', p: [0, 24], gap: 14 }, times.map(([a, b, c, g], i) => row(a, { w: 'fill', p: 20, gap: 16, r: 28, align: 'center', bg: i === 0 ? '$butter' : '$white', ...(i === 0 ? { stroke: '$ink', sw: 2 } : {}) }, box('Badge', { w: 48, h: 48, r: 24, bg: i === 0 ? '$white' : '$paper' }, icon(g, 24, '$ink', { x: 12, y: 12 })), col('Words', { w: 'fill', gap: 2 }, text(a, '@Text/Strong', '$ink'), text(c, '@Text/Small', '$muted')), text(b, '@Title/Small', '$ink')))),
    foot(button('Set for 8:00', 'Reminders')));

  const remind = phone('Reminders', '$mint', top(3),
    box('Picture', { w: 390, h: 340, clip: false }, ell('Blob', { x: 45, y: 24, w: 300, h: 300, bg: '#a9dfc0' }), plant('cactus', 1.25, { x: 70, y: 28, name: 'Cactus' }),
      row('Message', { x: 40, y: 34, w: 310, p: 14, gap: 12, r: 22, bg: '$white', align: 'center', shadow: 'Shadow/Soft' }, box('Badge', { w: 40, h: 40, r: 12, bg: '$leaf' }, icon('drop', 22, '$white', { x: 9, y: 9 })), col('Words', { w: 'fill', gap: 1 }, text('Pilea is thirsty', '@Text/Strong', '$ink'), text('A small glass will do.', '@Text/Small', '$muted')), text('8:00', '@Text/Small', '$muted'))),
    col('Words', { w: 'fill', h: 'fill', p: [16, 28], gap: 10, align: 'center' }, text('One quiet nudge', '@Title/Large', '$ink', { align: 'center' }), text('We only write when a plant needs you. Change it in Settings whenever you like.', '@Text/Body', '$ink', { w: 310, align: 'center' })),
    foot(use('Button', { w: 'fill', set: { Label: 'Turn on reminders' }, link: { to: 'Permission', overlay: true, anim: 'DISSOLVE', ms: 200 } }), row('Later', { h: 32, align: 'center', link: push('All set') }, text('Not now', '@Text/Strong', '$ink'))));

  const done = phone('All set', '$butter',
    box('Picture', { w: 390, h: 470, clip: false }, ell('Blob', { x: 15, y: 70, w: 360, h: 360, bg: '#ffd56b' }), ...[[60, 60, '#f0836c', 30], [320, 90, '#6f56d9', -20], [40, 250, '#49b277', 60], [338, 270, '#f0836c', 10], [190, 34, '#49b277', -40], [120, 110, '#6f56d9', 15], [262, 62, '#ff8fa8', 70]].map(([x, y, c, r], i) => rect(`Confetti ${i + 1}`, { x, y, w: 14, h: 26, r: 5, bg: c, rot: r })),
      plant('round', 1.45, { x: 50, y: 90, name: 'Pilea' }, { leaf: '#6cc48f', dark: '#3f9e6c', pot: '#6f56d9', rim: '#5a41c4' })),
    col('Words', { w: 'fill', h: 'fill', p: [0, 28], gap: 12, align: 'center' }, text('All set', '@Title/Hero', '$ink', { align: 'center' }), text('Two plants, one nudge at 8:00. Your first watering is tomorrow.', '@Text/Body', '$ink', { w: 280, align: 'center' })),
    foot(button('See my plants', 'Home')));

  const home = phone('Home', '$paper',
    row('Header', { w: 'fill', p: [12, 24, 20, 24], gap: 'auto', align: 'center' }, col('Words', { gap: 2 }, text('Tuesday', '@Text/Small', '$muted'), text('Good morning', '@Title/Large', '$ink')), box('Add', { w: 48, h: 48, r: 24, bg: '$ink' }, icon('plus', 22, '$white', { x: 13, y: 13 }))),
    col('Body', { w: 'fill', h: 'fill', p: [0, 24], gap: 12 },
      box('Next up', { w: 342, h: 216, r: 32, bg: '$lilac' }, ell('Blob', { x: 186, y: 26, w: 200, h: 200, bg: '#c9b9ff' }), plant('round', 0.8, { x: 176, y: 14, name: 'Pilea' }, { leaf: '#6cc48f', dark: '#3f9e6c', pot: '#6f56d9', rim: '#5a41c4' }), col('Words', { x: 24, y: 24, w: 150, gap: 6 }, text('Next up', '@Text/Small', '$ink'), text('Pilea wants\na drink', [24, 800, 29, -0.6], '$ink')), row('Water now', { x: 24, y: 148, p: [11, 18], gap: 8, r: 99, bg: '$ink', align: 'center' }, icon('drop', 18, '$white'), text('Water', '@Text/Strong', '$white'))),
      text('This week', '@Title/Small', '$ink'), task('Snake plant', 'tongue', 'Done on Sunday', '$lilac', true), task('Pilea', 'round', 'Today, a small glass', '$butter'), task('Window check', 'cactus', 'Thursday, turn the pots', '$rose')),
    row('Tab bar', { w: 'fill', p: [14, 40, 34, 40], gap: 'auto', bg: '$white', align: 'center' }, icon('home', 26, '$ink'), icon('leaf', 26, '#a59cc0'), icon('calendar', 26, '#a59cc0'), icon('user', 26, '#a59cc0', { link: { to: 'Welcome' }, name: 'Start again' })));

  const permission = col('Permission', { w: 300, r: 28, bg: '$white', p: [28, 24, 20, 24], gap: 20, overlay: 'CENTER' }, col('Words', { w: 'fill', gap: 8, align: 'center' }, box('Badge', { w: 56, h: 56, r: 28, bg: '$mint' }, icon('bell', 26, '$ink', { x: 15, y: 15 })), text('Let Sprig send you messages?', '@Title/Small', '$ink', { w: 'fill', align: 'center' }), text('At most one a day.', '@Text/Body', '$muted', { align: 'center' })),
    row('Choices', { w: 'fill', gap: 10 }, col('No', { w: 'fill', h: 48, r: 24, bg: '$paper', align: 'center', justify: 'center', link: { close: true } }, text('No', '@Text/Strong', '$ink')), col('Allow', { w: 'fill', h: 48, r: 24, bg: '$ink', align: 'center', justify: 'center', link: push('All set') }, text('Allow', '@Text/Strong', '$white'))));

  k.page('Onboarding', [[welcome, choose('Choose plants', [], ['Pilea', 'Choose plants, one'], null), choose('Choose plants, one', ['Pilea'], ['Snake plant', 'Choose plants, two'], 'Reminder time'), choose('Choose plants, two', ['Pilea', 'Snake plant'], null, 'Reminder time'), time, remind, permission, done, home]], { bg: '#ece7f7', gap: 90, device: 'PHONE', flows: [['First run', 'Welcome', 'Set up two plants and one reminder.']] });

  const card = (n, kind, tint, on) => col(n, { w: 164, p: 12, gap: 12, r: 28, bg: '$white', stroke: on ? '$ink' : '$white', sw: 2 }, box('Picture', { w: 140, h: 132, r: 20, bg: tint }, plant(kind, 0.52, { x: 18, y: 6 }), box('Tick', { x: 104, y: 8, w: 28, h: 28, r: 14, bg: on ? '$ink' : '$white' }, on ? icon('check', 16, '$white', { x: 6, y: 6 }) : icon('plus', 16, '$ink', { x: 6, y: 6 }))), col('Words', { w: 'fill', p: [0, 4, 4, 4], gap: 2 }, text(n, '@Text/Strong', '$ink'), text('Water every week', [12, 500, 16], '$muted', { name: 'Note', prop: 'Note' })));
  k.page('Components', [[set('Button', [[{ State: 'Ready' }, row('Button', { w: 342, h: 58, r: 29, bg: '$ink', align: 'center', justify: 'center' }, text('Continue', [17, 700, 24, -0.1], '$white', { name: 'Label', prop: 'Label' }))], [{ State: 'Waiting' }, row('Button', { w: 342, h: 58, r: 29, bg: '$lilac', align: 'center', justify: 'center' }, text('Continue', [17, 700, 24, -0.1], '$muted', { name: 'Label', prop: 'Label' }))]], { Label: 'Continue' }, { dir: 'col' })],
    [set('Plant card', PLANTS.flatMap(([n, kind, , tint]) => ['No', 'Yes'].map((Picked) => [{ Plant: n, Picked }, card(n, kind, tint, Picked === 'Yes')])), { Note: 'Water every week' }, { w: 800 }, 'A plant to pick. Switch Picked to Yes to show it chosen.')]], { bg: '#ece7f7', gap: 60 });
}

export const cover = { bg: { stops: [[0, '#6f56d9'], [1, '#4a33a8']], across: true }, items: [
  { text: 'App\nonboarding', x: 70, y: 170, size: 92, weight: 800, spacing: -4.5, line: 92, color: '#ffffff' },
  { text: 'Seven screens and a prototype', x: 74, y: 322, size: 28, weight: 500, color: '#ddd2ff' },
  { frame: 'Home', x: 968, y: 230, w: 290, r: 34 },
  { frame: 'Choose plants, two', x: 756, y: 110, w: 310, r: 36 },
  { frame: 'Welcome', x: 520, y: 330, w: 330, r: 38 },
] };
