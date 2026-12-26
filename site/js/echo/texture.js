// The game's textures: DDS files, with the largest sizes of big ones stored apart.

import { Bytes, NONE } from './symbol.js';
import { TYPES } from './package.js';

const META = '4a4c32c49300b8a0', STREAMED = 'ae49fad43254367a';

/** Bytes per 4x4 block, or per pixel (negative). */
const block = (f) => {
  if ([70, 71, 72, 79, 80, 81].includes(f)) return 8;
  if ((f >= 73 && f <= 78) || (f >= 82 && f <= 84) || (f >= 94 && f <= 99)) return 16;
  if ([27, 28, 29, 87, 88, 90, 91, 93].includes(f)) return -4;
  if ([60, 61, 65].includes(f)) return -1;
  throw new Error(`Texture format ${f} is not supported.`);
};
export const isSrgb = (f) => [29, 72, 75, 78, 91, 93, 99].includes(f);

const mipSize = (f, w, h) => {
  const b = block(f);
  return b > 0 ? b * Math.max(1, w + 3 >> 2) * Math.max(1, h + 3 >> 2) : -b * w * h;
};

const FOURCC = { DXT1: 71, DXT3: 74, DXT5: 77, ATI1: 80, BC4U: 80, ATI2: 83, BC5U: 83 };

/** One DDS surface as {width, height, format, mips: [{w, h, data}]}, layer by layer. */
export function parseDds(u8) {
  const b = new Bytes(u8);
  if (u8.length < 128 || b.u32(0) !== 0x20534444) throw new Error('Not a DDS file.');
  const height = b.u32(12), width = b.u32(16), count = Math.max(1, b.u32(28));
  const cc = String.fromCharCode(...u8.subarray(84, 88));
  let format, at = 128, layers = 1;
  if (cc === 'DX10') { format = b.u32(128); layers = Math.max(1, b.u32(140)); at = 148; } else format = FOURCC[cc] ?? (b.u32(88) === 32 ? (b.u32(92) === 0xff ? 28 : 87) : 0);
  const out = [];
  for (let l = 0; l < layers; l++) {
    const mips = [];
    for (let i = 0; i < count; i++) {
      const w = Math.max(1, width >> i), h = Math.max(1, height >> i), size = mipSize(format, w, h);
      if (at + size > u8.length) break;
      mips.push({ w, h, data: u8.subarray(at, at + size) });
      at += size;
    }
    if (mips.length) out.push(mips);
  }
  if ([87, 88, 90, 91, 93].includes(format)) { // blue first: turned round, since nothing here takes it so
    for (const m of out.flat()) { const d = m.data = m.data.slice(); for (let i = 0; i < d.length; i += 4) [d[i], d[i + 2]] = [d[i + 2], d[i]]; }
    format = isSrgb(format) ? 29 : 28;
  }
  return { width, height, format, mips: out[0], layers: out };
}

/** Reads a texture by name, no larger than `largest` on its long side. */
export async function readTexture(pkg, name, largest = 2048) {
  if (name === NONE) return null;
  const meta = await pkg.get(META, name);
  if (!meta) {
    const dds = await pkg.get(TYPES.texture, name);
    return dds && dds.length > 128 ? parseDds(dds) : null;
  }
  const b = new Bytes(meta);
  const external = b.u32(0xc0), width = b.u32(0xc4), height = b.u32(0xc8), format = b.u32(0xd8);
  const base = external ? await pkg.get(TYPES.texture, name) : meta.subarray(256);
  if (!base || base.length <= 128) return null;
  const tex = parseDds(base);
  if (tex.layers.length > 1) return tex;
  // The sizes are listed smallest first; the ones above the base file's have a name.
  const above = [], count = Math.min(16, b.u32(0xcc));
  for (let i = tex.mips.length; i < count; i++) {
    const name = b.sym(8 * i), w = Math.max(1, width >> count - 1 - i), h = Math.max(1, height >> count - 1 - i);
    if (Math.max(w, h) > largest) break;
    const data = name === NONE ? null : await pkg.get(STREAMED, name);
    if (!data || data.length < mipSize(format, w, h)) break;
    above.unshift({ w, h, data });
  }
  const mips = [...above, ...tex.mips];
  return { width: mips[0].w, height: mips[0].h, format: tex.format, mips, layers: [mips] };
}

/** Decodes one size of a BC1, BC3 or plain texture to ImageData, as stored. */
export function decode(tex, least = Infinity) {
  let m = tex.mips[0];
  for (const x of tex.mips) if (Math.max(x.w, x.h) >= least) m = x;
  const { w, h, data } = m, f = tex.format, out = new ImageData(w, h), px = out.data;
  if (f === 28 || f === 29) { px.set(data); return out; }
  const wide = [74, 75, 77, 78].includes(f);
  if (!wide && f !== 71 && f !== 72) throw new Error('This texture uses a format the editor cannot open.');
  const alpha = f === 77 || f === 78, c = new Uint8Array(16), a = new Uint8Array(8);
  let at = 0;
  for (let by = 0; by < h; by += 4) {
    for (let bx = 0; bx < w; bx += 4) {
      let abits = 0, abits2 = 0;
      if (alpha) {
        const [p, q] = [data[at], data[at + 1]];
        a[0] = p; a[1] = q;
        for (let i = 2; i < 8; i++) a[i] = p > q ? ((8 - i) * p + (i - 1) * q) / 7 : i < 6 ? ((6 - i) * p + (i - 1) * q) / 5 : i === 6 ? 0 : 255;
        abits = data[at + 2] | data[at + 3] << 8 | data[at + 4] << 16;
        abits2 = data[at + 5] | data[at + 6] << 8 | data[at + 7] << 16;
      }
      if (wide) at += 8;
      const c0 = data[at] | data[at + 1] << 8, c1 = data[at + 2] | data[at + 3] << 8;
      [c0, c1].forEach((v, i) => { c[4 * i] = (v >> 11) * 255 / 31 + 0.5; c[4 * i + 1] = (v >> 5 & 63) * 255 / 63 + 0.5; c[4 * i + 2] = (v & 31) * 255 / 31 + 0.5; c[4 * i + 3] = 255; });
      const four = wide || c0 > c1;
      for (let k = 0; k < 3; k++) {
        c[8 + k] = four ? (2 * c[k] + c[4 + k]) / 3 : (c[k] + c[4 + k]) / 2;
        c[12 + k] = four ? (c[k] + 2 * c[4 + k]) / 3 : 0;
      }
      c[11] = 255; c[15] = four ? 255 : 0;
      const bits = data[at + 4] | data[at + 5] << 8 | data[at + 6] << 16 | data[at + 7] << 24;
      at += 8;
      for (let i = 0; i < 16; i++) {
        const x = bx + (i & 3), y = by + (i >> 2);
        if (x >= w || y >= h) continue;
        const o = 4 * (y * w + x), k = 4 * (bits >>> 2 * i & 3);
        px[o] = c[k]; px[o + 1] = c[k + 1]; px[o + 2] = c[k + 2];
        px[o + 3] = alpha ? a[(i < 8 ? abits >> 3 * i : abits2 >> 3 * (i - 8)) & 7] : c[k + 3];
      }
    }
  }
  return out;
}
