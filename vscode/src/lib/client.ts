/**
 * Talking to Evora: a self-hosted server's developer API (`docs/api.md`,
 * "Developer API"), with a personal access token, or the server the desktop
 * app hosts on this computer (File ▸ Collaboration… ▸ host a team server),
 * which is the same API on localhost. No VS Code API here, so it is tested
 * on its own.
 */

export type ConnectionKind = 'server' | 'desktop';

export interface ConnectionSettings {
  kind: ConnectionKind;
  /** The server's address, for `server`. */
  serverUrl: string;
  /** The port the desktop app hosts its server on, for `desktop` (8787 unless changed in the app). */
  desktopPort: number;
}

export class EvoraApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'EvoraApiError';
  }
}

/** An address typed by a person, made into an origin with a path: https assumed, no trailing slash, no hash or query. */
export function normalizeServerUrl(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) throw new EvoraApiError('Set the address of your Evora server (evora.serverUrl).', 0);
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new EvoraApiError(`"${text}" is not a web address.`, 0);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new EvoraApiError('The Evora server’s address must start with https:// or http://.', 0);
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** Where the API is for a connection. */
export function baseUrl(settings: ConnectionSettings): string {
  if (settings.kind === 'desktop') {
    const port = Number.isInteger(settings.desktopPort) && settings.desktopPort > 0 && settings.desktopPort < 65536 ? settings.desktopPort : 8787;
    return `http://127.0.0.1:${port}`;
  }
  return normalizeServerUrl(settings.serverUrl);
}

/** Whether a token looks like an Evora personal access token. */
export function isAccessToken(text: string): boolean {
  return /^evp_[A-Za-z0-9_-]{20,}$/.test(text.trim());
}

export interface Me {
  id: string;
  name: string;
  email: string;
  scopes: string[];
}

export interface FileSummary {
  key: string;
  name: string;
  workspace: { id: string; name: string | null };
  role: string;
  lastModified: string;
  version: string;
}

/** `GET /api/v1/files/:key` as the server sends it. */
export interface ApiFile {
  name: string;
  role?: string;
  lastModified: string;
  version: string;
  document: { id: string; name: string; type: 'DOCUMENT'; children: ApiNode[] };
  styles?: Record<string, unknown>;
  variables?: Record<string, unknown>;
  variableCollections?: Record<string, unknown>;
  assets?: Record<string, unknown>;
  publication?: unknown;
}

export interface ApiNode {
  id: string;
  type: string;
  name: string;
  children?: ApiNode[];
  childCount?: number;
  [key: string]: unknown;
}

type Fetch = (input: string, init?: { headers?: Record<string, string>; method?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

/** What a failed answer means, in words a person can act on. */
export function explainStatus(status: number, body: string, base: string): string {
  let detail = '';
  try {
    const parsed = JSON.parse(body) as { error?: unknown };
    if (typeof parsed.error === 'string') detail = parsed.error;
  } catch {
    detail = '';
  }
  if (status === 401) return 'Evora did not accept the access token: make one in Evora (account menu ▸ Access tokens…) and run “Evora: Sign in”.';
  if (status === 403) return detail || 'Your Evora account cannot open this file.';
  if (status === 404) return detail || 'There is no such file on this Evora server.';
  if (status === 429) return 'Too many requests to the Evora server: try again in a minute.';
  if (status === 413) return detail || 'The file is too large to read in one request.';
  return `The Evora server at ${base} answered ${status}${detail ? `: ${detail}` : ''}.`;
}

export class EvoraClient {
  constructor(
    readonly base: string,
    private readonly token: string | null,
    private readonly fetchFn: Fetch = globalThis.fetch as unknown as Fetch,
  ) {}

  private async get<T>(path: string, auth = true): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (auth) {
      if (!this.token) throw new EvoraApiError('Not signed in to Evora: run “Evora: Sign in” with a personal access token.', 401);
      headers['X-Evora-Token'] = this.token;
    }
    let res: Awaited<ReturnType<Fetch>>;
    try {
      res = await this.fetchFn(`${this.base}${path}`, { headers });
    } catch (error) {
      throw new EvoraApiError(`Evora cannot be reached at ${this.base}${error instanceof Error && error.message ? ` (${error.message})` : ''}. Is the server (or the desktop app’s hosted server) running?`, 0);
    }
    if (!res.ok) throw new EvoraApiError(explainStatus(res.status, await res.text().catch(() => ''), this.base), res.status);
    return (await res.json()) as T;
  }

  /** Whether an Evora server answers at the address (no token needed). */
  async health(): Promise<boolean> {
    try {
      await this.get<unknown>('/api/health', false);
      return true;
    } catch {
      return false;
    }
  }

  me(): Promise<Me> {
    return this.get<Me>('/api/v1/me');
  }

  async files(): Promise<FileSummary[]> {
    return (await this.get<{ files: FileSummary[] }>('/api/v1/files')).files;
  }

  file(key: string): Promise<ApiFile> {
    return this.get<ApiFile>(`/api/v1/files/${encodeURIComponent(key)}`);
  }
}
