/**
 * The desktop app's preload: gives the app's pages `window.evoraDesktop`
 * (the contract is src/persistence/desktopContract.ts) and nothing else. It
 * runs sandboxed, with context isolation, so it cannot load other files: the
 * channel names are written out here and checked against the contract's by
 * the type checker.
 */
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type { CHANNELS as Channels, EvoraDesktop } from '../src/persistence/desktopContract.js';

const CHANNELS = {
  info: 'evora:info',
  openDialog: 'evora:open-dialog',
  readPath: 'evora:read-path',
  openDropped: 'evora:open-dropped',
  save: 'evora:save',
  linkFor: 'evora:link-for',
  linkByPath: 'evora:link-by-path',
  setLink: 'evora:set-link',
  removeLink: 'evora:remove-link',
  writeRecovery: 'evora:write-recovery',
  clearRecovery: 'evora:clear-recovery',
  docState: 'evora:doc-state',
  nativeEdit: 'evora:native-edit',
  mcpRequest: 'evora:mcp-request',
  mcpReply: 'evora:mcp-reply',
  settings: 'evora:settings',
  setSettings: 'evora:set-settings',
  checkServer: 'evora:check-server',
  hostStatus: 'evora:host-status',
  startHost: 'evora:start-host',
  stopHost: 'evora:stop-host',
  checkUpdates: 'evora:check-updates',
  installUpdate: 'evora:install-update',
  openExternal: 'evora:open-external',
  startGoogle: 'evora:start-google',
  fontCacheGet: 'evora:font-cache-get',
  fontCachePut: 'evora:font-cache-put',
  googleReturn: 'evora:google-return',
  openFile: 'evora:open-file',
  menu: 'evora:menu',
  prepareClose: 'evora:prepare-close',
  prepareCloseDone: 'evora:prepare-close-done',
  recover: 'evora:recover',
  hostChanged: 'evora:host-changed',
  updateChanged: 'evora:update-changed',
  assistiveChanged: 'evora:assistive-changed',
} as const satisfies typeof Channels;

function listen<T>(channel: string, callback: (value: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, value: T): void => callback(value);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const bridge: EvoraDesktop = {
  info: () => ipcRenderer.invoke(CHANNELS.info),
  // Read here, in the renderer's own process (sandboxed preloads have these), for the memory limiter: no channel needed.
  memoryInfo: async () => {
    try {
      const info = await process.getProcessMemoryInfo();
      return { privateKB: info.private, systemTotalKB: process.getSystemMemoryInfo().total };
    } catch {
      return null;
    }
  },
  openDialog: () => ipcRenderer.invoke(CHANNELS.openDialog),
  readPath: (path) => ipcRenderer.invoke(CHANNELS.readPath, path),
  openDropped: async (file) => {
    // Only a File the person dropped has a path; one made by a page has none.
    const path = webUtils.getPathForFile(file);
    return path ? ipcRenderer.invoke(CHANNELS.openDropped, path) : null;
  },
  save: (request) => ipcRenderer.invoke(CHANNELS.save, request),
  linkFor: (fileId) => ipcRenderer.invoke(CHANNELS.linkFor, fileId),
  linkByPath: (path) => ipcRenderer.invoke(CHANNELS.linkByPath, path),
  setLink: (link) => ipcRenderer.invoke(CHANNELS.setLink, link),
  removeLink: (fileId) => ipcRenderer.invoke(CHANNELS.removeLink, fileId),
  writeRecovery: (entry) => ipcRenderer.invoke(CHANNELS.writeRecovery, entry),
  clearRecovery: (fileId) => ipcRenderer.invoke(CHANNELS.clearRecovery, fileId),
  setDocState: (state) => ipcRenderer.send(CHANNELS.docState, state),
  nativeEdit: (action) => ipcRenderer.send(CHANNELS.nativeEdit, action),
  settings: () => ipcRenderer.invoke(CHANNELS.settings),
  setSettings: (patch) => ipcRenderer.invoke(CHANNELS.setSettings, patch),
  checkServer: (origin) => ipcRenderer.invoke(CHANNELS.checkServer, origin),
  hostStatus: () => ipcRenderer.invoke(CHANNELS.hostStatus),
  startHost: (port) => ipcRenderer.invoke(CHANNELS.startHost, port),
  stopHost: () => ipcRenderer.invoke(CHANNELS.stopHost),
  checkForUpdates: () => ipcRenderer.invoke(CHANNELS.checkUpdates),
  installUpdate: () => ipcRenderer.send(CHANNELS.installUpdate),
  openExternal: (url) => ipcRenderer.send(CHANNELS.openExternal, url),
  startGoogleSignIn: (request) => ipcRenderer.invoke(CHANNELS.startGoogle, request),
  // "Continue with Google" came back (electron/auth.ts): the main process redeemed the ticket; the page keeps the session where it is.
  onGoogleReturn: (callback) => listen(CHANNELS.googleReturn, callback),
  onOpenFile: (callback) => listen(CHANNELS.openFile, callback),
  onMenu: (callback) => listen(CHANNELS.menu, callback),
  onPrepareClose: (callback) =>
    listen<{ requestId: number; action: Parameters<typeof callback>[0] }>(CHANNELS.prepareClose, ({ requestId, action }) => {
      void callback(action).then(
        (ok) => ipcRenderer.send(CHANNELS.prepareCloseDone, { requestId, ok }),
        () => ipcRenderer.send(CHANNELS.prepareCloseDone, { requestId, ok: action !== 'save' }),
      );
    }),
  fontCacheGet: (url) => ipcRenderer.invoke(CHANNELS.fontCacheGet, url),
  fontCachePut: (url, bytes) => ipcRenderer.invoke(CHANNELS.fontCachePut, url, bytes),
  onRecover: (callback) => listen(CHANNELS.recover, callback),
  onHostStatus: (callback) => listen(CHANNELS.hostChanged, callback),
  onAssistive: (callback) => listen(CHANNELS.assistiveChanged, callback),
  onUpdateStatus: (callback) => listen(CHANNELS.updateChanged, callback),
  // A call from Evora's MCP server (electron/mcpBridge.ts); the answer goes back to the main process.
  onMcpRequest: (callback) =>
    listen<{ requestId: number; method: string; params: Record<string, unknown> }>(CHANNELS.mcpRequest, ({ requestId, method, params }) => {
      void callback({ method, params }).then(
        (result) => ipcRenderer.send(CHANNELS.mcpReply, { requestId, ok: true, result }),
        (error: unknown) =>
          ipcRenderer.send(CHANNELS.mcpReply, {
            requestId,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
            conflict: error instanceof Error && error.name === 'McpConflict',
          }),
      );
    }),
};

contextBridge.exposeInMainWorld('evoraDesktop', bridge);

