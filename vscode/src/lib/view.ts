/**
 * The Inspect view's page (a VS Code webview): the layer's properties as
 * Evora's Inspect shows them, the design tokens it uses, and its code in the
 * chosen language, with Insert, Copy and Open in Evora. Everything shown is
 * escaped; the page runs only its own script (a nonce) and talks to the
 * extension by messages.
 */
import { CODE_TARGET_LABELS, CODE_TARGETS, type CodeTarget, type InspectData } from './inspect';

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Messages the page sends to the extension. */
export type ViewMessage = { type: 'insert' } | { type: 'copy' } | { type: 'open' } | { type: 'copyValue'; value: string } | { type: 'target'; target: CodeTarget } | { type: 'whole'; whole: boolean };

/** Checks a message from the page (it is from a webview: anything may come). */
export function readViewMessage(raw: unknown): ViewMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const message = raw as Record<string, unknown>;
  switch (message.type) {
    case 'insert':
    case 'copy':
    case 'open':
      return { type: message.type };
    case 'copyValue':
      return typeof message.value === 'string' ? { type: 'copyValue', value: message.value.slice(0, 10_000) } : null;
    case 'target':
      return (CODE_TARGETS as readonly unknown[]).includes(message.target) ? { type: 'target', target: message.target as CodeTarget } : null;
    case 'whole':
      return typeof message.whole === 'boolean' ? { type: 'whole', whole: message.whole } : null;
    default:
      return null;
  }
}

export interface InspectPage {
  data: InspectData;
  code: string;
  target: CodeTarget;
  whole: boolean;
  /** "Design.evora" or "Design (evora.example.com)". */
  fileLabel: string;
  canOpen: boolean;
  canInsert: boolean;
  nonce: string;
  cspSource: string;
}

export function inspectHtml(page: InspectPage): string {
  const { data } = page;
  const options = CODE_TARGETS.map((target) => `<option value="${target}"${target === page.target ? ' selected' : ''}>${escapeHtml(CODE_TARGET_LABELS[target])}</option>`).join('');
  const sections = data.sections
    .map(
      (section) => `<section><h2>${escapeHtml(section.title)}</h2><dl>${section.rows
        .map(
          (row) =>
            `<div class="row"><dt>${escapeHtml(row.label)}</dt><dd>${row.color ? `<span class="swatch" style="background:rgb(${Math.round(row.color.r * 255)},${Math.round(row.color.g * 255)},${Math.round(row.color.b * 255)})"></span>` : ''}<button class="value" data-copy="${escapeHtml(row.value)}" title="Copy">${escapeHtml(row.value)}</button>${row.token ? ` <button class="token" data-copy="${escapeHtml(row.token)}" title="Copy the token name">${escapeHtml(row.token)}</button>` : ''}</dd></div>`,
        )
        .join('')}</dl></section>`,
    )
    .join('');
  const tokens = data.tokens.length > 0 ? `<section><h2>Design tokens</h2><p>${data.tokens.map((token) => `<button class="token" data-copy="${escapeHtml(token)}">${escapeHtml(token)}</button>`).join(' ')}</p></section>` : '';
  const whole = data.canWhole ? `<label class="check"><input type="checkbox" id="whole"${page.whole ? ' checked' : ''}> With everything in it</label>` : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${page.cspSource} 'unsafe-inline'; script-src 'nonce-${page.nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(data.name)}</title>
<style>
body{font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground);padding:0 16px 24px}
h1{font-size:1.2em;margin:16px 0 2px}h2{font-size:.85em;text-transform:uppercase;letter-spacing:.04em;color:var(--vscode-descriptionForeground);margin:16px 0 6px}
.meta{color:var(--vscode-descriptionForeground);margin:0 0 8px}
dl{margin:0}.row{display:flex;gap:8px;padding:3px 0;border-bottom:1px solid var(--vscode-widget-border,transparent)}dt{width:110px;flex:none;color:var(--vscode-descriptionForeground)}dd{margin:0;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
button.value,button.token{border:0;background:none;color:inherit;font:inherit;padding:0;cursor:copy;text-align:left}button.value:hover{color:var(--vscode-textLink-foreground)}
button.token{background:var(--vscode-badge-background);color:var(--vscode-badge-foreground);border-radius:4px;padding:0 6px}
.swatch{width:12px;height:12px;border-radius:3px;border:1px solid var(--vscode-widget-border,#8884)}
.bar{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:8px 0}
select,button.action{font:inherit;color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground);border:0;border-radius:3px;padding:4px 8px}
button.primary{color:var(--vscode-button-foreground);background:var(--vscode-button-background)}
pre{background:var(--vscode-textCodeBlock-background);padding:10px;border-radius:4px;overflow:auto;font-family:var(--vscode-editor-font-family);font-size:var(--vscode-editor-font-size);white-space:pre}
</style></head>
<body>
<h1>${escapeHtml(data.name)}</h1>
<p class="meta">${escapeHtml(data.type.toLowerCase())} · ${Math.round(data.size.width)} × ${Math.round(data.size.height)} · ${escapeHtml(page.fileLabel)}</p>
<div class="bar">${page.canOpen ? '<button class="action" id="open">Open in Evora</button>' : ''}</div>
<section><h2>Code</h2>
<div class="bar"><select id="target" aria-label="Code language">${options}</select>${whole}</div>
<pre id="code" aria-label="${escapeHtml(CODE_TARGET_LABELS[page.target])} code">${escapeHtml(page.code)}</pre>
<div class="bar">${page.canInsert ? '<button class="action primary" id="insert">Insert at cursor</button>' : ''}<button class="action" id="copy">Copy</button></div>
</section>
${tokens}
${sections}
<script nonce="${page.nonce}">
const vscode = acquireVsCodeApi();
const on = (id, type, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(type, fn); };
on('insert', 'click', () => vscode.postMessage({ type: 'insert' }));
on('copy', 'click', () => vscode.postMessage({ type: 'copy' }));
on('open', 'click', () => vscode.postMessage({ type: 'open' }));
on('target', 'change', (e) => vscode.postMessage({ type: 'target', target: e.target.value }));
on('whole', 'change', (e) => vscode.postMessage({ type: 'whole', whole: e.target.checked }));
document.querySelectorAll('[data-copy]').forEach((el) => el.addEventListener('click', () => vscode.postMessage({ type: 'copyValue', value: el.getAttribute('data-copy') })));
</script>
</body></html>`;
}
