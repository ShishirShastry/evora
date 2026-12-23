/**
 * Serving a built Evora (`npm run build` makes `dist/`) from the same server,
 * so one process is a whole self-hosted Evora: the files as they are, and
 * index.html for any other path (the app finds its way from the address).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { securityHeaders } from './http.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.pdf': 'application/pdf',
  '.webmanifest': 'application/manifest+json',
};

/**
 * The Content-Security-Policy of the served app, for `host` (the Host the
 * page was asked for, so that its WebSocket at /ws on the same host is
 * allowed).
 *
 * - Scripts: the app's own files. `'unsafe-inline'` is there for plugins: a
 *   plugin runs in a sandboxed `srcdoc` frame (src/plugins/runtime.ts), and a
 *   `srcdoc` document inherits this policy, so without it the plugin's inline
 *   scripts could not run. The app itself has no inline script and renders
 *   text only through React (no `dangerouslySetInnerHTML`). No `eval`.
 * - Network: only this server (`connect-src 'self'` and its WebSocket).
 *   Plugin frames add their own `connect-src 'none'`, and a plugin frame that
 *   tries to navigate itself to another site (to carry data out) is stopped
 *   by `frame-src`, which allows only this site and local frames.
 * - Google Fonts (src/engine/text/googleFonts.ts): exactly
 *   https://fonts.googleapis.com (the CSS API) and https://fonts.gstatic.com
 *   (the font files), for styles, fonts and fetching; nothing broader.
 * - The Community's public list (src/ui/community/publicList.ts): exactly
 *   https://raw.githubusercontent.com, for fetching and its cover pictures;
 *   not at all when the owner turned the list off (EVORA_PUBLIC_LIST).
 * - Never framed by another site (`frame-ancestors 'none'`), no plugins
 *   (`object-src 'none'`), no `<base>` elsewhere, forms only to this site.
 */
/** The two Google Fonts hosts the app may reach. */
export const GOOGLE_FONTS_ORIGINS = 'https://fonts.googleapis.com https://fonts.gstatic.com';

/** The host of the Community's public list. */
export const PUBLIC_LIST_ORIGIN = 'https://raw.githubusercontent.com';

export function appCsp(host: string | undefined, frameAncestors = "'none'", publicList = true): string {
  const list = publicList ? ` ${PUBLIC_LIST_ORIGIN}` : '';
  const safeHost = host && /^[A-Za-z0-9.\-:[\]]+$/.test(host) ? host : null;
  const sockets = safeHost ? ` ws://${safeHost} wss://${safeHost}` : '';
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    `style-src 'self' 'unsafe-inline' ${GOOGLE_FONTS_ORIGINS}`,
    `img-src 'self' data: blob:${list}`,
    `font-src 'self' data: ${GOOGLE_FONTS_ORIGINS}`,
    "media-src 'self' data: blob:",
    `connect-src 'self'${sockets} ${GOOGLE_FONTS_ORIGINS}${list}`,
    "worker-src 'self' blob:",
    "frame-src 'self' blob: data:",
    "child-src 'self' blob: data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
  ].join('; ');
}

function fileAt(path: string): { size: number } | null {
  try {
    const stats = statSync(path);
    return stats.isFile() ? { size: stats.size } : null;
  } catch {
    return null;
  }
}

/**
 * Answers a request for the built app from `root`. `frameAncestors` is for an
 * embed (`/embed/<id>`, server/sharing.ts): the sites that may show it in a
 * frame, as the file's embed setting allows; never framed otherwise.
 * `publicList` is whether the app may reach the Community's public list.
 */
export function serveStatic(root: string, req: IncomingMessage, res: ServerResponse, frameAncestors?: string, publicList = true): void {
  securityHeaders(req, res);
  res.setHeader('Content-Security-Policy', appCsp(req.headers.host, frameAncestors, publicList));
  // Audio calls: the app itself, not the frames in it (code layers, plugins), nor the app framed by another site.
  if (frameAncestors === undefined) res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), speaker-selection=(self)');
  if (frameAncestors && frameAncestors !== "'none'") res.removeHeader('X-Frame-Options');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed');
    return;
  }
  const base = resolve(root);
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  } catch {
    pathname = '/';
  }
  let path = resolve(join(base, pathname));
  // Nothing outside the folder is ever served.
  if (path !== base && !path.startsWith(base + sep)) path = join(base, 'index.html');
  let file = fileAt(path);
  if (!file) {
    path = join(base, 'index.html');
    file = fileAt(path);
  }
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const isIndex = path === join(base, 'index.html');
  // Vite names built files by their content, so those can be kept; index.html is asked for again each time.
  const hashed = path.startsWith(join(base, 'assets') + sep);
  res.writeHead(200, {
    'Content-Type': TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': file.size,
    'Cache-Control': isIndex ? 'no-cache' : hashed ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(path)
    .on('error', () => res.destroy())
    .pipe(res);
}
