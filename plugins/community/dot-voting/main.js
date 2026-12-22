// Dot voting: ideas with a dot for each vote, and a row of emoji reactions.
// Votes are anonymous: anyone who can edit the file can add and take back.

// include ../widget-texts.js

async function current(state) {
  const texts = await typed();
  return { title: texts.Title ?? state.title, ideas: state.ideas.map((idea, i) => ({ ...idea, text: texts[`Idea ${i + 1}`] ?? idea.text })) };
}

const COLOURS = ['#e5484d', '#0a7cff', '#1a9e5c', '#e07b00', '#8250df', '#d6409f', '#0d9aa5', '#6f6f7a'];
const MAX_VOTES = 99;
const DOTS = 14;

const rowOf = (info) => Number(info.path.split('.')[1]);
const change = (fn) => async (state, info) => {
  const now = await current(state);
  return { ...now, ideas: fn(now.ideas, rowOf(info)) };
};
const add = (by) => change((ideas, row) => ideas.map((idea, i) => (i === row ? { ...idea, votes: Math.min(MAX_VOTES, Math.max(0, idea.votes + by)) } : idea)));

const round = (label, name, onClick, fill, colour) => ({ type: 'frame', name, width: 28, height: 28, cornerRadius: 14, fill, align: 'center', justify: 'center', onClick, children: [{ type: 'text', text: label, fontSize: 16, fontWeight: 600, fill: colour }] });

evora.widget.register('dot-vote', {
  initialState: { title: 'Which idea is best?', ideas: ['First idea', 'Second idea', 'Third idea'].map((text) => ({ text, votes: 0 })) },
  render({ title, ideas }) {
    const most = Math.max(...ideas.map((idea) => idea.votes), 1);
    return {
      type: 'frame', name: 'Dot vote', direction: 'vertical', width: 360, padding: 16, spacing: 12, fill: '#ffffff', stroke: '#e2e2e7', strokeWidth: 1, cornerRadius: 16,
      children: [
        { type: 'text', name: 'Title', text: title, width: 'fill', fontSize: 16, fontWeight: 600, fill: '#18181c' },
        { type: 'frame', name: 'Ideas', direction: 'vertical', width: 'fill', spacing: 8, children: ideas.map((idea, i) => ({
          type: 'frame', name: `Row ${i + 1}`, direction: 'horizontal', width: 'fill', padding: 10, spacing: 8, align: 'center', cornerRadius: 12, fill: '#f6f6f8', stroke: idea.votes === most ? COLOURS[i] : '#f6f6f8', strokeWidth: 1.5, children: [
            { type: 'frame', name: 'Words', direction: 'vertical', width: 'fill', spacing: 6, children: [
              { type: 'text', name: `Idea ${i + 1}`, text: idea.text, width: 'fill', fontSize: 14, fontWeight: 500, fill: '#18181c' },
              { type: 'frame', name: 'Dots', direction: 'horizontal', height: 10, spacing: 3, align: 'center', children: idea.votes ? Array.from({ length: Math.min(DOTS, idea.votes) }, () => ({ type: 'ellipse', name: 'Dot', width: 10, height: 10, fill: COLOURS[i] })) : [{ type: 'text', name: 'None', text: 'No votes yet', fontSize: 11, fill: '#66666f' }] },
            ] },
            { type: 'text', name: 'Votes', text: String(idea.votes), width: 24, fontSize: 15, fontWeight: 600, textAlign: 'center', fill: '#18181c' },
            round('−', 'Take a vote back', 'less', '#ffffff', '#44444c'),
            round('+', 'Vote', 'vote', COLOURS[i], '#ffffff'),
          ],
        })) },
        { type: 'frame', name: 'Foot', direction: 'horizontal', width: 'fill', spacing: 8, children: [
          { type: 'frame', name: 'Add an idea', direction: 'horizontal', width: 'fill', height: 32, cornerRadius: 8, fill: '#f4f4f7', align: 'center', justify: 'center', onClick: 'add', children: [{ type: 'text', text: '+ Add an idea', fontSize: 13, fontWeight: 500, fill: '#44444c' }] },
          { type: 'frame', name: 'Edit', direction: 'horizontal', width: 60, height: 32, cornerRadius: 8, fill: '#f4f4f7', align: 'center', justify: 'center', onClick: 'edit', children: [{ type: 'text', text: 'Edit', fontSize: 13, fontWeight: 500, fill: '#44444c' }] },
          { type: 'frame', name: 'Clear votes', direction: 'horizontal', width: 100, height: 32, cornerRadius: 8, fill: '#f4f4f7', align: 'center', justify: 'center', onClick: 'clear', children: [{ type: 'text', text: 'Clear votes', fontSize: 13, fontWeight: 500, fill: '#44444c' }] },
        ] },
      ],
    };
  },
  handlers: {
    edit: async (state) => {
      const now = await current(state);
      await editTexts('Edit the vote', [{ name: 'Title', label: 'Question', value: now.title }, ...now.ideas.map((idea, i) => ({ name: `Idea ${i + 1}`, label: `Idea ${i + 1}`, value: idea.text }))]);
      return now;
    },
    vote: add(1),
    less: add(-1),
    add: change((ideas) => (ideas.length < COLOURS.length ? [...ideas, { text: 'New idea', votes: 0 }] : ideas)),
    clear: change((ideas) => ideas.map((idea) => ({ ...idea, votes: 0 }))),
  },
});

const EMOJI = ['👍', '❤️', '🎉', '😄', '🤔', '👀'];

evora.widget.register('reactions', {
  initialState: { counts: EMOJI.map(() => 0) },
  render({ counts }) {
    return {
      type: 'frame', name: 'Emoji reactions', direction: 'horizontal', padding: 8, spacing: 6, align: 'center', fill: '#ffffff', stroke: '#e2e2e7', strokeWidth: 1, cornerRadius: 24,
      children: EMOJI.map((emoji, i) => ({
        type: 'frame', name: `React ${emoji}`, direction: 'horizontal', height: 32, padding: { horizontal: 10 }, spacing: 6, align: 'center', cornerRadius: 16, fill: counts[i] ? '#e8f1ff' : '#f6f6f8', onClick: 'react',
        children: [{ type: 'text', name: 'Emoji', text: emoji, fontSize: 16 }, ...(counts[i] ? [{ type: 'text', name: 'Count', text: String(counts[i]), fontSize: 13, fontWeight: 600, fill: '#0b5fc4' }] : [])],
      })),
    };
  },
  handlers: {
    react: ({ counts }, info) => ({ counts: counts.map((count, i) => (i === Number(info.path) ? count + 1 : count)) }),
  },
});
