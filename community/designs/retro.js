import * as core from '/src/core/index.ts';
import { keysBetween } from '/src/core/order.ts';
import { getBrowserMeasurer } from '/src/engine/text/measure.ts';
import { col, ell, row, text } from '../lib/kit.js';

export const meta = {
  slug: 'evora-retrospective', kind: 'template', file: 'WHITEBOARD', title: 'Team retrospective board',
  description: 'A whiteboard for looking back on a piece of work in 45 minutes: a warm-up, three columns of notes, dots to vote with and a list of what you will do. The notes are examples to write over.',
  tags: ['whiteboard', 'retrospective', 'team', 'workshop', 'template'],
};

const INK = '#1e1e23', MUTED = '#5a5a66';
const at = (spec, x, y) => ({ ...spec, o: { ...spec.o, x, y } });
const COLUMNS = [
  ['Went well', 'Keep these', '#dff3d8', 'Green', ['The new booking page went out on Tuesday, as planned', 'Two people paired on every tricky part', 'Testing with the café on the corner', 'Short stand-ups', 'We said no to the calendar idea', '']],
  ['Was hard', 'Say what, not who', '#ffe3e0', 'Red', ['Nobody knew who could approve the wording', 'Three changes to the price table in one week', 'Test phones were always flat', 'The Friday demo ran over', 'Too many chat threads', '']],
  ['Try next', 'Small enough to start on Monday', '#dcebfb', 'Blue', ['One person signs off the words', 'Demo on Thursday, 20 minutes, with a timer', 'A charging shelf by the door', 'Ask the café again, with the paper version', '', '']],
];

export function build(k) {
  const W = 712, GAP = 40, TOP = 500;
  const shapes = [
    at(text('How did it go?', [120, 800, 124, -6], INK), 0, 0),
    at(text('A look back at the last few weeks, in 45 minutes. Write one thing on each note.', [30, 400, 42, -0.4], MUTED, { w: 900 }), 6, 144),
    ...COLUMNS.map(([name, note, bg], i) => at(col(`${name} / area`, { w: W, h: 700, p: 36, gap: 4, r: 24, bg }, text(name, [44, 800, 52, -1.4], INK), text(note, [22, 500, 30, -0.2], MUTED)), i * (W + GAP), TOP)),
    // Votes
    at(text('Three dots each', [30, 700, 38, -0.6], INK), 0, 1258), at(text('Drag a dot on to the notes that matter most to you.', [22, 400, 30], MUTED), 0, 1300),
    ...Array.from({ length: 15 }, (_, i) => at(ell(`Dot ${i + 1}`, { w: 40, h: 40, bg: ['#7647c9', '#c2600c', '#0f8474'][i % 3] }), 640 + (i % 15) * 54, 1270)),
    ...[[490, 834], [532, 834], [802, 834], [1554, 834], [1596, 834], [1638, 834]].map(([x, y], i) => at(ell(`Vote ${i + 1}`, { w: 34, h: 34, bg: ['#7647c9', '#c2600c', '#0f8474'][i % 3] }), x, y)),
    // Actions
    at(col('Actions', { w: 2216, r: 24, bg: '#ffffff', stroke: '#d5d5da', sw: 2, clip: true }, row('Heading', { w: 'fill', p: [28, 36], gap: 24, bg: INK, align: 'center' }, [['What we will do', 'fill'], ['Who', 360], ['By when', 300]].map(([t, w]) => text(t, [28, 700, 36, -0.5], '#ffffff', { w }))),
      [['Agree who signs off the words, and write it on the project page', 'Noor', 'Monday'], ['Move the demo to Thursday and set a 20 minute timer', 'Emil', 'This week'], ['Put a charging shelf by the door', 'Sanna', '12 June']].map(([a, b, c], i) => row(`Action ${i + 1}`, { w: 'fill', p: [26, 36], gap: 24, align: 'center', stroke: '#d5d5da', sides: [i ? 2 : 0, 0, 0, 0] }, text(a, [26, 500, 36, -0.3], INK, { w: 'fill' }), text(b, [26, 500, 36, -0.3], INK, { w: 360 }), text(c, [26, 500, 36, -0.3], INK, { w: 300 })))), 0, 1384),
  ];
  const page = k.page('Board', [shapes], { bg: '#f5f5f5' });
  k.after = [(doc) => core.restoreLayout({ ...doc, nodes: {} }, doc, getBrowserMeasurer()), (doc) => {
    const look = Object.fromEntries(core.BOARD_COLORS.map((c) => [c.name, c]));
    const add = (item, x, y, w, h, color, words) => {
      const made = core.addBoardItem(doc, page, item, { x, y, width: w, height: h }, look[color]);
      doc = { ...made.doc, nodes: { ...made.doc.nodes, [made.textId]: { ...made.doc.nodes[made.textId], characters: words, fontSize: item.type === 'STICKY' ? 20 : 18, fontWeight: item.type === 'STICKY' ? 500 : 600 }, [made.id]: { ...made.doc.nodes[made.id], name: words ? words.slice(0, 32) : 'Empty note' } } };
      return made.id;
    };
    // The plan of the meeting, joined up
    const plan = [['ELLIPSE', 'Warm up\n5 min', 'Yellow'], ['ROUNDED', 'Write alone\n10 min', 'White'], ['ROUNDED', 'Read and group\n10 min', 'White'], ['ROUNDED', 'Vote\n5 min', 'White'], ['ELLIPSE', 'Decide\n15 min', 'Green']].map(([shape, words, color], i) => add({ type: 'SHAPE', shape }, i * 300, 290, 210, 110, color, words));
    for (let i = 1; i < plan.length; i++) doc = core.addConnector(doc, page, { nodeId: plan[i - 1], side: 'RIGHT' }, { nodeId: plan[i], side: 'LEFT' }, core.connectorProps('STRAIGHT')).doc;
    // Warm-up question and spare notes, top right
    add({ type: 'STICKY' }, 1564, 20, 200, 200, 'Yellow', 'Warm up:\nwhat colour was this month?');
    [['Yellow', 'Rainy green'], ['Yellow', 'Traffic-light orange'], ['Yellow', '']].forEach(([c, t], i) => add({ type: 'STICKY' }, 1564 + (i + 1) * 218 - (i === 2 ? 436 : 0), i === 2 ? 238 : 20, 200, 200, c, t));
    [['Yellow', 'Quiet grey, then gold'], ['Yellow', '']].forEach(([c, t], i) => add({ type: 'STICKY' }, 1782 + i * 218, 238, 200, 200, c, t));
    COLUMNS.forEach(([, , , color, notes], i) => notes.forEach((words, n) => add({ type: 'STICKY' }, i * (W + GAP) + 36 + (n % 3) * 220, TOP + 150 + Math.floor(n / 3) * 226 + 30, 200, 200, color, words)));
    // Areas stay put while notes are dragged over them; votes lie on top.
    const nodes = { ...doc.nodes };
    for (const node of Object.values(nodes)) if (/\/ area$/.test(node.name)) nodes[node.id] = { ...node, locked: true };
    doc = { ...doc, nodes };
    const votes = Object.values(doc.nodes).filter((n) => /^Vote \d/.test(n.name));
    const top = Object.values(doc.nodes).filter((n) => n.parentId === page).map((n) => n.order).sort().pop();
    const keys = keysBetween(top, null, votes.length);
    return { ...doc, nodes: { ...doc.nodes, ...Object.fromEntries(votes.map((n, i) => [n.id, { ...n, order: keys[i] }])) } };
  }];
}

export const cover = { bg: '#f5f5f5', items: [
  { page: 'Board', x: 60, y: 60, w: 1500 },
] };
