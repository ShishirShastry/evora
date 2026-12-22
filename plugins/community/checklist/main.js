// Checklist: a to-do list on the canvas.

// include ../widget-texts.js

async function current(state) {
  const texts = await typed();
  return { title: texts.Title ?? state.title, items: state.items.map((item, i) => ({ ...item, text: texts[`Item ${i + 1}`] ?? item.text })) };
}

/** Which item a click was on: the row's place in the list. */
const rowOf = (info) => Number(info.path.split('.')[1]);

const change = (fn) => async (state, info) => {
  const now = await current(state);
  return { ...now, items: fn(now.items, rowOf(info)) };
};

evora.widget.register('checklist', {
  initialState: { title: 'Checklist', items: [{ text: 'Press Edit to change the words', done: false }, { text: 'Tick what is done', done: true }, { text: 'Add more below', done: false }] },
  render({ title, items }) {
    const done = items.filter((item) => item.done).length;
    return {
      type: 'frame', name: 'Checklist', direction: 'vertical', width: 300, padding: 16, spacing: 12, fill: '#ffffff', stroke: '#e2e2e7', strokeWidth: 1, cornerRadius: 16,
      children: [
        { type: 'frame', name: 'Head', direction: 'horizontal', width: 'fill', align: 'center', spacing: 8, children: [
          { type: 'text', name: 'Title', text: title, width: 'fill', fontSize: 16, fontWeight: 600, fill: '#18181c' },
          { type: 'text', name: 'Count', text: `${done}/${items.length}`, fontSize: 12, fontWeight: 500, fill: '#66666f' },
        ] },
        { type: 'frame', name: 'Items', direction: 'vertical', width: 'fill', spacing: 8, children: items.map((item, i) => ({
          type: 'frame', name: `Row ${i + 1}`, direction: 'horizontal', width: 'fill', align: 'center', spacing: 10, children: [
            { type: 'frame', name: item.done ? 'Untick' : 'Tick', width: 20, height: 20, cornerRadius: 6, fill: item.done ? '#0a7cff' : '#ffffff', stroke: item.done ? '#0a7cff' : '#b9b9c2', strokeWidth: 1.5, align: 'center', justify: 'center', onClick: 'toggle', children: item.done ? [{ type: 'text', name: 'Mark', text: '✓', fontSize: 13, fontWeight: 700, fill: '#ffffff' }] : [] },
            { type: 'text', name: `Item ${i + 1}`, text: item.text, width: 'fill', fontSize: 14, fill: item.done ? '#8a8a94' : '#18181c' },
            { type: 'frame', name: 'Remove', width: 20, height: 20, cornerRadius: 6, align: 'center', justify: 'center', fill: '#ffffff', onClick: 'remove', children: [{ type: 'text', text: '×', fontSize: 15, fill: '#a5a5ae' }] },
          ],
        })) },
        { type: 'frame', name: 'Progress', direction: 'none', width: 268, height: 6, cornerRadius: 3, fill: '#ededf1', children: done ? [{ type: 'rectangle', name: 'Done', width: Math.round((268 * done) / items.length), height: 6, cornerRadius: 3, fill: '#1a9e5c' }] : [] },
        { type: 'frame', name: 'Foot', direction: 'horizontal', width: 'fill', spacing: 8, children: [
          { type: 'frame', name: 'Add', direction: 'horizontal', width: 'fill', height: 32, cornerRadius: 8, fill: '#f4f4f7', align: 'center', justify: 'center', onClick: 'add', children: [{ type: 'text', text: '+ Add an item', fontSize: 13, fontWeight: 500, fill: '#44444c' }] },
          { type: 'frame', name: 'Edit', direction: 'horizontal', width: 64, height: 32, cornerRadius: 8, fill: '#f4f4f7', align: 'center', justify: 'center', onClick: 'edit', children: [{ type: 'text', text: 'Edit', fontSize: 13, fontWeight: 500, fill: '#44444c' }] },
        ] },
      ],
    };
  },
  handlers: {
    edit: async (state) => {
      const now = await current(state);
      await editTexts('Edit the checklist', [{ name: 'Title', label: 'Title', value: now.title }, ...now.items.map((item, i) => ({ name: `Item ${i + 1}`, label: `Item ${i + 1}`, value: item.text }))]);
      return now;
    },
    toggle: change((items, row) => items.map((item, i) => (i === row ? { ...item, done: !item.done } : item))),
    remove: change((items, row) => items.filter((_, i) => i !== row)),
    // Room for forty: a widget draws at most 500 layers.
    add: change((items) => (items.length < 40 ? [...items, { text: 'New item', done: false }] : items)),
  },
});
