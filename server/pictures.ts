/**
 * Profile pictures.
 *
 * Someone with an account may have one picture, shown wherever their avatar
 * is. The app makes it small and square (src/ui/collab/ProfilePicture.tsx);
 * the server checks that it is a small PNG, JPEG or WebP by its bytes,
 * whatever the request said it was, and keeps it in `<data>/pictures/`, which
 * a backup copies with the other files.
 *
 * A picture is addressed by a random key, new for each one, and never by
 * whose it is: the address says nothing about who has an account, only people
 * who are shown the person are given it, and it can be cached for good.
 *
 * Routes:
 * - PUT    /api/me/picture (the bytes)   -> User; 400 for anything but a small picture, 413 over 256 KB
 * - DELETE /api/me/picture               -> User
 * - GET    /api/pictures/:key            -> the picture (anyone who has its address)
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { ApiKit, Ctx } from './api.ts';
import { RateLimiter } from './auth.ts';
import { KB, looksLike, readBody, type Route } from './http.ts';
import type { Store, UserRow } from './store.ts';

export const MAX_PICTURE_BYTES = 256 * KB;
/** The longest side a picture may have, in pixels: a small file can unpack to an enormous one. */
export const MAX_PICTURE_SIDE = 1024;

const TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as const;
type Extension = keyof typeof TYPES;
const KEY = /^[A-Za-z0-9_-]{24}\.(png|jpg|webp)$/;

/** What kind of picture bytes are, and its size in pixels; null for anything else. */
export function pictureOf(bytes: Buffer): { extension: Extension; width: number; height: number } | null {
  const extension = (Object.keys(TYPES) as Extension[]).find((name) => looksLike(TYPES[name], bytes));
  if (!extension) return null;
  try {
    const size = extension === 'png' ? pngSize(bytes) : extension === 'jpg' ? jpegSize(bytes) : webpSize(bytes);
    return size && size.width > 0 && size.height > 0 ? { extension, ...size } : null;
  } catch {
    // Cut off before its size.
    return null;
  }
}

type Size = { width: number; height: number };

function pngSize(bytes: Buffer): Size | null {
  return bytes.toString('latin1', 12, 16) === 'IHDR' ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) } : null;
}

function jpegSize(bytes: Buffer): Size | null {
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes.readUInt8(at + 1);
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // The frame header (SOF0 to SOF15, but for the tables numbered among them).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

function webpSize(bytes: Buffer): Size | null {
  const kind = bytes.toString('latin1', 12, 16);
  if (kind === 'VP8X') return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  if (kind === 'VP8 ') return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  if (kind === 'VP8L') {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return null;
}

function pathOf(store: Pick<Store, 'dataDir'>, key: string): string {
  return join(store.dataDir, 'pictures', key);
}

/** Removes a picture's file; nothing happens without one. */
export function removePicture(store: Pick<Store, 'dataDir'>, key: string | null | undefined): void {
  if (key && KEY.test(key)) rmSync(pathOf(store, key), { force: true });
}

export function pictureRoutes(kit: ApiKit): Route<Ctx>[] {
  const { route, store, hub, HttpError, HANDLED, requireUser } = kit;
  const uploads = new RateLimiter(30, 60 * 60 * 1000);

  /** Gives an account another picture (or none), drops the old one, and shows it to everyone in a file with them. */
  function change(userId: string, key: string | null): UserRow {
    const before = store.userById(userId);
    store.run(`UPDATE users SET picture = ? WHERE id = ?`, key, userId);
    removePicture(store, before?.picture);
    const user = store.userById(userId);
    if (!user) {
      // The account was deleted while the picture was on its way.
      removePicture(store, key);
      throw new HttpError(401, 'Sign in first');
    }
    hub.renamePerson(user);
    return user;
  }

  return [
    route('PUT', '/api/me/picture', async (ctx) => {
      const user = requireUser(ctx);
      if (!uploads.allowed(user.id)) throw new HttpError(429, 'Too many pictures: try again later');
      uploads.hit(user.id);
      const bytes = await readBody(ctx.req, MAX_PICTURE_BYTES);
      const picture = bytes.length > MAX_PICTURE_BYTES ? null : pictureOf(bytes);
      if (!picture) throw new HttpError(400, 'A profile picture must be a PNG, JPEG or WebP picture');
      if (Math.max(picture.width, picture.height) > MAX_PICTURE_SIDE) throw new HttpError(400, 'The profile picture is too large');
      const key = `${randomBytes(18).toString('base64url')}.${picture.extension}`;
      const path = pathOf(store, key);
      mkdirSync(join(store.dataDir, 'pictures'), { recursive: true });
      // Written beside its place first and then renamed, so a reader never sees half a file.
      writeFileSync(`${path}.part`, bytes);
      renameSync(`${path}.part`, path);
      return store.userDto(change(user.id, key));
    }),

    route('DELETE', '/api/me/picture', (ctx) => store.userDto(change(requireUser(ctx).id, null))),

    route('GET', '/api/pictures/:key', (ctx, params) => {
      const key = params.key as string;
      let bytes: Buffer | null = null;
      try {
        if (KEY.test(key)) bytes = readFileSync(pathOf(store, key));
      } catch {
        // Replaced or removed.
      }
      if (!bytes) throw new HttpError(404, 'There is no such picture');
      ctx.res.writeHead(200, {
        'Content-Type': TYPES[key.slice(key.lastIndexOf('.') + 1) as Extension],
        'Content-Length': bytes.length,
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        // Whatever was uploaded, it never runs as a page on this site.
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      ctx.res.end(bytes);
      return HANDLED;
    }),
  ];
}
