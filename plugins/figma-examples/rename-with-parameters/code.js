// A parameter-only command (Figma's quick actions): suggestions while the person types, then "run".
const PATTERNS = ['Item #', 'Card #', 'Section #', 'Layer #'];

figma.parameters.on('input', ({ key, query, result }) => {
  if (key === 'pattern') {
    result.setSuggestions(PATTERNS.filter((p) => p.toLowerCase().includes(query.toLowerCase())));
  } else if (key === 'start') {
    if (query && Number.isNaN(Number(query))) result.setError('Write a number');
    else result.setSuggestions(['1', '0', '10'].filter((s) => s.startsWith(query)));
  }
});

figma.on('run', ({ parameters }) => {
  const pattern = (parameters && parameters.pattern) || 'Item #';
  const start = parameters && parameters.start ? Number(parameters.start) : 1;
  const selection = figma.currentPage.selection;
  selection.forEach((node, i) => {
    node.name = pattern.replace('#', String(start + i));
  });
  figma.closePlugin(`Renamed ${selection.length} layers`);
});
