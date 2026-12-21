// A plugin written for Figma's Plugin API, unchanged: it runs in Figma and in Evora.
async function makeGrid() {
  await figma.loadFontAsync({ family: 'Inter', style: 'Regular' });
  await figma.loadFontAsync({ family: 'Inter', style: 'Bold' });

  const grid = figma.createFrame();
  grid.name = 'Card grid';
  grid.layoutMode = 'HORIZONTAL';
  grid.layoutWrap = 'WRAP';
  grid.itemSpacing = 16;
  grid.counterAxisSpacing = 16;
  grid.paddingLeft = grid.paddingRight = grid.paddingTop = grid.paddingBottom = 24;
  // resize() fixes both sizes of an Auto Layout frame (as in Figma), so the height is set to hug after it.
  grid.resize(3 * 160 + 2 * 16 + 48, 100);
  grid.primaryAxisSizingMode = 'FIXED';
  grid.counterAxisSizingMode = 'AUTO';
  grid.fills = [figma.util.solidPaint('#F5F5F7')];
  grid.cornerRadius = 12;

  const colors = ['#FF5A5F', '#0D99FF', '#14AE5C', '#FFCD29', '#9747FF', '#1E1E1E'];
  colors.forEach((hex, i) => {
    const card = figma.createFrame();
    card.name = `Card ${i + 1}`;
    card.layoutMode = 'VERTICAL';
    card.itemSpacing = 8;
    card.paddingLeft = card.paddingRight = card.paddingTop = card.paddingBottom = 12;
    card.resize(160, 120);
    card.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
    card.strokes = [{ type: 'SOLID', color: figma.util.rgb('#E2E2E7') }];
    card.strokeWeight = 1;
    card.cornerRadius = 8;
    card.effects = [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0, a: 0.08 }, offset: { x: 0, y: 2 }, radius: 6, spread: 0, visible: true, blendMode: 'NORMAL' }];

    const swatch = figma.createRectangle();
    swatch.resize(136, 48);
    swatch.cornerRadius = 4;
    swatch.fills = [figma.util.solidPaint(hex)];
    card.appendChild(swatch);
    swatch.layoutAlign = 'STRETCH';

    const title = figma.createText();
    title.fontName = { family: 'Inter', style: 'Bold' };
    title.characters = hex;
    title.fontSize = 14;
    card.appendChild(title);

    const caption = figma.createText();
    caption.characters = `Colour ${i + 1}`;
    caption.fills = [figma.util.solidPaint('#66666F')];
    card.appendChild(caption);

    grid.appendChild(card);
  });

  grid.x = figma.viewport.center.x - grid.width / 2;
  grid.y = figma.viewport.center.y;
  grid.setRelaunchData({ grid: 'Make another grid of cards' });
  figma.currentPage.selection = [grid];
  figma.viewport.scrollAndZoomIntoView([grid]);
  figma.closePlugin(`Made ${grid.children.length} cards`);
}

function tidyRow() {
  const selection = figma.currentPage.selection.slice().sort((a, b) => a.x - b.x);
  if (selection.length < 2) {
    figma.notify('Select two or more layers', { error: true });
    figma.closePlugin();
    return;
  }
  let x = selection[0].x;
  const y = selection[0].y;
  for (const node of selection) {
    node.x = x;
    node.y = y;
    x += node.width + 24;
  }
  figma.closePlugin(`Tidied ${selection.length} layers`);
}

if (figma.command === 'row') tidyRow();
else makeGrid();
