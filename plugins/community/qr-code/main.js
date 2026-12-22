// QR code: works out a QR code (ISO/IEC 18004, byte mode, versions 1 to 40)
// here on the device and draws it as one vector.

evora.showUI({ width: 340, height: 440, title: 'QR code' });

// For each error correction level, by version from 1: the correction bytes of a block, and the number of blocks.
const CORRECTION = {
  L: [[7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30], [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25]],
  M: [[10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28], [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49]],
  Q: [[13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30], [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68]],
  H: [[17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30], [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]],
};
const LEVEL_BITS = { L: 1, M: 0, Q: 3, H: 2 };

// Arithmetic in GF(256) with the polynomial x^8 + x^4 + x^3 + x^2 + 1.
const EXP = [];
const LOG = [];
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x = x & 128 ? ((x << 1) ^ 0x11d) & 255 : x << 1;
}
const times = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

/** The Reed-Solomon correction bytes of a block. */
function correction(data, count) {
  let divisor = [1];
  for (let i = 0; i < count; i++) {
    const next = [...divisor, 0];
    divisor.forEach((term, at) => (next[at + 1] ^= times(term, EXP[i])));
    divisor = next;
  }
  const rest = Array(count).fill(0);
  for (const byte of data) {
    const factor = byte ^ rest.shift();
    rest.push(0);
    for (let i = 0; i < count; i++) rest[i] ^= times(divisor[i + 1], factor);
  }
  return rest;
}

/** Where the small alignment squares are centred, along one side. */
function alignment(version) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const out = [6];
  for (let at = version * 4 + 10; out.length < count; at -= step) out.splice(1, 0, at);
  return out;
}

/** How many bytes a version holds, data and correction together. */
function capacity(version) {
  let bits = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const count = Math.floor(version / 7) + 2;
    bits -= (25 * count - 10) * count - 55;
    if (version >= 7) bits -= 36;
  }
  return Math.floor(bits / 8);
}

const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];

/** How hard a drawing would be to read, by the standard's four rules. */
function penalty(dark) {
  const size = dark.length;
  let score = 0;
  let count = 0;
  for (const across of [true, false]) {
    for (let a = 0; a < size; a++) {
      let line = '';
      for (let b = 0; b < size; b++) line += (across ? dark[a][b] : dark[b][a]) ? '1' : '0';
      for (const run of line.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
      for (let at = 0; at <= size - 11; at++) {
        const part = line.slice(at, at + 11);
        if (part === '10111010000' || part === '00001011101') score += 40;
      }
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (dark[y][x]) count++;
      if (x && y && dark[y][x] === dark[y - 1][x] && dark[y][x] === dark[y][x - 1] && dark[y][x] === dark[y - 1][x - 1]) score += 3;
    }
  }
  return score + Math.floor(Math.abs((count / size / size) * 100 - 50) / 5) * 10;
}

/** The squares of the code for a text, as rows of true (dark) and false. Null when the text is too long. */
function qrCode(text, level) {
  // UTF-8, written out: the sandbox has no need of anything more.
  const bytes = [...unescape(encodeURIComponent(text))].map((c) => c.charCodeAt(0));
  const [perBlock, blockCounts] = CORRECTION[level];
  let version = 1;
  const room = (v) => capacity(v) - perBlock[v - 1] * blockCounts[v - 1];
  while (version <= 40 && 4 + (version < 10 ? 8 : 16) + bytes.length * 8 > room(version) * 8) version++;
  if (version > 40) return null;

  const bits = [];
  const put = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(4, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) put(byte, 8);
  const total = room(version) * 8;
  put(0, Math.min(4, total - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < total / 8; pad ^= 0xec ^ 0x11) data.push(pad);

  // Split into blocks, the first of them a byte shorter, and woven together.
  const blocks = blockCounts[version - 1];
  const extra = perBlock[version - 1];
  const all = capacity(version);
  const short = blocks - (all % blocks);
  const shortLength = Math.floor(all / blocks) - extra;
  const parts = [];
  for (let i = 0, at = 0; i < blocks; i++) {
    const part = data.slice(at, (at += shortLength + (i < short ? 0 : 1)));
    parts.push({ part, check: correction(part, extra) });
  }
  const woven = [];
  for (let i = 0; i <= shortLength; i++) for (const { part } of parts) if (i < part.length) woven.push(part[i]);
  for (let i = 0; i < extra; i++) for (const { check } of parts) woven.push(check[i]);

  const size = version * 4 + 17;
  const dark = Array.from({ length: size }, () => Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => Array(size).fill(false));
  const set = (x, y, on) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    dark[y][x] = !!on;
    fixed[y][x] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
      }
    }
  }
  const places = alignment(version);
  places.forEach((cx, i) =>
    places.forEach((cy, j) => {
      const last = places.length - 1;
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }),
  );
  const format = (mask) => {
    const value = (LEVEL_BITS[level] << 3) | mask;
    let rest = value;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const code = ((value << 10) | rest) ^ 0x5412;
    const bit = (i) => (code >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  format(0);
  if (version >= 7) {
    let rest = version;
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
    const code = (version << 12) | rest;
    for (let i = 0; i < 18; i++) {
      const [a, b] = [size - 11 + (i % 3), Math.floor(i / 3)];
      set(a, b, (code >>> i) & 1);
      set(b, a, (code >>> i) & 1);
    }
  }
  // The data runs up and down the code in columns two wide, from the right.
  let at = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      for (const x of [right, right - 1]) {
        const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
        if (fixed[y][x] || at >= woven.length * 8) continue;
        dark[y][x] = ((woven[at >>> 3] >>> (7 - (at & 7))) & 1) === 1;
        at++;
      }
    }
  }
  // Of the eight masks, the one that is easiest to read.
  const flip = (mask) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y) === 0) dark[y][x] = !dark[y][x];
  };
  let best = { mask: 0, score: Infinity };
  for (let mask = 0; mask < 8; mask++) {
    flip(mask);
    format(mask);
    const score = penalty(dark);
    if (score < best.score) best = { mask, score };
    flip(mask);
  }
  flip(best.mask);
  format(best.mask);
  return dark;
}

/** The drawing: a background with the quiet edge of four squares a reader needs, and the dark squares as one path. */
function qrSvg(dark, { colour, background, size }) {
  const side = dark.length + 8;
  let path = '';
  dark.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let end = x;
      while (row[end]) end++;
      path += `M${x + 4} ${y + 4}h${end - x}v1h${x - end}Z`;
      x = end;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${side} ${side}"><rect id="Background" width="${side}" height="${side}" fill="${background}"/><path id="Code" d="${path}" fill="${colour}"/></svg>`;
}

evora.on('message', async (message) => {
  const text = String(message.text ?? '').trim();
  if (!text) {
    evora.ui.postMessage({ type: 'preview', svg: null, note: 'Type a link or some text.' });
    return;
  }
  const dark = qrCode(text, LEVEL_BITS[message.level] === undefined ? 'M' : message.level);
  if (!dark) {
    evora.ui.postMessage({ type: 'preview', svg: null, note: 'That is too long for a QR code.' });
    return;
  }
  const size = Math.min(4096, Math.max(32, Math.round(Number(message.size) || 240)));
  const svg = qrSvg(dark, { colour: message.colour, background: message.background, size });
  if (message.type === 'preview') evora.ui.postMessage({ type: 'preview', svg, note: `${dark.length} × ${dark.length} squares` });
  if (message.type === 'add') {
    await evora.createNodeFromSvg(svg, { name: `QR code, ${text.slice(0, 40)}`, x: 0, y: 0 });
    evora.notify('Added the QR code. Try it with a phone before you print it.');
  }
});
