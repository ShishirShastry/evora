// A sample codegen plugin: Dev Mode's Inspect lists "React (JSX, sample plugin)"
// and "HTML (sample plugin)" beside its own languages. When one is chosen,
// Evora calls the "generate" callback with the selected layer (its
// properties, its CSS and the layers in it) and shows the sections it returns.

const LENGTH = /(-?\d*\.?\d+)px/g;

// Pixels as the chosen unit: px, or rem of the scale factor.
function units(value) {
  const prefs = evora.codegen.preferences;
  if (prefs.unit !== 'SCALED') return value;
  return value.replace(LENGTH, (_, n) => `${Math.round((Number(n) / prefs.scaleFactor) * 1000) / 1000}rem`);
}

function camel(name) {
  return name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function className(node) {
  const base = node.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return base || node.type.toLowerCase();
}

function escape(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/{/g, '&#123;').replace(/}/g, '&#125;');
}

function cssBlock(node, out) {
  const lines = Object.entries(node.css).map(([key, value]) => `  ${key}: ${units(value)};`);
  out.push(`.${className(node)} {\n${lines.join('\n')}\n}`);
  node.childNodes.forEach((child) => cssBlock(child, out));
}

function jsx(node, depth, inline) {
  const pad = '  '.repeat(depth);
  const tag = node.type === 'TEXT' ? 'p' : 'div';
  const style = Object.entries(node.css).map(([key, value]) => `${camel(key)}: ${JSON.stringify(units(value))}`);
  const attrs = inline ? (style.length ? ` style={{ ${style.join(', ')} }}` : '') : ` className="${className(node)}"`;
  if (node.type === 'TEXT') return `${pad}<${tag}${attrs}>${escape(node.characters || '')}</${tag}>`;
  if (node.childNodes.length === 0) return `${pad}<${tag}${attrs} />`;
  return [`${pad}<${tag}${attrs}>`, ...node.childNodes.map((child) => jsx(child, depth + 1, inline)), `${pad}</${tag}>`].join('\n');
}

function html(node, depth) {
  const pad = '  '.repeat(depth);
  const tag = node.type === 'TEXT' ? 'p' : 'div';
  const open = `${pad}<${tag} class="${className(node)}">`;
  if (node.type === 'TEXT') return `${open}${escape(node.characters || '')}</${tag}>`;
  if (node.childNodes.length === 0) return `${open}</${tag}>`;
  return [open, ...node.childNodes.map((child) => html(child, depth + 1)), `${pad}</${tag}>`].join('\n');
}

function component(name) {
  const words = name.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  const joined = words.map((w) => w[0].toUpperCase() + w.slice(1)).join('');
  return /^[A-Z]/.test(joined) ? joined : `Layer${joined}`;
}

evora.codegen.on('generate', ({ node, language }) => {
  const css = [];
  cssBlock(node, css);
  if (language === 'html') {
    return [
      { title: 'HTML', language: 'HTML', code: html(node, 0) },
      { title: 'CSS', language: 'CSS', code: css.join('\n\n') },
    ];
  }
  const inline = evora.codegen.preferences.customSettings.styling !== 'classes';
  const body = jsx(node, 2, inline);
  const code = `export function ${component(node.name)}() {\n  return (\n${body}\n  );\n}`;
  const sections = [{ title: 'Component', language: 'TYPESCRIPT', code }];
  if (!inline) sections.push({ title: 'Stylesheet', language: 'CSS', code: css.join('\n\n') });
  return sections;
});
