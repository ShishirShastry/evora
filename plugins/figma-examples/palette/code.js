// Turns a list of colours into a variable collection (light and dark), paint styles and swatches bound to the variables.
figma.showUI(__html__, { width: 280, height: 220, themeColors: true });

figma.clientStorage.getAsync('last').then((last) => {
  figma.ui.postMessage({ type: 'last', colors: last || [] });
});

figma.on('selectionchange', () => {
  figma.ui.postMessage({ type: 'selection', count: figma.currentPage.selection.length });
});

figma.ui.onmessage = async (message) => {
  if (message.type === 'cancel') {
    figma.closePlugin();
    return;
  }
  if (message.type !== 'create') return;
  const colors = message.colors;
  await figma.clientStorage.setAsync('last', colors);

  const collection = figma.variables.createVariableCollection('Palette');
  const light = collection.modes[0].modeId;
  collection.renameMode(light, 'Light');
  const dark = collection.addMode('Dark');

  const row = figma.createFrame();
  row.name = 'Palette';
  row.layoutMode = 'HORIZONTAL';
  row.itemSpacing = 8;
  row.primaryAxisSizingMode = 'AUTO';
  row.counterAxisSizingMode = 'AUTO';
  row.fills = [];

  colors.forEach((hex, i) => {
    const rgb = figma.util.rgb(hex);
    const variable = figma.variables.createVariable(`palette/color-${i + 1}`, collection, 'COLOR');
    variable.setValueForMode(light, { ...rgb, a: 1 });
    variable.setValueForMode(dark, { r: 1 - rgb.r, g: 1 - rgb.g, b: 1 - rgb.b, a: 1 });
    variable.scopes = ['ALL_FILLS'];

    const style = figma.createPaintStyle();
    style.name = `Palette/Color ${i + 1}`;
    style.paints = [figma.variables.setBoundVariableForPaint(figma.util.solidPaint(hex), 'color', variable)];

    const swatch = figma.createEllipse();
    swatch.name = hex;
    swatch.resize(40, 40);
    swatch.fills = [figma.variables.setBoundVariableForPaint(figma.util.solidPaint(hex), 'color', variable)];
    row.appendChild(swatch);
  });

  row.setExplicitVariableModeForCollection(collection, dark);
  figma.currentPage.selection = [row];
  figma.ui.postMessage({ type: 'done', count: colors.length });
  figma.closePlugin(`Made ${colors.length} colour variables`);
};
