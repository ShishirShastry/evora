/**
 * A STUN answerer (RFC 8489), as much of it as calls need: a device asks
 * which address it is seen at, and is told. With it two people behind
 * ordinary home routers can connect without anyone else's server. It is on
 * only when its UDP port is set (EVORA_STUN_PORT).
 *
 * It keeps nothing and says nothing the sender does not send from. An answer
 * is hardly longer than its question (32 bytes to 20), and an address gets
 * only so many a second, so it is of no use for flooding somebody else.
 */
import { createSocket, type Socket } from 'node:dgram';

const MAGIC = 0x2112a442;
const BINDING_REQUEST = 0x0001;
const BINDING_SUCCESS = 0x0101;
const XOR_MAPPED_ADDRESS = 0x0020;
const HEADER = 20;

export const ANSWERS_PER_SECOND = 50;
const ANSWERS_PER_SECOND_ALL = 5000;

/** The 16 bytes of an IPv6 address, or the 4 of an IPv4 one (also when written as an IPv6 address). */
function addressBytes(address: string): Buffer | null {
  const plain = address.replace(/%.*$/, '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(plain)) return Buffer.from(plain.split('.').map(Number));
  if (!plain.includes(':') || plain.includes('.')) return null;
  const [head = '', tail] = plain.split('::');
  const groups = (text: string): number[] => (text ? text.split(':').map((group) => parseInt(group, 16)) : []);
  const first = groups(head);
  const last = tail === undefined ? [] : groups(tail);
  const all = [...first, ...Array<number>(Math.max(0, 8 - first.length - last.length)).fill(0), ...last];
  if (all.length !== 8 || all.some((group) => !(group >= 0 && group <= 0xffff))) return null;
  const out = Buffer.alloc(16);
  all.forEach((group, i) => out.writeUInt16BE(group, i * 2));
  return out;
}

/** The answer to a binding request from this address, or null for anything else. */
export function stunAnswer(request: Buffer, address: string, port: number): Buffer | null {
  if (request.length < HEADER || request.length > 1500 || request.readUInt16BE(0) !== BINDING_REQUEST || request.readUInt32BE(4) !== MAGIC) return null;
  if (request.readUInt16BE(2) !== request.length - HEADER) return null;
  const ip = addressBytes(address);
  if (!ip) return null;
  const answer = Buffer.alloc(HEADER + 8 + ip.length);
  answer.writeUInt16BE(BINDING_SUCCESS, 0);
  answer.writeUInt16BE(8 + ip.length, 2);
  request.copy(answer, 4, 4, HEADER);
  answer.writeUInt16BE(XOR_MAPPED_ADDRESS, 20);
  answer.writeUInt16BE(4 + ip.length, 22);
  answer.writeUInt8(ip.length === 4 ? 1 : 2, 25);
  answer.writeUInt16BE(port ^ (MAGIC >>> 16), 26);
  // Hidden with the magic number, and for IPv6 the request's ID after it, since some routers rewrite addresses they see.
  for (let i = 0; i < ip.length; i++) answer.writeUInt8((ip[i] as number) ^ (request[4 + i] as number), 28 + i);
  return answer;
}

export interface StunServer {
  port: number;
  close(): Promise<void>;
}

function bind(type: 'udp4' | 'udp6', port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createSocket({ type });
    socket.once('error', (error) => {
      socket.close();
      reject(error);
    });
    socket.bind(port, () => {
      socket.removeAllListeners('error');
      resolve(socket);
    });
  });
}

/** Listens on every address of this machine (0 for any free port): a proxy in front of the web server does not pass UDP on. */
export async function startStun(port: number): Promise<StunServer> {
  const socket = await bind('udp6', port).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE' || error.code === 'EACCES') throw error;
    return bind('udp4', port);
  });
  let counts = new Map<string, number>();
  let all = 0;
  let second = 0;
  socket.on('message', (message, from) => {
    const now = Math.floor(Date.now() / 1000);
    if (now !== second) {
      second = now;
      counts = new Map();
      all = 0;
    }
    const count = (counts.get(from.address) ?? 0) + 1;
    if (count > ANSWERS_PER_SECOND || ++all > ANSWERS_PER_SECOND_ALL) return;
    counts.set(from.address, count);
    const answer = stunAnswer(message, from.address, from.port);
    if (answer) socket.send(answer, from.port, from.address, () => undefined);
  });
  // A message that could not be sent must not end the server.
  socket.on('error', () => undefined);
  return { port: socket.address().port, close: () => new Promise((resolve) => socket.close(() => resolve())) };
}
