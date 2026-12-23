import type { CodePropValue, DesignNode, LayerCode } from '../document/schema';
import { readComponent } from './reactLayer';

/**
 * Code layers: a rectangle that carries HTML, CSS and JavaScript of its own
 * (`RectangleNode.code`, optional). On the canvas it shows a picture of what
 * the code draws, kept as an ordinary image fill, so that everything that
 * draws or exports layers shows it. The code runs only when someone asks for
 * it, and only in a frame with `CODE_SANDBOX` holding what `codeDocument`
 * writes.
 *
 * The code may come from anyone: a shared file, a file from elsewhere. The
 * frame has an opaque origin (no `allow-same-origin`), so it cannot reach the
 * app, its storage or its session; its policy allows inline code, styles and
 * pictures given as data, and no network, frames, workers or forms. It is
 * told nothing about the document.
 */

/** The most characters of each part of a layer's code. */
export const CODE_MAX = 200_000;

export const CODE_SANDBOX = 'allow-scripts';

export const CODE_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";

const part = (value: unknown): string => (typeof value === 'string' ? value.slice(0, CODE_MAX) : '');

/** Code from untrusted data; undefined when there is none. */
export function layerCode(value: unknown): LayerCode | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { html, css, js, react } = value as Record<string, unknown>;
  return { html: part(html), css: part(css), js: part(js), ...(react === true ? { react } : {}) };
}

const checked = new WeakMap<object, LayerCode>();

/** The code of a layer, or null when it is not a code layer. The same object while the layer's code is the same. */
export function codeOf(node: DesignNode | undefined): LayerCode | null {
  const raw = node?.type === 'RECTANGLE' ? node.code : undefined;
  if (!raw || typeof raw !== 'object') return null;
  // What an instance overrides is not checked when a file is read, so it is here.
  let code = checked.get(raw);
  if (!code) {
    code = layerCode(raw);
    if (!code) return null;
    checked.set(raw, code);
  }
  return code;
}

export const sameCode = (a: LayerCode, b: LayerCode): boolean => a.html === b.html && a.css === b.css && a.js === b.js && a.react === b.react;

/** Text that is safe inside an inline script or style: its closing tag would end it early. */
const inside = (source: string): string => source.replace(/<\/(script|style)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

/** What a React layer needs besides its code. */
export interface ReactRun {
  /** The script of the app's own that has React in it (`src/ui/code/reactSandbox.ts`). The frame has no network, so it is written into it. */
  script: string;
  props: Readonly<Record<string, CodePropValue>>;
}

/** The document a code layer's frame holds. `helper` is a script of the app's own that runs before the layer's. */
export function codeDocument(code: LayerCode, helper = '', react?: ReactRun): string {
  if (code.react) return reactDocument(code, helper, react);
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${CODE_CSP}">`,
    '<style>body{margin:0;font:14px/1.5 system-ui,sans-serif}</style>',
    ...(helper ? [`<script>${inside(helper)}</script>`] : []),
    `<style>${inside(code.css)}</style>`,
    '</head><body>',
    code.html,
    `<script>${inside(code.js)}</script>`,
    '</body></html>',
  ].join('\n');
}

/** The document of a React layer: the component, made into JavaScript, with React before it. Without React it is empty. */
function reactDocument(code: LayerCode, helper: string, react: ReactRun | undefined): string {
  const { code: body, error } = readComponent(code.js);
  const start = [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${CODE_CSP}">`,
    '<style>body{margin:0;font:14px/1.5 system-ui,sans-serif}</style>',
    ...(helper ? [`<script>${inside(helper)}</script>`] : []),
    `<style>${inside(code.css)}</style>`,
    '</head><body>',
    ...(react && !error ? [`<script>${inside(react.script)}</script>`] : []),
    '',
  ].join('\n');
  if (error || !react) return `${start}</body></html>`;
  const lines = body.split('\n').length;
  // Errors tell lines of the page; the component starts on the one after `before`.
  const run = { props: react.props, before: start.split('\n').length, lines };
  const data = JSON.stringify(run).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `${start}<script>var __evoraRun = __evoraReact(${data});</script><script>__evoraRun(function (__evora) { "use strict";\n${inside(body)}\n});</script>\n</body></html>`;
}
