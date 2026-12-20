// The link to the running Evora desktop app. While it runs, the app listens
// on 127.0.0.1 only, on a port it picks, and writes the port and a secret to
// mcp-bridge.json in its data folder (readable by this computer's user
// only). Calls carry the secret, so nothing else on the computer, and nothing
// on the network, can use it. See electron/mcpBridge.ts.

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface BridgeInfo {
  port: number;
  token: string;
  pid: number;
  version: string;
}

/** Where the desktop app keeps its data, by operating system, under both names it may have. */
export function bridgeFiles(): string[] {
  if (process.env.EVORA_BRIDGE_FILE) return [process.env.EVORA_BRIDGE_FILE];
  const home = os.homedir();
  const bases =
    process.platform === 'win32'
      ? [process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming')]
      : process.platform === 'darwin'
        ? [path.join(home, 'Library', 'Application Support')]
        : [process.env.XDG_CONFIG_HOME ?? path.join(home, '.config')];
  const dirs = process.env.EVORA_USER_DATA ? [process.env.EVORA_USER_DATA] : bases.flatMap((base) => [path.join(base, 'Evora'), path.join(base, 'evora')]);
  return dirs.map((dir) => path.join(dir, 'mcp-bridge.json'));
}

export class AppUnavailable extends Error {}

/** Thrown when the open document changed in the app between reading it and writing it back. */
export class AppConflict extends Error {}

export class AppLink {
  private info: BridgeInfo | null = null;

  constructor(private readonly files: string[] = bridgeFiles()) {}

  private async find(): Promise<BridgeInfo | null> {
    for (const file of this.files) {
      try {
        const info = JSON.parse(await fs.readFile(file, 'utf8')) as BridgeInfo;
        if (typeof info.port === 'number' && typeof info.token === 'string') return info;
      } catch {
        // Not there: the app is not running, or runs under the other name.
      }
    }
    return null;
  }

  /** Calls a method of the app. Throws AppUnavailable when the app is not running. */
  async call<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = 60000): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const info = this.info ?? (await this.find());
      if (!info) throw new AppUnavailable('The Evora app is not running.');
      let response: Response;
      try {
        response = await fetch(`http://127.0.0.1:${info.port}/rpc`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${info.token}` },
          body: JSON.stringify({ method, params }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        // A file left from a run that ended badly, or the app restarted with a new port: read it again once.
        this.info = null;
        if (attempt === 0) continue;
        throw new AppUnavailable('The Evora app is not running.');
      }
      if (response.status === 401) {
        this.info = null;
        if (attempt === 0) continue;
      }
      const body = (await response.json().catch(() => ({}))) as { result?: T; error?: string; conflict?: boolean };
      this.info = info;
      if (body.conflict) throw new AppConflict(body.error ?? 'The design changed in the app.');
      if (!response.ok || body.error !== undefined) throw new Error(body.error ?? `The Evora app answered ${response.status}.`);
      return body.result as T;
    }
    throw new AppUnavailable('The Evora app is not running.');
  }

  async running(): Promise<boolean> {
    try {
      await this.call('status', {}, 3000);
      return true;
    } catch {
      return false;
    }
  }
}

/** What the app says about its window. */
export interface AppStatus {
  /** Whether a design is open in the editor. */
  editor: boolean;
  fileId: string | null;
  name: string | null;
  /** The .evora file on disk it is linked to, if any. */
  path: string | null;
  pageId: string | null;
  selection: string[];
  version: string;
}

/** The open design as the app sends it. */
export interface AppDocument extends AppStatus {
  /** The design as .evora file text, images included. */
  text: string;
  /** Names this state of the document; a commit must name the state it started from. */
  revision: number;
}
