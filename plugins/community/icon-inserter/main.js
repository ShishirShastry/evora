// Icon inserter: a searchable set of icons, put on the canvas as vectors with
// strokes that can still be changed. The icons are Lucide's (ISC licence),
// some of them from Feather (MIT licence): see THIRD_PARTY_NOTICES.md.

evora.showUI({ width: 340, height: 440, title: 'Icon inserter' });

let placed = 0;

evora.on('message', async (message) => {
  if (message.type !== 'insert') return;
  const size = Math.min(512, Math.max(8, Number(message.size) || 24));
  const [selected] = await evora.getSelection();
  // Into the selected frame, or beside the selected layer; the ones after it in a row.
  const into = selected && selected.type === 'FRAME' && !selected.widget && (!selected.component || selected.component.kind === 'COMPONENT') && !selected.name.startsWith('Icon / ') ? selected : null;
  const at = into ? { parentId: into.id, x: (into.width - size) / 2, y: (into.height - size) / 2 } : selected ? { parentId: selected.parentId, x: selected.x + selected.width + 16, y: selected.y } : { x: (placed % 8) * (size + 16), y: Math.floor(placed / 8) * (size + 16) };
  // The size is given by the drawing's box, so its strokes grow and shrink with it, like the icon.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${message.colour}" stroke-width="${message.stroke}" stroke-linecap="round" stroke-linejoin="round">${message.body}</svg>`;
  await evora.batch(async () => {
    const icon = await evora.createNodeFromSvg(svg, { ...at, name: `Icon / ${message.name}` });
    for (const child of await evora.getChildren(icon.id)) await evora.setProperties(child.id, { constraints: { horizontal: 'SCALE', vertical: 'SCALE' } });
    if (!into) await evora.setSelection([icon.id]).catch(() => {});
  });
  placed++;
  evora.notify(`Added “${message.name}”.`);
});
