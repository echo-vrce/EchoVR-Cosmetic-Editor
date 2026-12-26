// A Zstandard decoder (RFC 8878), for the game's package frames.
// Checksums are skipped and dictionaries are not supported; the game uses neither.

const highBit = (v) => 31 - Math.clz32(v);

/** Reads bits backwards, the way FSE and Huffman streams are written. */
class Back {
  constructor(src, start, end) {
    this.src = src; this.start = start;
    const last = src[end - 1];
    if (!last) throw new Error('zstd: corrupt bitstream');
    this.pos = (end - start) * 8 - (8 - highBit(last)); // bits left, below the marker
  }
  /** n <= 25 bits; reads past the start give zeros. */
  read(n) {
    this.pos -= n;
    return this.peekAt(this.pos, n);
  }
  peekAt(pos, n) {
    if (!n) return 0;
    let shift = 0;
    if (pos < 0) {
      if (pos + n <= 0) return 0;
      shift = -pos; n += pos; pos = 0;
    }
    const b = this.start + (pos >> 3), s = this.src;
    const v = (s[b] | s[b + 1] << 8 | s[b + 2] << 16 | s[b + 3] << 24) >>> (pos & 7);
    return (v & (1 << n) - 1) << shift;
  }
  /** Up to 32 bits, for the longest offsets. */
  readLong(n) {
    if (n <= 24) return this.read(n);
    const high = this.read(n - 16);
    return high * 65536 + this.read(16);
  }
}

function readFse(src, at, maxLog) {
  let bit = 0;
  const take = (n) => {
    const b = at + (bit >> 3);
    const v = (src[b] | src[b + 1] << 8 | src[b + 2] << 16 | src[b + 3] << 24) >>> (bit & 7);
    bit += n;
    return v & (1 << n) - 1;
  };
  const log = take(4) + 5;
  if (log > maxLog) throw new Error('zstd: table too large');
  let left = 1 << log;
  const probs = [];
  while (left > 0) {
    const bits = highBit(left + 1) + 1;
    let v = take(bits);
    const low = (1 << bits - 1) - 1, cut = (1 << bits) - 1 - (left + 1);
    if ((v & low) < cut) { bit--; v &= low; } else if (v > low) v -= cut;
    const p = v - 1;
    probs.push(p);
    left -= Math.abs(p);
    if (p === 0) {
      let r;
      do { r = take(2); for (let i = 0; i < r; i++) probs.push(0); } while (r === 3);
    }
  }
  return { table: buildFse(probs, log), next: at + (bit + 7 >> 3) };
}

function buildFse(probs, log) {
  const size = 1 << log, sym = new Uint8Array(size), bits = new Uint8Array(size), base = new Uint16Array(size);
  const next = new Uint16Array(probs.length);
  let high = size;
  probs.forEach((p, s) => { if (p === -1) { sym[--high] = s; next[s] = 1; } else next[s] = p; });
  const step = (size >> 1) + (size >> 3) + 3, mask = size - 1;
  let pos = 0;
  probs.forEach((p, s) => {
    for (let i = 0; i < p; i++) {
      sym[pos] = s;
      do pos = pos + step & mask; while (pos >= high);
    }
  });
  for (let i = 0; i < size; i++) {
    const n = next[sym[i]]++;
    bits[i] = log - highBit(n);
    base[i] = (n << bits[i]) - size;
  }
  return { log, sym, bits, base };
}

const rle = (s) => ({ log: 0, sym: Uint8Array.of(s), bits: new Uint8Array(1), base: new Uint16Array(1) });

const LL_BASE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536];
const LL_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const ML_BASE = [...Array.from({ length: 32 }, (_, i) => i + 3), 35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539];
const ML_BITS = [...Array(32).fill(0), 1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const LL_DEF = buildFse([4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1], 6);
const ML_DEF = buildFse([1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1], 6);
const OF_DEF = buildFse([1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1], 5);

function readHuffman(src, at) {
  const head = src[at++];
  const weights = [];
  let next;
  if (head >= 128) {
    const n = head - 127;
    for (let i = 0; i < n; i++) weights.push(i & 1 ? src[at + (i >> 1)] & 15 : src[at + (i >> 1)] >> 4);
    next = at + (n + 1 >> 1);
  } else {
    next = at + head;
    const { table: t, next: data } = readFse(src, at, 6);
    const r = new Back(src, data, next);
    let a = r.read(t.log), b = r.read(t.log);
    for (;;) {
      weights.push(t.sym[a]);
      if (r.pos < t.bits[a]) { weights.push(t.sym[b]); break; }
      a = t.base[a] + r.read(t.bits[a]);
      weights.push(t.sym[b]);
      if (r.pos < t.bits[b]) { weights.push(t.sym[a]); break; }
      b = t.base[b] + r.read(t.bits[b]);
    }
  }
  let sum = 0;
  for (const w of weights) if (w) sum += 1 << w - 1;
  const log = highBit(sum) + 1, rest = (1 << log) - sum;
  weights.push(highBit(rest) + 1);
  const size = 1 << log, sym = new Uint8Array(size), bits = new Uint8Array(size);
  let pos = 0;
  for (let w = 1; w <= log; w++) {
    weights.forEach((x, s) => {
      if (x !== w) return;
      const n = 1 << w - 1;
      sym.fill(s, pos, pos + n);
      bits.fill(log + 1 - w, pos, pos + n);
      pos += n;
    });
  }
  return { table: { log, sym, bits }, next };
}

function huffStream(src, start, end, t, out, at, count) {
  const r = new Back(src, start, end), { log, sym, bits } = t;
  let pos = r.pos;
  for (let i = 0; i < count; i++) {
    const v = r.peekAt(pos - log, log);
    out[at + i] = sym[v];
    pos -= bits[v];
  }
}

/** Decodes every frame in src into one array. `size` is a hint, used when a frame does not say. */
export function zstd(src, size = 0) {
  // Some reads look a few bytes ahead.
  const input = new Uint8Array(src.length + 8);
  input.set(src);
  let at = 0, out = new Uint8Array(size), done = 0;
  const room = (n) => {
    if (done + n <= out.length) return;
    const bigger = new Uint8Array(Math.max(done + n, out.length * 2));
    bigger.set(out.subarray(0, done));
    out = bigger;
  };
  const u32 = (o) => (input[o] | input[o + 1] << 8 | input[o + 2] << 16 | input[o + 3] << 24) >>> 0;

  while (at + 4 <= src.length) {
    const magic = u32(at);
    if ((magic & 0xfffffff0) >>> 0 === 0x184d2a50) { at += 8 + u32(at + 4); continue; }
    if (magic !== 0xfd2fb528) {
      if (done) break;
      throw new Error('zstd: not a zstd frame');
    }
    const flags = input[at + 4];
    at += 5;
    const single = flags >> 5 & 1, dict = [0, 1, 2, 4][flags & 3], checksum = flags >> 2 & 1;
    if (!single) at++;
    if (dict && input.subarray(at, at + dict).some((b) => b)) throw new Error('zstd: needs a dictionary');
    at += dict;
    const sizeBytes = [single ? 1 : 0, 2, 4, 8][flags >> 6];
    if (sizeBytes) {
      const n = sizeBytes === 1 ? input[at] : sizeBytes === 2 ? (input[at] | input[at + 1] << 8) + 256 : u32(at);
      room(n);
      at += sizeBytes;
    }

    const rep = [1, 4, 8];
    let huff = null, prev = [null, null, null];
    for (let last = false; !last;) {
      const h = input[at] | input[at + 1] << 8 | input[at + 2] << 16;
      at += 3;
      last = !!(h & 1);
      const type = h >> 1 & 3, len = h >> 3;
      if (at > src.length) throw new Error('zstd: data ends early');
      if (type === 0) { room(len); out.set(input.subarray(at, at + len), done); done += len; at += len; continue; }
      if (type === 1) { room(len); out.fill(input[at++], done, done + len); done += len; continue; }
      if (type === 3) throw new Error('zstd: corrupt block');
      const end = at + len;

      // Literals.
      const l0 = input[at], kind = l0 & 3, form = l0 >> 2 & 3;
      let lits;
      if (kind < 2) {
        let n;
        if (!(form & 1)) { n = l0 >> 3; at += 1; } else if (form === 1) { n = (l0 | input[at + 1] << 8) >> 4; at += 2; } else { n = (l0 | input[at + 1] << 8 | input[at + 2] << 16) >> 4; at += 3; }
        if (kind === 0) { lits = input.subarray(at, at + n); at += n; } else lits = new Uint8Array(n).fill(input[at++]);
      } else {
        const bits = form < 2 ? 10 : form === 2 ? 14 : 18, bytes = form < 2 ? 3 : form + 2;
        const low = u32(at) >>> 4, mask = (1 << bits) - 1;
        const n = low & mask;
        const packed = bits === 18 ? low >>> 18 | input[at + 4] << 10 : low >>> bits & mask;
        at += bytes;
        let p = at;
        const stop = at + packed;
        if (kind === 2) { const t = readHuffman(input, p); huff = t.table; p = t.next; }
        if (!huff) throw new Error('zstd: no Huffman table');
        lits = new Uint8Array(n);
        if (form === 0) huffStream(input, p, stop, huff, lits, 0, n);
        else {
          const part = n + 3 >> 2;
          let q = p + 6;
          for (let i = 0; i < 4; i++) {
            const e = i < 3 ? q + (input[p + 2 * i] | input[p + 2 * i + 1] << 8) : stop;
            huffStream(input, q, e, huff, lits, part * i, i < 3 ? part : n - 3 * part);
            q = e;
          }
        }
        at = stop;
      }

      // Sequences.
      let count = input[at++];
      if (count >= 255) { count = (input[at] | input[at + 1] << 8) + 0x7f00; at += 2; } else if (count >= 128) count = (count - 128 << 8) + input[at++];
      let lit = 0;
      if (count) {
        const modes = input[at++];
        const pick = (i, mode, def, log) => {
          if (mode === 0) prev[i] = def;
          else if (mode === 1) prev[i] = rle(input[at++]);
          else if (mode === 2) { const t = readFse(input, at, log); prev[i] = t.table; at = t.next; }
          if (!prev[i]) throw new Error('zstd: no table to repeat');
          return prev[i];
        };
        const LL = pick(0, modes >> 6, LL_DEF, 9), OF = pick(1, modes >> 4 & 3, OF_DEF, 8), ML = pick(2, modes >> 2 & 3, ML_DEF, 9);
        const r = new Back(input, at, end);
        let ll = r.read(LL.log), of = r.read(OF.log), ml = r.read(ML.log);
        for (let i = 0; i < count; i++) {
          const oc = OF.sym[of], mc = ML.sym[ml], lc = LL.sym[ll];
          const offv = 2 ** oc + r.readLong(oc);
          const mlen = ML_BASE[mc] + r.read(ML_BITS[mc]);
          const llen = LL_BASE[lc] + r.read(LL_BITS[lc]);
          let off;
          if (offv > 3) { off = offv - 3; rep[2] = rep[1]; rep[1] = rep[0]; rep[0] = off; } else {
            const k = offv - 1 + (llen === 0 ? 1 : 0);
            off = k === 3 ? rep[0] - 1 : rep[k];
            if (k > 0) { if (k > 1) rep[2] = rep[1]; rep[1] = rep[0]; rep[0] = off; }
          }
          if (i + 1 < count) {
            ll = LL.base[ll] + r.read(LL.bits[ll]);
            ml = ML.base[ml] + r.read(ML.bits[ml]);
            of = OF.base[of] + r.read(OF.bits[of]);
          }
          room(llen + mlen);
          for (let j = 0; j < llen; j++) out[done++] = lits[lit++];
          if (off > done) throw new Error('zstd: match before the start');
          if (off >= mlen) { out.copyWithin(done, done - off, done - off + mlen); done += mlen; } else for (let j = 0; j < mlen; j++, done++) out[done] = out[done - off];
        }
      }
      const tail = lits.length - lit;
      room(tail);
      out.set(lit ? lits.subarray(lit) : lits, done);
      done += tail;
      at = end;
    }
    if (checksum) at += 4;
  }
  return done === out.length ? out : out.subarray(0, done);
}
