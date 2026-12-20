/**
 * The bridge between Evora's MCP server (mcp/, an AI agent's tools) and the
 * running app, so what an agent designs appears in the open file at once, as
 * one step the person can undo.
 *
 * While the app runs it listens on 127.0.0.1 only, on a port the system
 * picks, and writes the port and a random secret to mcp-bridge.json in the
 * app's data folder, readable by this computer's user only. Every call must
 * carry the secret; calls from web pages are refused (they send an Origin
 * header, and could not know the secret anyway). The file goes when the app quits.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { join } from 'node:path';

export interface McpBridgeOptions {
  dataDir: string;
  version: string;
  /** Runs a call; throws an Error (named McpConflict for a stale revision) to fail it. */
  handle(method: string, params: Record<string, unknown>): Promise<unknown>;
}

const MAX_BODY = 200 * 1024 * 1024;

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('Too large.'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

export function bridgeFilePath(dataDir: string): string {
  return join(dataDir, 'mcp-bridge.json');
}

/** Starts the bridge. Returns a function that stops it and removes its file. */
export function startMcpBridge(options: McpBridgeOptions): Promise<() => void> {
  const token = randomBytes(32).toString('hex');
  const expected = Buffer.from(`Bearer ${token}`);
  const file = bridgeFilePath(options.dataDir);

  const server: Server = createServer((request, response) => {
    const reply = (status: number, body: unknown): void => {
      response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(JSON.stringify(body));
    };
    const host = (request.headers.host ?? '').replace(/:\d+$/, '');
    const given = Buffer.from(String(request.headers.authorization ?? ''));
    if (request.method !== 'POST' || request.url !== '/rpc') return reply(404, { error: 'Not found.' });
    if (request.headers.origin !== undefined || (host !== '127.0.0.1' && host !== 'localhost')) return reply(403, { error: 'Not allowed.' });
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return reply(401, { error: 'Not allowed.' });
    void readBody(request)
      .then(async (text) => {
        const { method, params } = JSON.parse(text) as { method?: unknown; params?: unknown };
        if (typeof method !== 'string') return reply(400, { error: 'No method.' });
        const p = typeof params === 'object' && params !== null ? (params as Record<string, unknown>) : {};
        try {
          reply(200, { result: await options.handle(method, p) });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          reply(200, { error: message, conflict: error instanceof Error && error.name === 'McpConflict' });
        }
      })
      .catch(() => reply(400, { error: 'That request could not be read.' }));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      try {
        writeFileSync(file, JSON.stringify({ port, token, pid: process.pid, version: options.version }), { mode: 0o600 });
        chmodSync(file, 0o600);
      } catch {
        // Without its file no agent can find the bridge; the app works as before.
      }
      resolve(() => {
        server.close();
        try {
          rmSync(file, { force: true });
        } catch {
          // Already gone.
        }
      });
    });
  });
}
