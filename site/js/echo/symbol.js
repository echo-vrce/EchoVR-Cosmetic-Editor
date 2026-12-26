// Echo names everything by a 64-bit hash. They are kept as 16-digit hex strings.

const POLY = 0x95ac9329ac4bc9b5n, M = (1n << 64n) - 1n;
const TABLE = Array.from({ length: 256 }, (_, i) => {
  let acc = 0n;
  for (let bit = 7; bit >= 0; bit--) {
    if (i >> bit & 1) acc ^= POLY;
    acc = acc << 1n & M;
  }
  return acc;
});

export const hex = (v) => v.toString(16).padStart(16, '0');
export const NONE = 'ffffffffffffffff';

export function symbol(name) {
  let h = M;
  for (const ch of name.toLowerCase()) h = BigInt(ch.charCodeAt(0)) ^ TABLE[Number(h >> 56n)] ^ (h << 8n & M);
  return hex(h);
}

/** Little-endian reads over a Uint8Array. */
export class Bytes {
  constructor(u8) {
    this.u8 = u8;
    this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    this.length = u8.byteLength;
  }
  u32(o) { return this.dv.getUint32(o, true); }
  i32(o) { return this.dv.getInt32(o, true); }
  u16(o) { return this.dv.getUint16(o, true); }
  i16(o) { return this.dv.getInt16(o, true); }
  f32(o) { return this.dv.getFloat32(o, true); }
  /** A 64-bit count that fits a number. */
  size(o) { return this.u32(o) + this.u32(o + 4) * 2 ** 32; }
  sym(o) { return this.u32(o + 4).toString(16).padStart(8, '0') + this.u32(o).toString(16).padStart(8, '0'); }
}
