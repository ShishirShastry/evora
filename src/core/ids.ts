const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const ID_LENGTH = 16;
// Largest multiple of 62 that fits in a byte; bytes at or above it are rejected
// so every character is uniformly distributed.
const REJECT_FROM = 248;

/** Random bytes are asked for a good many at a time: opening a large file makes tens of thousands of IDs. */
const pool = new Uint8Array(4096);
let used = pool.length;

/** Creates a stable, globally unique ID for a document or node. */
export function createId(): string {
  let out = '';
  while (out.length < ID_LENGTH) {
    if (used === pool.length) {
      crypto.getRandomValues(pool);
      used = 0;
    }
    const byte = pool[used++] as number;
    if (byte < REJECT_FROM) out += ALPHABET[byte % 62];
  }
  return out;
}
