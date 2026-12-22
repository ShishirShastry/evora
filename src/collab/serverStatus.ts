import { ApiError } from './api';
import { API_BASE } from './protocol';

/**
 * Whether there is a collaboration server to work with: asked before a
 * person is shown a form that only a server can answer.
 *
 * - `ready`: one answers.
 * - `none`: none is set (the desktop app says 503), or this copy of the web
 *   version is served without one.
 * - `unreachable`: one is set in the desktop app, but it does not answer.
 */
export type ServerStatus = 'ready' | 'none' | 'unreachable';

export async function serverStatus(desktop: boolean, send: (url: string) => Promise<Response> = (url) => fetch(url)): Promise<ServerStatus> {
  try {
    const response = await send(`${API_BASE}/health`);
    const answer = (await response.json()) as { ok?: unknown };
    if (response.ok && answer.ok === true) return 'ready';
    return desktop && response.status !== 503 ? 'unreachable' : 'none';
  } catch {
    // No answer, or one that is not a server's (a web page, say).
    return desktop ? 'unreachable' : 'none';
  }
}

/** Whether a request failed because no server answered, not because the server refused it. */
export function serverGone(cause: unknown): boolean {
  return cause instanceof ApiError && [0, 502, 503, 504].includes(cause.status);
}
