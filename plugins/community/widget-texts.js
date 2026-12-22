// Shared by the widgets whose words can be changed. A click on "Edit" opens a
// window with their texts; what is saved there is written into the widget's
// text layers, and read back from them before the widget draws itself again.
let edited = null;

/** The frame of the widget that was clicked: a click selects it. */
async function clickedWidget() {
  let [at] = await evora.getSelection();
  while (at && !at.widget) at = at.parentId ? await evora.getNode(at.parentId) : null;
  return at && at.widget && at.widget.pluginId === evora.pluginId ? at.id : null;
}

/** What the widget's texts say now, by layer name. */
async function typed() {
  const id = await clickedWidget();
  if (!id) return {};
  return Object.fromEntries((await evora.findAll({ within: id, type: 'TEXT' })).map((text) => [text.name, text.characters]));
}

/** Opens the window with these fields: [{ name, label, value }], in this many columns. */
async function editTexts(title, fields, columns = 1) {
  edited = await clickedWidget();
  if (!edited) return;
  const rows = Math.ceil(fields.length / columns);
  await evora.showUI({ title, width: columns === 1 ? 300 : Math.min(760, 24 + columns * 128), height: Math.min(460, 64 + rows * (columns === 1 ? 54 : 36)) });
  await evora.ui.postMessage({ type: 'fields', fields, columns });
}

evora.on('message', async (message) => {
  if (message.type === 'save' && edited) {
    const id = edited;
    const layers = (await evora.getNode(id)) ? await evora.findAll({ within: id, type: 'TEXT' }) : [];
    await evora.batch(async () => {
      for (const layer of layers) {
        const value = message.values[layer.name];
        if (value !== undefined && value !== layer.characters) await evora.setProperties(layer.id, { characters: value });
      }
    });
  }
  // The widget starts again at its next click: until then it need not be running.
  await evora.closePlugin();
});
