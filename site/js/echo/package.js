// Reads single assets out of an installed copy of Echo VR, straight from the
// player's own disk. Nothing is uploaded: files are only ever sliced locally.

import { Bytes } from './symbol.js';
import { zstd } from './zstd.js';

export const PACKAGE = '48037dc70b0ecab2', SECOND = '2b47aab238f60515';
export const TYPES = {
  mesh: '4e426f88c1b5d7ac',
  buffer: 'e642bfb1abcf76df',
  scene: 'a388ea69e5108f4c',
  material: 'e3e0266f1911dafa',
  texture: 'beac1969cb7b8861',
  skeleton: '46adff5980245670',
};

export class GamePackage {
  /**
   * Opens the index that fits the package files best.
   * @param main {manifests: Blob[], chunks: Map<number, Blob>}, the game's own index first
   * @param second the same of the second package, which has the lettering
   */
  static async open(main, second) {
    const [p, more] = await Promise.all([GamePackage.best(main), second ? GamePackage.best(second).catch(() => null) : null]);
    if (!p.has(TYPES.mesh, 'dac6537a23236325')) throw new Error('This copy of Echo VR has no default chassis in it.');
    if (more) p.more = more;
    return p;
  }

  static async best({ manifests, chunks }) {
    let best = null, most = 0, wrong = null;
    for (const m of manifests) {
      try {
        const p = await GamePackage.read(m, chunks), fit = await p.fit();
        if (fit > most) { best = p; most = fit; }
        if (fit === 1) break;
      } catch (e) { wrong ??= e; }
    }
    if (most < 0.9) throw wrong ?? new Error('The package files in that folder do not belong to their index. If a mod was being put in or taken out, let it finish and try again.');
    return best;
  }

  static async read(manifest, chunks) {
    const raw = new Bytes(new Uint8Array(await manifest.arrayBuffer()));
    if (raw.length < 24 || raw.u32(0) !== 0x4454535a) throw new Error('That manifest is not from the PC version of Echo VR.');
    const data = new Bytes(zstd(raw.u8.subarray(8 + raw.u32(4)), raw.size(8)));
    const p = new GamePackage();
    p.chunks = chunks;
    p.recent = new Map();
    let o = 16;
    if (data.size(o) === 0 && data.size(o + 8) !== 0) o += 8; // a header of the older layout
    const count = (at) => data.size(at + 40);
    const [files, metas, frames] = [count(o), count(o + 64), count(o + 128)];
    o += 176;
    p.index = new Map();
    for (let i = 0; i < files; i++, o += 32) {
      const type = data.sym(o), name = data.sym(o + 8);
      p.index.set(type + name, [data.u32(o + 16), data.u32(o + 20), data.u32(o + 24)]);
    }
    o += metas * 40;
    p.frames = data;
    p.framesAt = o;
    p.frameCount = frames;
    return p;
  }

  /**
   * How much of the package files this index really describes, 0 to 1. Mods keep
   * several indexes around, and one that belongs to other files looks fine
   * until something is read. Every frame has to be inside its file, and a
   * sample of each file's frames has to start like one.
   */
  async fit() {
    const f = this.frames, by = new Map();
    let all = 0, bad = 0;
    for (let i = 0; i < this.frameCount; i++) {
      const o = this.framesAt + 16 * i, [chunk, at, packed, size] = [f.u32(o), f.u32(o + 4), f.u32(o + 8), f.u32(o + 12)];
      if (!size) continue; // a gap
      all++;
      const file = this.chunks.get(chunk);
      if (!file || at + packed > file.size) { bad++; continue; }
      if (!by.has(chunk)) by.set(chunk, []);
      by.get(chunk).push(at);
    }
    let least = all ? 1 - bad / all : 0;
    await Promise.all([...by].map(async ([chunk, ats]) => {
      const step = Math.max(1, ats.length / 24), some = [];
      for (let i = 0; i < ats.length; i += step) some.push(ats[Math.floor(i)]);
      const good = await Promise.all(some.map(async (at) => { const b = new Bytes(new Uint8Array(await this.chunks.get(chunk).slice(at, at + 4).arrayBuffer())); return b.length === 4 && b.u32(0) === 0xfd2fb528; }));
      least = Math.min(least, good.filter(Boolean).length / good.length);
    }));
    return least;
  }

  has(type, name) { return this.index.has(type + name) || !!this.more?.has(type, name); }

  async get(type, name) {
    const where = this.index.get(type + name);
    if (!where) return this.more?.get(type, name) ?? null;
    const [frame, offset, size] = where;
    let data = this.recent.get(frame);
    if (!data) {
      data = this.frame(frame);
      this.recent.set(frame, data);
      data.catch(() => this.recent.delete(frame));
      if (this.recent.size > 6) this.recent.delete(this.recent.keys().next().value);
    }
    return (await data).slice(offset, offset + size);
  }

  async frame(i) {
    if (i >= this.frameCount) throw new Error('The package index is damaged.');
    const o = this.framesAt + 16 * i, f = this.frames;
    const [chunk, at, packed, size] = [f.u32(o), f.u32(o + 4), f.u32(o + 8), f.u32(o + 12)];
    const file = this.chunks.get(chunk);
    if (!file) throw new Error(`A package file (number ${chunk}) is missing from that folder.`);
    const raw = new Uint8Array(await file.slice(at, at + packed).arrayBuffer());
    try { return zstd(raw, size); } catch (e) { throw new Error('A part of this copy of Echo VR is damaged and could not be read.', { cause: e }); }
  }
}
