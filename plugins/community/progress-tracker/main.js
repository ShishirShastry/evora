// Progress tracker: ten steps; a click on one sets how far along it is.

// include ../widget-texts.js

/** The state with the title as it now is on the canvas. */
const current = async (state) => ({ ...state, title: (await typed()).Title ?? state.title });

const STEPS = 10;

evora.widget.register('progress', {
  initialState: { title: 'Project progress', value: 3 },
  render({ title, value }) {
    const colour = value === STEPS ? '#1a9e5c' : '#5b5bd6';
    return {
      type: 'frame', name: 'Progress tracker', direction: 'vertical', width: 340, padding: 20, spacing: 14, fill: '#ffffff', stroke: '#e2e2e7', strokeWidth: 1, cornerRadius: 16,
      children: [
        { type: 'frame', name: 'Head', direction: 'horizontal', width: 'fill', align: 'center', spacing: 12, children: [
          { type: 'text', name: 'Title', text: title, width: 'fill', fontSize: 15, fontWeight: 600, fill: '#18181c' },
          { type: 'text', name: 'Percent', text: value === STEPS ? 'Done' : `${value * 10}%`, fontSize: 15, fontWeight: 600, fill: colour },
        ] },
        // Each step is taller than what is seen of it, so that it is easy to hit.
        { type: 'frame', name: 'Steps', direction: 'horizontal', width: 'fill', spacing: 4, children: Array.from({ length: STEPS }, (_, i) => ({
          type: 'frame', name: `${(i + 1) * 10}%`, direction: 'vertical', width: 'fill', padding: { vertical: 8 }, onClick: 'set', children: [{ type: 'rectangle', width: 'fill', height: 10, cornerRadius: 5, fill: i < value ? colour : '#e8e8ee' }],
        })) },
        { type: 'frame', name: 'Foot', direction: 'horizontal', width: 'fill', align: 'center', children: [
          { type: 'text', name: 'Hint', text: value === STEPS ? 'All steps complete' : `${value} of ${STEPS} steps`, width: 'fill', fontSize: 12, fill: '#66666f' },
          { type: 'frame', name: 'Edit', direction: 'horizontal', height: 24, padding: { horizontal: 10 }, cornerRadius: 6, fill: '#f4f4f7', align: 'center', onClick: 'edit', children: [{ type: 'text', text: 'Edit', fontSize: 12, fontWeight: 500, fill: '#44444c' }] },
        ] },
      ],
    };
  },
  handlers: {
    /** A click on the step it is at takes that step back. */
    set: async (state, info) => {
      const step = Number(info.path.split('.')[1]) + 1;
      return { ...(await current(state)), value: step === state.value ? step - 1 : step };
    },
    edit: async (state) => {
      const now = await current(state);
      await editTexts('Edit the title', [{ name: 'Title', label: 'Title', value: now.title }]);
      return now;
    },
  },
});
