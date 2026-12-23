import type { EvoraApi } from './api';
import { configuredServerOrigin } from './endpoint';
import type { UserRef } from './protocol';

/** The website a shared file has published on the collaboration server (server/sites.ts): one per file. */
export interface PublishedSite {
  name: string;
  title: string;
  publishedAt: string;
  publishedBy: UserRef | null;
  size: number;
  files: number;
}

/** The domain chosen for a website (server/site-domains.ts), and the TXT record that proves whose it is. */
export interface SiteDomain {
  domain: string;
  verified: boolean;
  record: { name: string; value: string };
}

export interface SiteStatus {
  enabled: boolean;
  site: PublishedSite | null;
  /** Whether websites can have domains of their own on this server. */
  domains?: boolean;
  domain?: SiteDomain | null;
}

const path = (docId: string): string => `/documents/${encodeURIComponent(docId)}/site`;

export function sitesApi(api: EvoraApi) {
  return {
    /** The file's website, and whether the server publishes websites at all. */
    get: (docId: string) => api.request<SiteStatus>('GET', path(docId)),
    /** Publishes a website, a ZIP archive of its files, in place of the one before. */
    publish: (docId: string, name: string, title: string, archive: Uint8Array) =>
      api.upload<PublishedSite>('PUT', `${path(docId)}?${new URLSearchParams({ name, title }).toString()}`, archive, 'application/zip'),
    chooseDomain: (docId: string, domain: string) => api.request<SiteDomain>('PUT', `${path(docId)}/domain`, { domain }),
    checkDomain: (docId: string) => api.request<SiteDomain>('POST', `${path(docId)}/domain/check`),
    dropDomain: (docId: string) => api.request<Record<string, never>>('DELETE', `${path(docId)}/domain`),
    takeDown: (docId: string) => api.request<Record<string, never>>('DELETE', path(docId)),
  };
}

/** Where a published website is: on the collaboration server, which in a browser is the page's own origin. */
export function siteUrl(name: string, origin: string = configuredServerOrigin() ?? location.origin): string {
  return `${origin}/site/${name}/`;
}

/** Text as a website's address on the server: 3 to 48 small letters, digits and hyphens. */
export function siteName(text: string): string {
  const name = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 48)
    .replace(/^-+|-+$/g, '');
  return name.length >= 3 ? name : name ? `${name}-site` : 'my-site';
}
