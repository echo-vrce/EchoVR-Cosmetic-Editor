// Blender's own files, enough to fill a prepared one: find things by name, copy
// or remove them, change their numbers and give them new data.
//
// A file is a row of blocks, each a piece of Blender's memory with the address
// it had. The file also describes every structure in it (its "DNA"), so fields
// are found by name here and nothing depends on a Blender version's layout.
// https://developer.blender.org/docs/features/core/blendfile/

const HEAD = 17, BHEAD = 32; // Blender 5's "large" file format
const latin = new TextDecoder('latin1'), utf8 = new TextEncoder();

export class Blend {
  constructor(u8) {
    if (latin.decode(u8.subarray(0, 14)) !== 'BLENDER17-01v0') throw new Error('The Blender scene could not be read.');
    this.head = u8.slice(0, HEAD);
    this.blocks = [];
    this.at = new Map(); // by address
    const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    for (let o = HEAD; ;) {
      const code = latin.decode(u8.subarray(o, o + 4)).replace(/\0+$/, ''), size = Number(v.getBigInt64(o + 16, true));
      const b = { code, type: v.getInt32(o + 4, true), old: v.getBigUint64(o + 8, true), count: Number(v.getBigInt64(o + 24, true)), data: u8.slice(o + BHEAD, o + BHEAD + size) };
      o += BHEAD + size;
      this.blocks.push(b);
      if (b.old) this.at.set(b.old, b);
      if (code === 'ENDB') break;
    }
    this.readDna(this.blocks.find((b) => b.code === 'DNA1').data);
    this.next = 0x0ec0000000000000n; // new addresses, far from any in the file
  }

  readDna(d) {
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    let o = 8; // SDNA NAME
    const count = () => { const n = v.getInt32(o, true); o += 4; return n; }, tag = () => { o = Math.ceil(o / 4) * 4 + 4; };
    const words = () => Array.from({ length: count() }, () => { const end = d.indexOf(0, o), s = latin.decode(d.subarray(o, end)); o = end + 1; return s; });
    const names = words(); tag();
    const types = words(); tag();
    const sizes = types.map((_, i) => v.getUint16(o + 2 * i, true)); o += 2 * types.length; tag();
    this.structs = []; this.struct = {};
    for (let n = count(), i = 0; i < n; i++) {
      const type = v.getInt16(o, true), fields = {}, k = v.getInt16(o + 2, true);
      let at = 0;
      o += 4;
      for (let j = 0; j < k; j++, o += 4) {
        const kind = v.getInt16(o, true), full = names[v.getInt16(o + 2, true)], pointer = /^\(?\*/.test(full);
        const long = [...full.matchAll(/\[(\d+)\]/g)].reduce((a, m) => a * m[1], 1), size = (pointer ? 8 : sizes[kind]) * long;
        fields[full.replace(/^\(?\**|\)?\(.*$|\[.*$/g, '')] = { at, type: pointer ? 'pointer' : types[kind], size };
        at += size;
      }
      this.structs.push(this.struct[types[type]] = { name: types[type], size: sizes[type], fields, i });
    }
  }

  /** Where `path` ("id.name") is in a structure. */
  field(type, path) {
    let at = 0, f, now = type;
    for (const p of path.split('.')) {
      f = this.struct[now]?.fields[p];
      if (!f) throw new Error(`This Blender scene has no ${type}.${path}.`);
      at += f.at; now = f.type;
    }
    return { ...f, at };
  }
  spot(b, path, i = 0) { const s = this.structs[b.type]; return { ...this.field(s.name, path), base: i * s.size, v: new DataView(b.data.buffer, b.data.byteOffset, b.data.byteLength) }; }

  get(b, path, i = 0) {
    const { at, type, size, base, v } = this.spot(b, path, i), o = base + at;
    if (type === 'pointer') return v.getBigUint64(o, true);
    if (type === 'char' && size > 1) { const s = b.data.subarray(o, o + size), end = s.indexOf(0); return latin.decode(end < 0 ? s : s.subarray(0, end)); }
    const one = READ[type];
    return one && v['get' + one[0]](o, true);
  }
  /** Numbers, lists of numbers, addresses (BigInt) and words. */
  set(b, path, value, i = 0) {
    const { at, type, size, base, v } = this.spot(b, path, i), o = base + at;
    if (type === 'pointer') return v.setBigUint64(o, value, true);
    if (typeof value === 'string') { const s = utf8.encode(value); if (s.length >= size) throw new Error(`Too long for Blender: ${value}`); b.data.fill(0, o, o + size); return b.data.set(s, o); }
    const [kind, step] = READ[type];
    [value].flat().forEach((x, k) => v['set' + kind](o + k * step, step === 8 && kind !== 'Float64' ? BigInt(x) : x, true));
  }
  /** The words in a block of text. */
  text(b) { const end = b.data.indexOf(0); return latin.decode(end < 0 ? b.data : b.data.subarray(0, end)); }
  /** What a pointer in `b` leads to. Things that are not copies can share data by address: those must not be changed through here. */
  to(b, path, i = 0) { return this.at.get(this.get(b, path, i)); }

  /** The thing called `name`: its code is Blender's two letters for the kind ("OB", "ME", "MA", "IM"). */
  id(code, name) {
    const b = this.blocks.find((x) => x.code === code && this.get(x, 'id.name') === code + name);
    if (!b) throw new Error(`This Blender scene has no ${code} ${name}.`);
    return b;
  }
  /** A thing with the blocks that belong to it. */
  group(b) { const i = this.blocks.indexOf(b); let end = i + 1; while (this.blocks[end].code === 'DATA') end++; return this.blocks.slice(i, end); }
  /** The first block of a structure in a thing for which `test` holds. */
  part(owner, type, test = () => true) {
    const b = this.group(owner).find((x) => this.structs[x.type].name === type && x !== owner && test(x));
    if (!b) throw new Error(`This Blender scene has no ${type} there.`);
    return b;
  }

  /** Changes every address found in `map` to its new one. Only addresses of this file ever match: they are 64 bits wide. */
  rename(blocks, map) {
    for (const { data, plain } of blocks) {
      if (plain) continue;
      const words = new BigUint64Array(data.buffer, data.byteOffset, data.byteLength >> 3);
      for (let i = 0; i < words.length; i++) if (words[i] && map.has(words[i])) words[i] = map.get(words[i]);
    }
  }
  /** A copy of a thing under a new name. `swap`: [[old block, new block]] it is to use instead. */
  copy(b, name, swap = []) {
    const mine = this.group(b), map = new Map(swap.map(([x, y]) => [x.old, y.old]));
    const made = mine.map((x) => { const c = { ...x, data: x.data.slice(), old: this.next += 0x40n }; map.set(x.old, c.old); this.at.set(c.old, c); return c; });
    this.rename(made, map);
    this.set(made[0], 'id.name', b.code + name.slice(0, 60));
    this.blocks.splice(this.blocks.indexOf(mine[mine.length - 1]) + 1, 0, ...made);
    return made[0];
  }
  /** Takes a thing out, and out of every list that has it. */
  remove(b) {
    const mine = new Set(this.group(b));
    for (const [type, field] of [['CollectionObject', 'ob'], ['Base', 'object']]) {
      for (const x of this.blocks.filter((x) => this.structs[x.type]?.name === type && this.get(x, field) === b.old)) {
        const prev = this.get(x, 'prev'), next = this.get(x, 'next');
        if (prev) this.set(this.at.get(prev), 'next', next);
        if (next) this.set(this.at.get(next), 'prev', prev);
        mine.add(x);
        // What still leads to it is the head of the list (its first and last) or a note of which one is active.
        this.rename(this.blocks.filter((y) => !mine.has(y)), new Map([[x.old, prev && next ? 0n : prev || next]]));
      }
    }
    this.blocks = this.blocks.filter((x) => !mine.has(x));
    this.rename(this.blocks, new Map([[b.old, 0n]])); // its own blocks may share their addresses with another thing's
  }
  /** Puts another object in the collection that has `like`. */
  enlist(ob, like) {
    const b = this.blocks.find((x) => this.structs[x.type]?.name === 'CollectionObject' && this.get(x, 'ob') === like.old), next = this.get(b, 'next');
    const c = { ...b, data: b.data.slice(), old: this.next += 0x40n };
    this.at.set(c.old, c);
    this.set(c, 'ob', ob.old); this.set(c, 'prev', b.old); this.set(b, 'next', c.old);
    if (next) this.set(this.at.get(next), 'prev', c.old);
    else this.rename(this.blocks.filter((x) => x.code === 'GR' || x.code === 'SC'), new Map([[b.old, c.old]])); // it was the last
    if (!next && !this.get(b, 'prev')) throw new Error('A list of one cannot be added to.');
    this.blocks.splice(this.blocks.indexOf(b) + 1, 0, c);
  }
  /** Gives the block at `address` other contents: numbers or a picture, with no addresses in them. */
  refill(address, data) { const b = this.at.get(address); b.data = new Uint8Array(data.buffer, data.byteOffset, data.byteLength); b.plain = true; }

  /** The file, as pieces for a Blob. */
  pieces() {
    const out = [this.head];
    for (const b of this.blocks) {
      const long = Math.ceil(b.data.length / 8) * 8, h = new Uint8Array(BHEAD), v = new DataView(h.buffer);
      h.set(utf8.encode(b.code));
      v.setInt32(4, b.type, true); v.setBigUint64(8, b.old, true); v.setBigInt64(16, BigInt(long), true); v.setBigInt64(24, BigInt(b.count), true);
      out.push(h, b.data);
      if (long > b.data.length) out.push(new Uint8Array(long - b.data.length));
    }
    return out;
  }
}

const READ = { char: ['Int8', 1], int8_t: ['Int8', 1], uchar: ['Uint8', 1], uint8_t: ['Uint8', 1], short: ['Int16', 2], ushort: ['Uint16', 2], int: ['Int32', 4], float: ['Float32', 4], double: ['Float64', 8], int64_t: ['BigInt64', 8], uint64_t: ['BigUint64', 8] };
