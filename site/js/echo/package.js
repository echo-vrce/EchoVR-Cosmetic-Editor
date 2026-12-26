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
  /** @param files {manifest: Blob, chunks: Map<number, Blob>, more?: the same of the second package, which has the lettering} */
  static async open({ manifest, chunks, more }) {
    const p = await GamePackage.read(manifest, chunks);
    if (!p.has(TYPES.mesh, 'dac6537a23236325')) throw new Error('This copy of Echo VR has no default chassis in it.');
    if (more) p.more = await GamePackage.read(more.manifest, more.chunks).catch(() => null);
    return p;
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

  has(type, name) { return this.index.has(type + name) || !!this.more?.has(type, name); }

  async get(type, name) {
    const where = this.index.get(type + name);
    if (!where) return this.more?.get(type, name) ?? null;
    const [frame, offset, size] = where;
    let data = this.recent.get(frame);
    if (!data) {
      data = this.frame(frame);
      this.recent.set(frame, data);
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
    return zstd(new Uint8Array(await file.slice(at, at + packed).arrayBuffer()), size);
  }
}
