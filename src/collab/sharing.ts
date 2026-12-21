import type { EvoraApi } from './api';
import type { DocInfo, Role } from './protocol';

/**
 * Sharing controls (server/sharing.ts): a file's link can open the prototype
 * only, need a password, expire, and be embedded by chosen sites; people ask
 * for access and owners answer; a file is handed to another owner; and viewers
 * can be kept from copying, exporting and Dev Mode. The client for those
 * routes, and the small pure helpers the Share dialog and the embed use.
 */

export type LinkScope = 'file' | 'prototype';
export type EmbedSetting = 'off' | 'any' | 'listed';
export type EmbedMode = 'file' | 'prototype';

export interface SharingSettings {
  linkScope: LinkScope;
  hasPassword: boolean;
  expiresAt: string | null;
  embed: EmbedSetting;
  embedOrigins: string[];
  restrictViewers: boolean;
}

export interface SharingInfo {
  scope: LinkScope;
  copyRestricted: boolean;
  canManage: boolean;
  settings: SharingSettings | null;
}

export interface LinkStatus {
  /** False when the file has no link anyone can open (or there is no such file): the rest is then empty. */
  available: boolean;
  passwordRequired: boolean;
  unlocked: boolean;
  expired: boolean;
  scope: LinkScope;
}

export interface AccessRequest {
  id: string;
  docId: string;
  user: { id: string; name: string; color: string; email?: string };
  role: Role;
  message: string;
  status: 'pending' | 'granted' | 'denied';
  createdAt: string;
}

/** What a change of the settings may send: a password of null takes it away, an expiry of null too. */
export interface SharingChanges {
  linkScope?: LinkScope;
  password?: string | null;
  expiresAt?: string | null;
  embed?: EmbedSetting;
  embedOrigins?: string[];
  restrictViewers?: boolean;
}

const id = (value: string): string => encodeURIComponent(value);

export function sharingApi(api: EvoraApi) {
  return {
    info: (docId: string) => api.request<SharingInfo>('GET', `/documents/${id(docId)}/sharing`),
    update: (docId: string, changes: SharingChanges) => api.request<SharingInfo>('PATCH', `/documents/${id(docId)}/sharing`, changes),
    linkStatus: (docId: string) => api.request<LinkStatus>('GET', `/documents/${id(docId)}/link`),
    unlock: (docId: string, password: string) => api.request<{ ok: true }>('POST', `/documents/${id(docId)}/unlock`, { password }),
    requestAccess: (docId: string, role: 'viewer' | 'editor', message: string) =>
      api.request<{ id: string; role: Role; status: 'pending' }>('POST', `/documents/${id(docId)}/access-requests`, { role, message }),
    accessRequests: (docId: string) => api.request<AccessRequest[]>('GET', `/documents/${id(docId)}/access-requests`),
    grant: (requestId: string, role?: Role) => api.request<AccessRequest>('POST', `/access-requests/${id(requestId)}/grant`, role ? { role } : {}),
    deny: (requestId: string) => api.request<AccessRequest>('POST', `/access-requests/${id(requestId)}/deny`, {}),
    transfer: (docId: string, userId: string) => api.request<DocInfo>('POST', `/documents/${id(docId)}/transfer`, { userId }),
    embedAllowed: (docId: string) => api.request<{ embed: boolean }>('GET', `/embed/${id(docId)}`),
  };
}

export type SharingApi = ReturnType<typeof sharingApi>;

/** The address of a file's embed: `/embed/<id>?mode=file|prototype` on the app's origin. */
export function embedUrl(origin: string, docId: string, mode: EmbedMode): string {
  return `${origin.replace(/\/+$/, '')}/embed/${encodeURIComponent(docId)}?mode=${mode}`;
}

/** The HTML to paste into a page: an iframe of the embed, as Figma's embed code is. */
export function embedCode(origin: string, docId: string, mode: EmbedMode, size: { width: number; height: number } = { width: 800, height: 450 }): string {
  return `<iframe style="border: 1px solid rgba(0, 0, 0, 0.1);" width="${size.width}" height="${size.height}" src="${embedUrl(origin, docId, mode)}" allowfullscreen></iframe>`;
}

/** Reads `/embed/<id>` and its `?mode=`; null for any other path. */
export function parseEmbedPath(pathname: string, search: string): { docId: string; mode: EmbedMode } | null {
  const match = /^\/embed\/([0-9A-Za-z_-]{1,64})\/?$/.exec(pathname);
  if (!match) return null;
  const mode = new URLSearchParams(search).get('mode') === 'file' ? 'file' : 'prototype';
  return { docId: match[1] as string, mode };
}

/** Origins typed one per line (or separated by commas or spaces), as the server takes them: no paths, no trailing slash. */
export function parseOrigins(text: string): { origins: string[]; invalid: string[] } {
  const origins: string[] = [];
  const invalid: string[] = [];
  for (const raw of text.split(/[\s,]+/)) {
    const value = raw.trim().replace(/\/+$/, '').toLowerCase();
    if (!value) continue;
    if (!/^https?:\/\/(?:[a-z0-9-]+\.)*[a-z0-9-]+(?::\d{1,5})?$/.test(value)) invalid.push(raw.trim());
    else if (!origins.includes(value)) origins.push(value);
  }
  return { origins, invalid };
}

/** A `datetime-local` field's value for an ISO time (local time), and back. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
