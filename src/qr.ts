// 零依赖 QR 编码器（ISO 18004，字节模式，版本 1–10，纠错 L / M）。只供分享图懒加载包使用。

// [总码字, 每块纠错码字数, 第 1 组块数, 第 1 组数据码字/块, 第 2 组块数] ；第 2 组每块数据码字 = 第 1 组 + 1
const BLOCKS: Record<'L' | 'M', number[][]> = {
  L: [[26, 7, 1, 19, 0], [44, 10, 1, 34, 0], [70, 15, 1, 55, 0], [100, 20, 1, 80, 0], [134, 26, 1, 108, 0], [172, 18, 2, 68, 0], [196, 20, 2, 78, 0], [242, 24, 2, 97, 0], [292, 30, 2, 116, 0], [346, 18, 2, 68, 2]],
  M: [[26, 10, 1, 16, 0], [44, 16, 1, 28, 0], [70, 26, 1, 44, 0], [100, 18, 2, 32, 0], [134, 24, 2, 43, 0], [172, 16, 4, 27, 0], [196, 18, 4, 31, 0], [242, 22, 2, 38, 2], [292, 22, 3, 36, 2], [346, 26, 4, 43, 1]],
};
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 256) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const gmul = (a: number, b: number): number => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function rsEncode(data: number[], ecLen: number): number[] {
  let gen = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((c, j) => {
      next[j] ^= c;
      next[j + 1] ^= gmul(c, EXP[i]);
    });
    gen = next;
  }
  const rem = new Array(ecLen).fill(0);
  for (const d of data) {
    const f = d ^ rem.shift()!;
    rem.push(0);
    if (f) gen.slice(1).forEach((g, j) => (rem[j] ^= gmul(g, f)));
  }
  return rem;
}

const bch = (v: number, poly: number, bits: number): number => {
  let r = v << bits;
  const top = (n: number) => 31 - Math.clz32(n);
  while (r && top(r) >= top(poly)) r ^= poly << (top(r) - top(poly));
  return (v << bits) | r;
};

export interface QrCode {
  size: number;
  version: number;
  dark: (x: number, y: number) => boolean;
}

export function qrCapacity(level: 'L' | 'M', version: number): number {
  const [total, ec, g1, d1, g2] = BLOCKS[level][version - 1];
  const data = total - ec * (g1 + g2);
  void d1;
  return data - (version < 10 ? 2 : 3);
}

export function encodeQr(text: string): QrCode {
  const bytes = [...new TextEncoder().encode(text)];
  let level: 'L' | 'M' = 'M';
  let version = 0;
  for (const lv of ['M', 'L'] as const) {
    for (let v = 1; v <= 10 && !version; v++) if (bytes.length <= qrCapacity(lv, v)) { version = v; level = lv; }
    if (version) break;
  }
  if (!version) throw new Error('二维码内容过长');
  const [total, ecLen, g1, d1, g2] = BLOCKS[level][version - 1];
  const dataLen = total - ecLen * (g1 + g2);

  const bits: number[] = [];
  const put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  put(4, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, dataLen * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const cw: number[] = [];
  for (let i = 0; i < bits.length; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; cw.length < dataLen; pad ^= 0xec ^ 0x11) cw.push(pad);

  const blocks: number[][] = [];
  let p = 0;
  for (let i = 0; i < g1 + g2; i++) {
    const n = i < g1 ? d1 : d1 + 1;
    blocks.push(cw.slice(p, p + n));
    p += n;
  }
  const ecs = blocks.map((b) => rsEncode(b, ecLen));
  const out: number[] = [];
  for (let i = 0; i <= d1; i++) blocks.forEach((b) => i < b.length && out.push(b[i]));
  for (let i = 0; i < ecLen; i++) ecs.forEach((e) => out.push(e[i]));

  const size = 17 + version * 4;
  const mod: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false));
  const fn: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x: number, y: number, d: boolean) => { mod[y][x] = d; fn[y][x] = true; };

  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const finder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      set(x, y, d !== 2 && d !== 4);
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const al = ALIGN[version - 1];
  for (const cy of al) for (const cx of al) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === al[al.length - 1]) || (cy === 6 && cx === al[al.length - 1])) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  const drawFormat = (mask: number) => {
    const f = bch((level === 'L' ? 1 : 0) << 3 | mask, 0x537, 10) ^ 0x5412;
    const bit = (i: number) => ((f >> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  drawFormat(0);
  if (version >= 7) {
    const v = bch(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const d = ((v >> i) & 1) === 1;
      const a = size - 11 + (i % 3), b = Math.floor(i / 3);
      set(a, b, d); set(b, a, d);
    }
  }

  let bi = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
      const x = right - j;
      const y = ((right + 1) & 2) === 0 ? size - 1 - v : v;
      if (!fn[y][x] && bi < out.length * 8) {
        mod[y][x] = ((out[bi >> 3] >> (7 - (bi & 7))) & 1) === 1;
        bi++;
      }
    }
  }

  const maskFn = [
    (x: number, y: number) => (x + y) % 2 === 0,
    (_x: number, y: number) => y % 2 === 0,
    (x: number) => x % 3 === 0,
    (x: number, y: number) => (x + y) % 3 === 0,
    (x: number, y: number) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];
  const apply = (m: number) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && maskFn[m](x, y)) mod[y][x] = !mod[y][x]; };
  const penalty = (): number => {
    let s = 0;
    const line = (get: (i: number) => boolean) => {
      let run = 1;
      for (let i = 1; i < size; i++) {
        if (get(i) === get(i - 1)) { run++; if (run === 5) s += 3; else if (run > 5) s++; } else run = 1;
      }
    };
    for (let k = 0; k < size; k++) { line((i) => mod[k][i]); line((i) => mod[i][k]); }
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) if (mod[y][x] === mod[y][x + 1] && mod[y][x] === mod[y + 1][x] && mod[y][x] === mod[y + 1][x + 1]) s += 3;
    const pat = [true, false, true, true, true, false, true, false, false, false, false];
    for (let y = 0; y < size; y++) for (let x = 0; x <= size - 11; x++) for (const rev of [false, true]) {
      const q = rev ? [...pat].reverse() : pat;
      if (q.every((v, i) => mod[y][x + i] === v)) s += 40;
      if (q.every((v, i) => mod[x + i][y] === v)) s += 40;
    }
    const darkN = mod.flat().filter(Boolean).length;
    s += Math.floor(Math.abs((darkN * 20) / (size * size) - 10)) * 10;
    return s;
  };
  let best = 0, bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    apply(m);
    const sc = penalty();
    if (sc < bestScore) { bestScore = sc; best = m; }
    apply(m);
  }
  apply(best);
  drawFormat(best);
  return { size, version, dark: (x, y) => mod[y]?.[x] === true };
}
