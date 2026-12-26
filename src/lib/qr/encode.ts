// A QR code of a short text (an address, a link): byte mode, error correction
// level M, versions 1 to 10, which is up to 213 characters. No library: the app
// had none, and this is the one thing it needs of one. encode.check.ts holds it
// against another encoder; the codes were read back by the Mac's own reader too.
//
// Pure. The answer is a square of modules, true for a dark one.

const VERSIONS = 10;
const ECC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
/** Level M, as the format bits name it. */
const LEVEL = 0;

const sizeOf = (version: number) => version * 4 + 17;

function rawBits(version: number): number {
  let bits = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const n = Math.floor(version / 7) + 2;
    bits -= (25 * n - 10) * n - 55;
    if (version >= 7) bits -= 36;
  }
  return bits;
}
const dataWords = (version: number) => Math.floor(rawBits(version) / 8) - ECC_PER_BLOCK[version] * BLOCKS[version];
const countBits = (version: number) => (version < 10 ? 8 : 16);

function multiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function generator(degree: number): number[] {
  const out: number[] = Array.from({ length: degree }, (_, i) => (i === degree - 1 ? 1 : 0));
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      out[j] = multiply(out[j], root);
      if (j + 1 < degree) out[j] ^= out[j + 1];
    }
    root = multiply(root, 2);
  }
  return out;
}

function remainder(data: readonly number[], by: readonly number[]): number[] {
  const out = by.map(() => 0);
  for (const b of data) {
    const factor = b ^ (out.shift() as number);
    out.push(0);
    by.forEach((c, i) => (out[i] ^= multiply(c, factor)));
  }
  return out;
}

function codewords(text: Uint8Array, version: number): number[] {
  const bits: number[] = [];
  const put = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(4, 4);
  put(text.length, countBits(version));
  text.forEach((b) => put(b, 8));
  const room = dataWords(version) * 8;
  put(0, Math.min(4, room - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < room; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = Array.from({ length: bits.length / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((a, b) => (a << 1) | b, 0));

  // In blocks, each with its own correction words, taken from in turn.
  const blocks = BLOCKS[version];
  const ecc = ECC_PER_BLOCK[version];
  const all = Math.floor(rawBits(version) / 8);
  const short = blocks - (all % blocks);
  const length = Math.floor(all / blocks);
  const by = generator(ecc);
  const made: number[][] = [];
  for (let i = 0, k = 0; i < blocks; i++) {
    const part = data.slice(k, k + length - ecc + (i < short ? 0 : 1));
    k += part.length;
    const words = remainder(part, by);
    if (i < short) part.push(-1);
    made.push([...part, ...words]);
  }
  const out: number[] = [];
  for (let i = 0; i < made[0].length; i++) for (const block of made) if (block[i] >= 0) out.push(block[i]);
  return out;
}

const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** How hard a pattern is to read, by the standard's four rules. */
function penalty(m: readonly (readonly boolean[])[]): number {
  const size = m.length;
  let bad = 0;
  const lines = [...m, ...Array.from({ length: size }, (_, x) => m.map((row) => row[x]))];
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) bad += run - 2;
        run = 1;
      }
    }
    const text = line.map((d) => (d ? "1" : "0")).join("");
    for (let i = 0; i + 11 <= size; i++) {
      const at = text.slice(i, i + 11);
      if (at === "10111010000" || at === "00001011101") bad += 40;
    }
  }
  let dark = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (m[y][x]) dark++;
      if (x + 1 < size && y + 1 < size && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) bad += 3;
    }
  }
  return bad + Math.floor(Math.abs((dark / (size * size)) * 100 - 50) / 5) * 10;
}

/** `mask`: one of the eight by number, for the self-check; left out, the one
 *  that is easiest to read. */
export function encodeQr(text: string, mask?: number): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= VERSIONS && 4 + countBits(version) + bytes.length * 8 > dataWords(version) * 8) version++;
  if (version > VERSIONS) throw new Error("QR_TOO_LONG");
  const size = sizeOf(version);
  const m = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => {
    m[y][x] = dark;
    fixed[y][x] = true;
  };

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, ring !== 2 && ring !== 4);
      }
    }
  }
  if (version > 1) {
    const n = Math.floor(version / 7) + 2;
    const step = Math.ceil((version * 4 + 4) / (n * 2 - 2)) * 2;
    const at = [6];
    for (let pos = size - 7; at.length < n; pos -= step) at.splice(1, 0, pos);
    at.forEach((cy, i) =>
      at.forEach((cx, j) => {
        // Not where the three big squares are.
        if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) return;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      })
    );
  }
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }
  const format = (which: number) => {
    const data = (LEVEL << 3) | which;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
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

  const words = codewords(bytes, version);
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const up = ((right + 1) & 2) === 0;
        const y = up ? size - 1 - v : v;
        if (fixed[y][x] || i >= words.length * 8) continue;
        m[y][x] = ((words[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
        i++;
      }
    }
  }

  const flip = (which: number) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[which](x, y)) m[y][x] = !m[y][x];
  };
  let best = mask ?? 0;
  if (mask === undefined) {
    let least = Infinity;
    for (let which = 0; which < 8; which++) {
      flip(which);
      format(which);
      const bad = penalty(m);
      if (bad < least) {
        least = bad;
        best = which;
      }
      flip(which);
    }
  }
  flip(best);
  format(best);
  return m;
}

/** The dark modules as one SVG path, one unit each. */
export function qrPath(m: readonly (readonly boolean[])[]): string {
  return m.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ""))).join("");
}
