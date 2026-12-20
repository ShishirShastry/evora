import type { HtmlRect, HtmlSnapshot, HtmlSnapshotNode, HtmlTextRun } from '../../core/formats';

/**
 * A web page (a Framer site saved from the browser, or any HTML) laid out by
 * the browser and read back as a snapshot of boxes, text and pictures (the
 * core turns it into layers: `core/formats/framer/htmlRead.ts`). The page is
 * shown in a hidden frame that runs no scripts and loads nothing from the
 * network (a content security policy allows only the page's own styles and
 * the pictures and fonts that came with it).
 */

const STYLE_PROPERTIES = [
  'display', 'position', 'visibility', 'opacity', 'overflow', 'overflow-x', 'overflow-y', 'z-index', 'transform',
  'background-color', 'background-image', 'background-size',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius',
  'box-shadow', 'filter', 'backdrop-filter',
  'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'row-gap', 'column-gap',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform', 'text-decoration-line',
  'object-fit',
];
const TEXT_PROPERTIES = ['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-decoration-line', 'letter-spacing'];
const INLINE = new Set(['A', 'ABBR', 'B', 'BDI', 'BDO', 'BR', 'CITE', 'CODE', 'DATA', 'DFN', 'EM', 'I', 'KBD', 'MARK', 'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'VAR', 'WBR', 'LABEL', 'FONT']);
const SKIP = new Set(['SCRIPT', 'NOSCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'HEAD', 'TITLE', 'IFRAME', 'OBJECT', 'EMBED', 'VIDEO', 'AUDIO', 'CANVAS', 'SOURCE', 'TRACK']);

export interface PageFiles {
  html: string;
  /** Files beside the page, by their path in the archive ("assets/a.png"). */
  files: Map<string, Uint8Array>;
  /** The page's own path in the archive ("site/index.html"). */
  path: string;
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', css: 'text/css', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf' };

/** Resolves a reference from the page to a file of the archive; null for one on the web. */
export function resolveFile(files: Map<string, Uint8Array>, from: string, ref: string): { path: string; bytes: Uint8Array } | null {
  if (/^(https?:|data:|blob:|\/\/)/i.test(ref)) return null;
  let clean: string;
  try {
    clean = decodeURIComponent(ref.replace(/[?#].*$/, ''));
  } catch {
    clean = ref.replace(/[?#].*$/, '');
  }
  const base = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
  const parts = (clean.startsWith('/') ? clean.slice(1) : base + clean).split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (part === '..') out.pop();
    else if (part !== '.' && part !== '') out.push(part);
  }
  const path = out.join('/');
  const bytes = files.get(path) ?? [...files.entries()].find(([name]) => name.endsWith(`/${path}`) || path.endsWith(`/${name}`))?.[1];
  return bytes ? { path, bytes } : null;
}

/** The page of a ZIP archive: index.html if there is one, else the first HTML file. */
export function pageOfArchive(entries: { name: string; bytes: Uint8Array }[]): PageFiles | null {
  const files = new Map(entries.map((e) => [e.name.replace(/^\.\//, ''), e.bytes]));
  const pages = [...files.keys()].filter((name) => /\.html?$/i.test(name) && !name.startsWith('__MACOSX/')).sort((a, b) => a.split('/').length - b.split('/').length);
  const path = pages.find((name) => /(^|\/)index\.html?$/i.test(name)) ?? pages[0];
  if (!path) return null;
  return { html: new TextDecoder().decode(files.get(path) as Uint8Array), files, path };
}

/** The page's markup made safe to lay out: no scripts, no frames, no event handlers, files of the archive as blob addresses. */
function preparePage(page: PageFiles, urls: string[]): { html: string; sources: Map<string, string> } {
  const sources = new Map<string, string>();
  const parsed = new DOMParser().parseFromString(page.html, 'text/html');
  const blobFor = (ref: string): string | null => {
    const found = resolveFile(page.files, page.path, ref);
    if (!found) return null;
    const ext = found.path.split('.').pop()?.toLowerCase() ?? '';
    const url = URL.createObjectURL(new Blob([found.bytes as unknown as BlobPart], { type: MIME[ext] ?? 'application/octet-stream' }));
    urls.push(url);
    sources.set(url, found.path);
    return url;
  };
  const rewriteCss = (css: string, from: string): string =>
    css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (whole, _q: string, ref: string) => {
      const found = resolveFile(page.files, from, ref);
      if (!found) return whole;
      const ext = found.path.split('.').pop()?.toLowerCase() ?? '';
      const url = URL.createObjectURL(new Blob([found.bytes as unknown as BlobPart], { type: MIME[ext] ?? 'application/octet-stream' }));
      urls.push(url);
      sources.set(url, found.path);
      return `url("${url}")`;
    });
  for (const element of [...parsed.querySelectorAll('script, noscript, iframe, object, embed, base, meta[http-equiv], template')]) element.remove();
  for (const link of [...parsed.querySelectorAll('link')]) {
    const rel = (link.getAttribute('rel') ?? '').toLowerCase();
    const href = link.getAttribute('href') ?? '';
    const found = rel.includes('stylesheet') ? resolveFile(page.files, page.path, href) : null;
    if (found) {
      const style = parsed.createElement('style');
      style.textContent = rewriteCss(new TextDecoder().decode(found.bytes), found.path);
      link.replaceWith(style);
    } else link.remove();
  }
  for (const style of [...parsed.querySelectorAll('style')]) style.textContent = rewriteCss(style.textContent ?? '', page.path);
  for (const element of [...parsed.querySelectorAll('*')]) {
    for (const attribute of [...element.attributes]) {
      if (/^on/i.test(attribute.name) || (/^(href|xlink:href|action|formaction)$/i.test(attribute.name) && /^\s*javascript:/i.test(attribute.value))) element.removeAttribute(attribute.name);
    }
    const style = element.getAttribute('style');
    if (style && /url\(/.test(style)) element.setAttribute('style', rewriteCss(style, page.path));
    if (element.tagName === 'IMG' || element.tagName === 'image') {
      const src = element.getAttribute('src') ?? element.getAttribute('href') ?? '';
      element.setAttribute('data-evora-src', src);
      element.removeAttribute('srcset');
      element.removeAttribute('loading');
      const url = blobFor(src);
      if (url) element.setAttribute('src', url);
    }
  }
  for (const source of [...parsed.querySelectorAll('picture source')]) source.remove();
  const csp = parsed.createElement('meta');
  csp.setAttribute('http-equiv', 'Content-Security-Policy');
  csp.setAttribute('content', "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline' blob:; font-src data: blob:");
  parsed.head.prepend(csp);
  return { html: `<!DOCTYPE html>${parsed.documentElement.outerHTML}`, sources };
}

function styleOf(view: Window, element: Element, properties: readonly string[]): Record<string, string> {
  const computed = view.getComputedStyle(element);
  const out: Record<string, string> = {};
  for (const name of properties) out[name] = computed.getPropertyValue(name);
  return out;
}

const rectOf = (rect: DOMRect, scroll: { x: number; y: number }): HtmlRect => ({ x: rect.left + scroll.x, y: rect.top + scroll.y, width: rect.width, height: rect.height });

/** Whether an element shows only text (and inline parts): it becomes one text layer. */
function isTextOnly(element: Element): boolean {
  let text = false;
  for (const child of element.childNodes) {
    if (child.nodeType === 3) {
      if ((child.textContent ?? '').trim()) text = true;
    } else if (child.nodeType === 1) {
      const el = child as Element;
      if (!INLINE.has(el.tagName) || el.querySelector('img, svg, video, canvas, iframe')) return false;
      if ((el.textContent ?? '').trim()) text = true;
    }
  }
  return text;
}

/** The text of an element and its inline parts, with the styled stretches. */
function textOf(view: Window, element: Element, scroll: { x: number; y: number }): { content: string; rect: HtmlRect; runs: HtmlTextRun[] } {
  let content = '';
  const runs: HtmlTextRun[] = [];
  const walk = (node: Node, inside: Element | null): void => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const raw = (child.textContent ?? '').replace(/\s+/g, ' ');
        const text = content.endsWith(' ') || content.endsWith('\n') || content === '' ? raw.replace(/^ /, '') : raw;
        if (!text) continue;
        const start = content.length;
        content += text;
        if (inside && inside !== element) runs.push({ start, end: content.length, style: styleOf(view, inside, TEXT_PROPERTIES), href: inside.closest('a')?.getAttribute('href') ?? undefined });
      } else if (child.nodeType === 1) {
        const el = child as Element;
        if (el.tagName === 'BR') {
          content += '\n';
          continue;
        }
        walk(el, el);
      }
    }
  };
  walk(element, null);
  const range = element.ownerDocument.createRange();
  range.selectNodeContents(element);
  const rect = rectOf(range.getBoundingClientRect(), scroll);
  return { content: content.trim(), rect, runs };
}

function snapshotElement(view: Window, element: Element, scroll: { x: number; y: number }, sources: Map<string, string>, budget: { count: number }): HtmlSnapshotNode | null {
  if (SKIP.has(element.tagName.toUpperCase()) || ++budget.count > 30000) return null;
  const style = styleOf(view, element, STYLE_PROPERTIES);
  if (style.display === 'none') return null;
  const rect = rectOf(element.getBoundingClientRect(), scroll);
  const name = element.getAttribute('data-framer-name') ?? element.getAttribute('aria-label') ?? (element.id || undefined);
  const node: HtmlSnapshotNode = { tag: element.tagName.toUpperCase(), name: name ?? undefined, rect, style, children: [] };
  const tag = element.tagName.toUpperCase();
  if (tag === 'IMG') {
    const src = (element as HTMLImageElement).currentSrc || element.getAttribute('src') || '';
    node.image = sources.get(src) ?? element.getAttribute('data-evora-src') ?? src;
    return node;
  }
  if (tag === 'SVG') {
    const clone = element.cloneNode(true) as Element;
    clone.setAttribute('width', String(rect.width));
    clone.setAttribute('height', String(rect.height));
    if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    // currentColor, as the page set it.
    node.svg = clone.outerHTML.replace(/currentColor/g, style.color || '#000');
    return node;
  }
  if (style['background-image'] && style['background-image'] !== 'none') {
    style['background-image'] = style['background-image'].replace(/url\(\s*"?([^")]+)"?\s*\)/g, (whole, url: string) => (sources.has(url) ? `url("${sources.get(url)}")` : whole));
  }
  if (isTextOnly(element)) {
    node.text = textOf(view, element, scroll);
    return node;
  }
  for (const child of element.childNodes) {
    if (child.nodeType === 3) {
      const text = (child.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const range = element.ownerDocument.createRange();
      range.selectNodeContents(child);
      node.children.push({ tag: '#text', rect: rectOf(range.getBoundingClientRect(), scroll), style: { ...style, 'background-color': 'transparent', 'background-image': 'none', 'box-shadow': 'none', 'border-top-width': '0px', 'border-right-width': '0px', 'border-bottom-width': '0px', 'border-left-width': '0px', display: 'inline' }, text: { content: text, rect: rectOf(range.getBoundingClientRect(), scroll), runs: [] }, children: [] });
    } else if (child.nodeType === 1) {
      const made = snapshotElement(view, child as Element, scroll, sources, budget);
      if (made) node.children.push(made);
    }
  }
  return node;
}

/** Lays a page out at a width in a hidden, script-free frame and reads what it shows. Runs in a browser only. */
export async function snapshotPage(page: PageFiles, width = 1440, timeoutMs = 15000): Promise<HtmlSnapshot> {
  const urls: string[] = [];
  const { html, sources } = preparePage(page, urls);
  const frame = document.createElement('iframe');
  // No "allow-scripts": the page's own code never runs. Same origin only so its layout can be read.
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;height:900px;border:0;visibility:hidden;pointer-events:none;`;
  try {
    const loaded = new Promise<void>((resolve) => {
      frame.onload = () => resolve();
      setTimeout(resolve, timeoutMs);
    });
    frame.srcdoc = html;
    document.body.appendChild(frame);
    await loaded;
    const doc = frame.contentDocument;
    const view = frame.contentWindow;
    if (!doc || !view || !doc.body) throw new Error('The page could not be laid out.');
    await Promise.race([doc.fonts?.ready ?? Promise.resolve(), new Promise((resolve) => setTimeout(resolve, 3000))]);
    const images = [...doc.images].filter((image) => !image.complete);
    await Promise.race([Promise.all(images.map((image) => new Promise((resolve) => ((image.onload = resolve), (image.onerror = resolve))))), new Promise((resolve) => setTimeout(resolve, 5000))]);
    const scroll = { x: view.scrollX, y: view.scrollY };
    const root = snapshotElement(view, doc.body, scroll, sources, { count: 0 }) ?? { tag: 'BODY', rect: { x: 0, y: 0, width, height: 900 }, style: {}, children: [] };
    // The page's own background is often on <html>.
    if (!root.style['background-color'] || /rgba\(0, 0, 0, 0\)|transparent/.test(root.style['background-color'])) root.style['background-color'] = view.getComputedStyle(doc.documentElement).getPropertyValue('background-color');
    const height = Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight, 1);
    return { title: doc.title, width, height, root: { ...root, rect: { x: 0, y: 0, width, height } } };
  } finally {
    frame.remove();
    for (const url of urls) URL.revokeObjectURL(url);
  }
}
