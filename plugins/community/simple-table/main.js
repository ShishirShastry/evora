// Simple table: rows and columns of text.

// include ../widget-texts.js

const cellName = (row, column) => `Cell ${row + 1}.${column + 1}`;
/** The state with the cells as they now are on the canvas. An empty cell shows a dash. */
async function current(state) {
  const texts = await typed();
  return { cells: state.cells.map((row, r) => row.map((cell, c) => texts[cellName(r, c)] ?? cell).map((cell) => (cell === '–' ? '' : cell))) };
}
const change = (fn) => async (state) => ({ cells: fn((await current(state)).cells) });

const WIDTH = 140;
const MAX_ROWS = 20;
const MAX_COLUMNS = 8;

const button = (label, onClick) => ({ type: 'frame', name: label, direction: 'horizontal', height: 28, padding: { horizontal: 10 }, cornerRadius: 8, fill: '#f0f0f4', align: 'center', onClick, children: [{ type: 'text', text: label, fontSize: 12, fontWeight: 500, fill: '#44444c' }] });

evora.widget.register('table', {
  initialState: { cells: [['Item', 'Owner', 'Notes'], ['Press Edit', '', ''], ['', '', '']] },
  render({ cells }) {
    return {
      type: 'frame', name: 'Table', direction: 'vertical', spacing: 8,
      children: [
        { type: 'frame', name: 'Rows', direction: 'vertical', fill: '#ffffff', stroke: '#d9d9de', strokeWidth: 1, cornerRadius: 10, children: cells.map((row, r) => ({
          type: 'frame', name: `Row ${r + 1}`, direction: 'horizontal', cornerRadius: r === 0 ? 10 : 0, fill: r === 0 ? '#f6f6f8' : null, children: row.map((cell, c) => ({
            type: 'frame', name: 'Cell', direction: 'horizontal', width: WIDTH, height: 'fill', padding: { vertical: 10, horizontal: 12 }, stroke: '#ededf1', strokeWidth: 1, children: [{ type: 'text', name: cellName(r, c), text: cell || '–', width: 'fill', fontSize: 13, fontWeight: r === 0 ? 600 : 400, fill: r === 0 || cell ? '#18181c' : '#a5a5ae' }],
          })),
        })) },
        { type: 'frame', name: 'Buttons', direction: 'horizontal', spacing: 6, children: [button('Edit cells', 'edit'), button('+ Row', 'addRow'), button('− Row', 'removeRow'), button('+ Column', 'addColumn'), button('− Column', 'removeColumn')] },
      ],
    };
  },
  handlers: {
    edit: async (state) => {
      const now = await current(state);
      await editTexts('Edit the table', now.cells.flatMap((row, r) => row.map((cell, c) => ({ name: cellName(r, c), label: `Row ${r + 1}, column ${c + 1}`, value: cell }))), now.cells[0].length);
      return now;
    },
    addRow: change((cells) => (cells.length < MAX_ROWS ? [...cells, cells[0].map(() => '')] : cells)),
    removeRow: change((cells) => (cells.length > 1 ? cells.slice(0, -1) : cells)),
    addColumn: change((cells) => (cells[0].length < MAX_COLUMNS ? cells.map((row) => [...row, '']) : cells)),
    removeColumn: change((cells) => (cells[0].length > 1 ? cells.map((row) => row.slice(0, -1)) : cells)),
  },
});
