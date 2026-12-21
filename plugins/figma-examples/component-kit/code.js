// Builds a button component set (Size × Style) with a text property, and places instances of it.
(async () => {
  await figma.loadFontAsync({ family: 'Inter', style: 'Medium' });

  function makeButton(size, style) {
    const button = figma.createComponent();
    button.name = `Size=${size}, Style=${style}`;
    button.layoutMode = 'HORIZONTAL';
    button.primaryAxisSizingMode = 'AUTO';
    button.counterAxisSizingMode = 'AUTO';
    button.primaryAxisAlignItems = 'CENTER';
    button.counterAxisAlignItems = 'CENTER';
    const pad = size === 'Large' ? 16 : 8;
    button.paddingLeft = button.paddingRight = pad * 2;
    button.paddingTop = button.paddingBottom = pad;
    button.cornerRadius = 6;
    button.fills = [figma.util.solidPaint(style === 'Primary' ? '#0D99FF' : '#FFFFFF')];
    if (style !== 'Primary') button.strokes = [figma.util.solidPaint('#D0D0D6')];

    const label = figma.createText();
    label.fontName = { family: 'Inter', style: 'Medium' };
    label.characters = 'Button';
    label.fontSize = size === 'Large' ? 16 : 12;
    label.fills = [figma.util.solidPaint(style === 'Primary' ? '#FFFFFF' : '#18181C')];
    button.appendChild(label);
    label.setPluginData('role', 'label');
    return button;
  }

  const variants = [];
  for (const size of ['Small', 'Large']) for (const style of ['Primary', 'Secondary']) variants.push(makeButton(size, style));
  const set = figma.combineAsVariants(variants, figma.currentPage);
  set.name = 'Button';
  const labelKey = set.addComponentProperty('Label', 'TEXT', 'Button');
  for (const variant of set.children) {
    const label = variant.findOne((node) => node.type === 'TEXT' && node.getPluginData('role') === 'label');
    label.componentPropertyReferences = { characters: labelKey };
  }

  const primary = set.findChild((node) => node.name === 'Size=Large, Style=Primary');
  const instance = primary.createInstance();
  instance.x = set.x;
  instance.y = set.y + set.height + 40;
  instance.setProperties({ [labelKey]: 'Save', Style: 'Secondary' });

  const copy = instance.clone();
  copy.x = instance.x + 160;

  const labels = figma.currentPage.findAllWithCriteria({ types: ['TEXT'], pluginData: { keys: ['role'] } });
  figma.root.setPluginData('button-kit', JSON.stringify({ variants: set.children.length, labels: labels.length, by: figma.currentUser ? figma.currentUser.name : null }));
  figma.closePlugin(`Made ${set.children.length} variants`);
})().catch((error) => figma.closePlugin(`Failed: ${error.message}`));
