import { currentAuth, type Auth } from './account';
import { linkOrigin } from './endpoint';
import {
  API_BASE,
  type AuthProviders,
  type AuthResult,
  type DocInfo,
  type GuestResult,
  type LinkAccess,
  type Member,
  type Notification, type NotifyLevel, type NotifySetting,
  type PendingInvite,
  type Register,
  type Role,
  type StoredRegister,
  type Thread,
  type User,
  type UserRef,
  type Workspace,
} from './protocol';
import { translateMessage } from '../i18n/translate';

/**
 * A typed client for every endpoint of the collaboration server's HTTP API
 * (the list is in `protocol.ts`). Each request carries the signed-in
 * account's session (`Authorization: Bearer …`) or, for someone without an
 * account, their guest token (`X-Evora-Guest`). A failed request throws an
 * `ApiError` with the server's own message.
 */

export class ApiError extends Error {
  /** The HTTP status, or 0 when the server could not be reached at all. */
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export interface ApiOptions {
  /** The fetch to use; the browser's own by default. */
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  /** Where the API is; `/api` on the page's own origin by default. */
  base?: string;
  /** The credentials to send, asked for on every request; the account and guest kept on this device by default. */
  auth?: () => Auth;
}

export interface MembersResult {
  members: Member[];
  pending: PendingInvite[];
}

export interface InviteInfo {
  workspace: { id: string; name: string };
  role: Role;
  from: UserRef;
}

export interface Asset {
  mimeType: string;
  bytes: ArrayBuffer;
}

/** A branch of a shared file, as listed with its main file. */
export interface FileBranch {
  /** The branch's own document ID: it opens at `#/doc/<id>` like any shared file. */
  id: string;
  name: string;
  updatedAt: string;
  createdBy: UserRef;
  /** The role of the person asking on the branch. */
  role: Role;
}

/**
 * What every file list on the server says about branches. A branch is not
 * listed as a file of its own while its main file exists: its main file's
 * entry carries it in `branches` (open branches only, the ones the person can
 * open, newest first). GET /documents/:id/branches still lists every branch.
 *
 * The server always sends both fields; they are optional here so that an
 * answer from a server before them (and the app's test fixtures) still fit:
 * read a missing `mainId` as null and missing `branches` as none.
 */
export interface BranchFields {
  /** For a branch (met in an answer about one file, or listed because its main file was deleted), its main file's ID; null otherwise. */
  mainId?: string | null;
  /** A main file's open branches; empty for a branch and for a file without any. */
  branches?: FileBranch[];
}

/** A document in a list (a workspace's documents, shared with me). */
export type ListedDocument = DocInfo & BranchFields;

const id = (value: string): string => encodeURIComponent(value);

export function createApi(options: ApiOptions = {}) {
  const base = options.base ?? API_BASE;
  const auth = options.auth ?? currentAuth;
  // The browser's fetch must be called as a method of the window, so it is looked up on each call.
  const send = (input: string, init: RequestInit): Promise<Response> => (options.fetch ? options.fetch(input, init) : globalThis.fetch(input, init));

  function headersFor(extra: Record<string, string> = {}): Record<string, string> {
    const headers: Record<string, string> = { ...extra };
    const { token, guestToken } = auth();
    if (token) headers.Authorization = `Bearer ${token}`;
    else if (guestToken) headers['X-Evora-Guest'] = guestToken;
    return headers;
  }

  async function raw(method: string, path: string, init: { body?: BodyInit; contentType?: string } = {}): Promise<Response> {
    let response: Response;
    try {
      response = await send(`${base}${path}`, {
        method,
        headers: headersFor(init.contentType ? { 'Content-Type': init.contentType } : {}),
        body: init.body,
      });
    } catch {
      throw new ApiError('The collaboration server could not be reached. Check that it is running and that you are online.', 0);
    }
    if (!response.ok) {
      let message = `The collaboration server answered with an error (${response.status}).`;
      try {
        const data = (await response.json()) as { error?: unknown };
        if (typeof data.error === 'string' && data.error) message = data.error;
      } catch {
        // Not JSON: the status says what there is to say.
      }
      throw new ApiError(translateMessage(message), response.status);
    }
    return response;
  }

  async function json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await raw(method, path, body === undefined ? {} : { body: JSON.stringify(body), contentType: 'application/json' });
    const text = await response.text();
    if (!text) return {} as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ApiError('The collaboration server sent an answer that could not be read.', response.status);
    }
  }

  return {
    // ------------------------------------------------------------ accounts
    /** Creates an account (free, with no limits). A pending invite for that address is taken up. */
    signup: (email: string, name: string, password: string) => json<AuthResult>('POST', '/auth/signup', { email, name, password }),
    login: (email: string, password: string) => json<AuthResult>('POST', '/auth/login', { email, password }),
    logout: () => json<Record<string, never>>('POST', '/auth/logout'),
    /** An identity for someone without an account who opened a shared link. */
    createGuest: (name: string) => json<GuestResult>('POST', '/guests', { name }),
    me: () => json<{ user: User; workspaces: Workspace[] }>('GET', '/me'),
    setPicture: async (bytes: Uint8Array, contentType: string): Promise<User> => (await raw('PUT', '/me/picture', { body: bytes as BodyInit, contentType })).json() as Promise<User>,
    removePicture: () => json<User>('DELETE', '/me/picture'),
    updateMe: (changes: { name?: string; password?: string; color?: string }) => json<User>('PATCH', '/me', changes),
    /** A new password, which ends every other session; `current` is empty for an account made with Google that has none yet. */
    changePassword: (current: string, password: string) => json<User>('PATCH', '/me', { password, currentPassword: current }),
    /** Ends every session of the account, this one too. */
    logoutEverywhere: () => json<Record<string, never>>('POST', '/auth/logout-all'),
    /** What deleting the account would delete, and the workspaces that need another owner first. */
    accountDeletion: () => json<{ workspaces: { id: string; name: string; files: number }[]; blocked: { id: string; name: string }[]; password: boolean }>('GET', '/me/deletion'),
    deleteAccount: (password: string) => json<Record<string, never>>('DELETE', '/me', { password }),
    /** Asks for a link that sets a new password; answered the same whether or not there is such an account. */
    forgotPassword: (email: string) => json<{ sent: true }>('POST', '/auth/forgot-password', { email }),
    resetPassword: (token: string, password: string) => json<{ email: string }>('POST', '/auth/reset-password', { token, password }),
    /** The other ways of signing in the server offers (Google, when it is set up there). */
    authProviders: () => json<AuthProviders>('GET', '/auth/providers'),
    /** Trades the one-time ticket from coming back from Google for a session. */
    redeemGoogle: (ticket: string) => json<AuthResult>('POST', '/auth/google/redeem', { ticket }),

    // ------------------------------------------------------------ workspaces
    listWorkspaces: () => json<Workspace[]>('GET', '/workspaces'),
    createWorkspace: (name: string) => json<Workspace>('POST', '/workspaces', { name }),
    renameWorkspace: (workspaceId: string, name: string) => json<Workspace>('PATCH', `/workspaces/${id(workspaceId)}`, { name }),
    deleteWorkspace: (workspaceId: string) => json<Record<string, never>>('DELETE', `/workspaces/${id(workspaceId)}`),
    workspaceMembers: (workspaceId: string) => json<MembersResult>('GET', `/workspaces/${id(workspaceId)}/members`),
    addWorkspaceMember: (workspaceId: string, email: string, role: Role) => json<MembersResult>('POST', `/workspaces/${id(workspaceId)}/members`, { email, role }),
    setWorkspaceMemberRole: (workspaceId: string, userId: string, role: Role) =>
      json<MembersResult>('PATCH', `/workspaces/${id(workspaceId)}/members/${id(userId)}`, { role }),
    /** Removes a member, or with one's own ID leaves the workspace. */
    removeWorkspaceMember: (workspaceId: string, userId: string) => json<Record<string, never>>('DELETE', `/workspaces/${id(workspaceId)}/members/${id(userId)}`),
    /** Makes an invite link (`#/invite/<token>`) that gives whoever follows it this role. */
    createInviteLink: (workspaceId: string, role: Role, options: { expiresInDays?: number | null; replace?: boolean } = {}) =>
      json<{ token: string; expiresAt?: string | null }>('POST', `/workspaces/${id(workspaceId)}/invites`, { role, ...options }),
    /** The workspace's invite links that work now (their addresses are not kept). */
    inviteLinks: (workspaceId: string) => json<{ role: Role; createdAt: string; expiresAt: string | null }[]>('GET', `/workspaces/${id(workspaceId)}/invites`),
    /** Ends every invite link of the workspace. */
    endInviteLinks: (workspaceId: string) => json<Record<string, never>>('DELETE', `/workspaces/${id(workspaceId)}/invites`),
    getInvite: (token: string) => json<InviteInfo>('GET', `/invites/${id(token)}`),
    acceptInvite: (token: string) => json<Workspace>('POST', `/invites/${id(token)}/accept`),
    /** A workspace's documents, branches listed with their main file. */
    workspaceDocuments: (workspaceId: string) => json<ListedDocument[]>('GET', `/workspaces/${id(workspaceId)}/documents`),
    /** Documents shared with me directly, outside my workspaces; branches listed with their main file. */
    sharedDocuments: () => json<ListedDocument[]>('GET', '/shared'),

    // ------------------------------------------------------------ documents
    /** Creates a shared document, with `registers` as its starting content (e.g. a file from this device). */
    createDocument: (workspaceId: string, name: string, registers?: Register[]) =>
      json<DocInfo>('POST', '/documents', registers ? { workspaceId, name, registers } : { workspaceId, name }),
    getDocument: (docId: string) => json<DocInfo>('GET', `/documents/${id(docId)}`),
    updateDocument: (docId: string, changes: { name?: string; linkAccess?: LinkAccess }) => json<DocInfo>('PATCH', `/documents/${id(docId)}`, changes),
    /**
     * Deletes a document: it goes to its workspace's trash (the same as `filesApi.trashFile`), from where it can be
     * restored or deleted for good. Opening it meanwhile fails with status 410, "This file is in the trash".
     */
    deleteDocument: (docId: string) => json<Record<string, never>>('DELETE', `/documents/${id(docId)}`),
    documentMembers: (docId: string) => json<MembersResult>('GET', `/documents/${id(docId)}/members`),
    addDocumentMember: (docId: string, email: string, role: Role) => json<MembersResult>('POST', `/documents/${id(docId)}/members`, { email, role }),
    setDocumentMemberRole: (docId: string, userId: string, role: Role) => json<MembersResult>('PATCH', `/documents/${id(docId)}/members/${id(userId)}`, { role }),
    removeDocumentMember: (docId: string, userId: string) => json<Record<string, never>>('DELETE', `/documents/${id(docId)}/members/${id(userId)}`),
    /** The whole document as registers, with the server's sequence number. */
    documentRegisters: (docId: string) => json<{ seq: number; registers: StoredRegister[] }>('GET', `/documents/${id(docId)}/registers`),
    /** Uploads the bytes of an image the document uses, under their hash. */
    putAsset: async (docId: string, hash: string, bytes: ArrayBuffer | Uint8Array, mimeType: string): Promise<void> => {
      await raw('PUT', `/documents/${id(docId)}/assets/${id(hash)}`, { body: bytes as BodyInit, contentType: mimeType });
    },
    getAsset: async (docId: string, hash: string): Promise<Asset> => {
      const response = await raw('GET', `/documents/${id(docId)}/assets/${id(hash)}`);
      return { mimeType: response.headers.get('Content-Type') ?? 'application/octet-stream', bytes: await response.arrayBuffer() };
    },

    // ------------------------------------------------------------ comments
    /** `start`: the frame a prototype link names, for someone who may open only the prototype. */
    listThreads: (docId: string, start?: string) => json<Thread[]>('GET', `/documents/${id(docId)}/threads${start ? `?start=${id(start)}` : ''}`),
    /** Starts a thread with its first comment, pinned at a place on a page (or on a layer). */
    createThread: (docId: string, pin: { pageId: string; x: number; y: number; nodeId: string | null; width?: number; height?: number }, body: string, start?: string) =>
      json<Thread>('POST', `/documents/${id(docId)}/threads${start ? `?start=${id(start)}` : ''}`, { ...pin, body }),
    reply: (threadId: string, body: string) => json<Thread>('POST', `/threads/${id(threadId)}/comments`, { body }),
    updateThread: (threadId: string, changes: { resolved?: boolean; x?: number; y?: number; nodeId?: string | null; width?: number; height?: number }) => json<Thread>('PATCH', `/threads/${id(threadId)}`, changes),
    /** Adds an emoji reaction to a comment, or takes it away when this person already reacted with it. */
    react: (commentId: string, emoji: string) => json<Thread>('POST', `/comments/${id(commentId)}/reactions`, { emoji }),
    /** When this person last read each thread of a document: thread ID → time. */
    threadReads: (docId: string) => json<Record<string, string>>('GET', `/documents/${id(docId)}/reads`),
    markThreadRead: (threadId: string, read: boolean) => json<Record<string, never>>(read ? 'POST' : 'DELETE', `/threads/${id(threadId)}/read`),
    deleteThread: (threadId: string) => json<Record<string, never>>('DELETE', `/threads/${id(threadId)}`),
    editComment: (commentId: string, body: string) => json<Thread>('PATCH', `/comments/${id(commentId)}`, { body }),
    /** Deletes a comment; answers with the thread, or with nothing when it was the thread's last comment. */
    deleteComment: async (commentId: string): Promise<Thread | null> => {
      const result = await json<Thread | Record<string, never>>('DELETE', `/comments/${id(commentId)}`);
      return 'id' in result ? (result as Thread) : null;
    },

    // ------------------------------------------------------------ notifications
    notifications: () => json<Notification[]>('GET', '/notifications'),
    /** What this person is told of a file's comments, in the app and by email. */
    notifySetting: (docId: string) => json<NotifySetting>('GET', `/documents/${id(docId)}/notify`),
    setNotifyLevel: (docId: string, level: NotifyLevel) => json<NotifySetting>('PUT', `/documents/${id(docId)}/notify`, { level }),
    markNotificationsRead: (ids: string[]) => json<Record<string, never>>('POST', '/notifications/read', { ids }),

    health: () => json<{ ok: true; version: string; uptime: number; db: 'ok' }>('GET', '/health'),

    /** Any JSON route under the API, with the same credentials and errors: for parts with routes of their own (src/collab/sharing.ts). */
    request: <T>(method: string, path: string, body?: unknown) => json<T>(method, path, body),
    /** The same with bytes as the body (src/collab/sites.ts). */
    upload: async <T>(method: string, path: string, bytes: Uint8Array, contentType: string): Promise<T> => (await raw(method, path, { body: bytes as BodyInit, contentType })).json() as Promise<T>,
  };
}

export type EvoraApi = ReturnType<typeof createApi>;

/** The client the application uses: the page's own origin, with the identity kept on this device. */
export const api: EvoraApi = createApi();

/** A link that opens a shared document, to copy and send. */
export function documentLink(docId: string, origin: string = linkOrigin()): string {
  return `${origin}#/doc/${docId}`;
}

/** A link that invites whoever follows it into a workspace. */
export function inviteLink(token: string, origin: string = linkOrigin()): string {
  return `${origin}#/invite/${token}`;
}

/**
 * Where the window goes to sign in or up with Google: the server sends it on
 * to Google, and Google back to `origin` (the app's own address).
 */
export function googleStartUrl(origin: string, mode: 'login' | 'signup', invite?: string | null, base: string = API_BASE): string {
  const query = new URLSearchParams({ origin, mode });
  if (invite) query.set('invite', invite);
  return `${base}/auth/google/start?${query.toString()}`;
}

/** The message to show for something that failed. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}
