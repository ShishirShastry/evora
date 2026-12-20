import type { ApiOptions } from './api';
import { createRequester } from './files';

/**
 * Personal access tokens for the server's developer API (the routes are listed
 * in `server/developer.ts`): made, listed and revoked by the signed-in
 * account. A token is shown once, when it is made; the server keeps only a hash.
 */

export type TokenScope = 'read' | 'write';

export interface AccessTokenInfo {
  id: string;
  name: string;
  scopes: TokenScope[];
  /** The token's last four characters, to tell tokens apart. */
  hint: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
}

export function createTokensApi(options: ApiOptions = {}) {
  const { json } = createRequester(options);
  return {
    list: () => json<AccessTokenInfo[]>('GET', '/me/tokens'),
    /** Makes a token; the answer holds the token itself, which is never shown again. */
    create: (name: string, scopes: TokenScope[], expiresInDays: number | null) => json<AccessTokenInfo & { token: string }>('POST', '/me/tokens', { name, scopes, expiresInDays }),
    revoke: (id: string) => json<Record<string, never>>('DELETE', `/me/tokens/${encodeURIComponent(id)}`),
  };
}

export type TokensApi = ReturnType<typeof createTokensApi>;

export const tokensApi: TokensApi = createTokensApi();
