// Colour-blind preview: a picture of the selected layer, which the window
// shows as people with colour-vision deficiency see it.

evora.showUI({ width: 360, height: 400, title: 'Colour-blind preview' });

let shown = null;

async function show() {
  const [layer] = await evora.getSelection();
  if (!layer || layer.width < 1 || layer.height < 1) {
    shown = null;
    evora.ui.postMessage({ type: 'none' });
    return;
  }
  const { id, parentId, name, x, y, width, height } = layer;
  // At most 1600 pixels a side: enough to judge colours by, and quick.
  const scale = Math.min(2, 1600 / Math.max(width, height));
  const bytes = await evora.exportAsync(id, { format: 'PNG', scale });
  shown = { parentId, x, y, width, height };
  evora.ui.postMessage({ type: 'picture', name, bytes });
}

let waiting = null;
const later = () => {
  clearTimeout(waiting);
  waiting = setTimeout(() => show().catch((error) => evora.notify(error.message, { error: true })), 250);
};
evora.on('selectionchange', later);
evora.on('documentchange', later);
evora.on('message', async (message) => {
  if (message.type !== 'place' || !shown) return;
  const { parentId, x, y, width, height } = shown;
  const pictures = [];
  for (const { name, bytes } of message.pictures) pictures.push({ name, image: await evora.createImage(bytes) });
  await evora.batch(async () => {
    for (const [i, { name, image }] of pictures.entries()) {
      const left = x + (width + 40) * (i + 1);
      const at = await evora.createRectangle({ parentId, name, x: left, y, width, height, fills: [image.paint] });
      await evora.createText({ parentId, name: `${name}, label`, characters: name, x: left, y: at.y - 24, fontSize: 14, fontWeight: 500, fills: [{ type: 'SOLID', color: { r: 0.55, g: 0.55, b: 0.6 }, opacity: 1, visible: true }] });
    }
  });
  evora.notify(`Placed ${pictures.length} picture${pictures.length === 1 ? '' : 's'} beside the layer.`);
});
await show();
