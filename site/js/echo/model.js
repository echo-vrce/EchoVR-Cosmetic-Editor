// Player models: the parts of a mesh that take the player's colours, with the
// settings of their materials.

import { Bytes, NONE, symbol } from './symbol.js';
import { TYPES } from './package.js';

const SUIT = '7a8154038e31439a', VISOR = '2c8e52d697f1f78b';
const BOOSTER_LOCATOR = '016b4b6105547885';

const FIELDS = `baseuvset! isbody!
customization.enablepattern! customization.patternuvset! customization.patternuvscale
customization.applydecal! customization.decaluvset! customization.decaluvscale
customization.enablenumbers! customization.numbersuvset! customization.numbersuvscale
torso_pattern_color_0 torso_pattern_color_2 pattern_tint_0 pattern_tint_100 pattern.uvscale
emissive.intensity emissive.basetint emissive.baseintensity emissive.emote.tint emissive.emote.intensity
emissive.scrolling.enabled! emissive.scrolling.scrollinguvset! emissive.scrolling.uscale emissive.scrolling.vscale
shading.transmittancescale shading.metallicoffset emissive.scrolling.uscrollspeed emissive.scrolling.vscrollspeed`.split(/\s+/);
const MAPS = `shading_basecolormap shading_specmap shading_normalmap shading_heightaomap shading_clothmap
customization_primaryblendmask customization_secondaryblendmask customization_numbersmap emissive_map
shading_transmittancemap`.split(/\s+/);
const fieldNames = new Map(FIELDS.map((f) => [symbol(f.replace('!', '')), [f.replace('!', ''), f.endsWith('!')]]));
const mapNames = new Map(MAPS.map((m) => [symbol(m), m]));

export function readMaterial(u8) {
  const b = new Bytes(u8);
  if (b.length < 0x1a8) return null;
  const shading = b.sym(0x190);
  if (shading !== SUIT && shading !== VISOR) return null;
  const size = b.size(0x30), fields = b.size(0x90), maps = b.size(0x180), padded = Math.ceil(size / 8) * 8;
  const out = { visor: shading === VISOR, values: {}, maps: {} };
  // The table naming the constants: found by what its rows must look like.
  const fits = (at) => {
    if (at < size + 0x100 || at + 16 * fields > b.length) return false;
    for (let i = 0; i < fields; i++) {
      const e = at + 16 * i, len = b.u32(e + 12) & 0xffff;
      if (!b.u32(e + 4) || ![4, 8, 12, 16].includes(len) || b.u32(e + 8) + len > size) return false;
    }
    return true;
  };
  let table = -1;
  for (let k = 0; k <= 64 && table < 0; k++) table = [0x1a8 + padded + 4 * k, 0x1a8 + padded - 4 * k].find(fits) ?? -1;
  if (table > 0) {
    for (let i = 0; i < fields; i++) {
      const e = table + 16 * i, known = fieldNames.get(b.sym(e));
      if (!known) continue;
      const at = table - padded + b.u32(e + 8), n = (b.u32(e + 12) & 0xffff) / 4;
      out.values[known[0]] = known[1] ? b.u32(at) : n === 1 ? b.f32(at) : Array.from({ length: n }, (_, j) => b.f32(at + 4 * j));
    }
  }
  let best = 0, start = 0;
  for (const tail of [0, 8, 16]) {
    const at = b.length - 16 * maps - tail;
    let n = 0;
    for (let i = 0; at >= 0 && i < maps; i++) n += mapNames.has(b.sym(at + 16 * i));
    if (n > best) { best = n; start = at; }
  }
  for (let i = 0; best && i < maps; i++) {
    const name = mapNames.get(b.sym(start + 16 * i)), tex = b.sym(start + 16 * i + 8);
    if (name && tex !== NONE) out.maps[name] = tex;
  }
  return out;
}

/** The levels of detail a draw belongs to: a bit each, from the fifth up. One part can serve several. */
const levelsOf = (mask) => { const bits = Array.from({ length: 28 }, (_, i) => i + 4).filter((i) => mask >>> i & 1); return bits.length ? bits : [31 - Math.clz32(mask)]; };

const half = (h) => {
  const s = h >> 15 ? -1 : 1, e = h >> 10 & 31, m = h & 1023;
  return s * (e ? 2 ** (e - 15) * (1 + m / 1024) : m * 2 ** -24);
};

/**
 * Reads a model's coloured parts at its finest level of detail.
 * Returns {parts: [{position, normal, tangent, places: [4], joints, weights, index, material}], hook}.
 */
export async function readModel(pkg, name, level = 0) {
  const need = async (type) => new Bytes(await pkg.get(type, name) ?? (() => { throw new Error(`Model ${name} is not in this copy of the game.`); })());
  const [mesh, buf, scene] = await Promise.all([need(TYPES.mesh), need(TYPES.buffer), need(TYPES.scene)]);

  // Submeshes, then their draws, vertex layouts and index buffers.
  const count = mesh.u32(0);
  let o = 0x38;
  const subs = [];
  for (let i = 0; i < count; i++, o += 0x98) subs.push({ draws: mesh.u32(o + 4) });
  const total = subs.reduce((n, s) => n + s.draws, 0), draws = [];
  for (let d = 0; d < total; d++) {
    draws.push({ slot: mesh.i32(o - 8), entry: mesh.i32(o - 4), mask: mesh.u32(o + 0x40) });
    o += 0x40 + (d < total - 1 ? 0x30 : 0);
  }
  for (const s of subs) {
    const n = mesh.u32(o + 292);
    s.attrs = [];
    for (let i = 0; i < n; i++) {
      const [semantic, offset, format, components, usage, bytes, stream] = mesh.u8.subarray(o + 4 + 8 * i);
      s.attrs.push({ semantic, offset, format, components, usage, bytes, stream });
    }
    s.at0 = mesh.u32(o + 300); s.size0 = mesh.u32(o + 308); s.vertices = mesh.u32(o + 320);
    o += 336;
  }
  o += 16;
  for (const s of subs) { s.indexAt = mesh.u32(o); s.indices = mesh.u32(o + 4); s.indexSize = mesh.u32(o + 8); o += 16; }

  // The scene lists a material for each slot, then 24-byte entries that must agree.
  const slots = Math.max(...draws.map((d) => d.slot)) + 1;
  let list;
  for (let at = 0; at + 4 < scene.length && !list; at++) {
    const k = scene.u32(at);
    if (k < slots || k > 4096 || at + 8 + 8 * k > scene.length || !pkg.has(TYPES.material, scene.sym(at + 4))) continue;
    const found = Array.from({ length: k }, (_, i) => scene.sym(at + 4 + 8 * i));
    const entries = at + 8 + 8 * k;
    if (found.every((m) => pkg.has(TYPES.material, m)) && draws.every((d) => entries + 24 * d.entry + 24 <= scene.length && scene.sym(entries + 24 * d.entry + 8) === found[d.slot])) list = found;
  }
  if (!list) throw new Error(`The materials of model ${name} were not found.`);
  const materials = {};
  for (const m of new Set(list)) { const raw = await pkg.get(TYPES.material, m).catch((e) => console.warn(m, e)); if (raw?.length) materials[m] = readMaterial(raw); }

  let d = 0;
  const own = [];
  for (const s of subs) {
    const mine = draws.slice(d, d += s.draws).find((x) => materials[list[x.slot]]);
    if (mine) own.push({ ...s, name: list[mine.slot], material: materials[list[mine.slot]], levels: levelsOf(mine.mask) });
  }
  const levels = [...new Set(own.flatMap((s) => s.levels))].sort((a, b) => a - b);
  const wanted = levels[Math.min(level, levels.length - 1)];

  const parts = own.filter((s) => s.levels.includes(wanted)).map((s) => {
    const stride = [0, 1].map((k) => Math.max(0, ...s.attrs.filter((a) => a.stream === k).map((a) => a.offset + a.bytes)));
    const read = (a, n, get) => {
      const out = new Float32Array(s.vertices * n);
      const base = (a.stream ? s.at0 + s.size0 : s.at0) + a.offset;
      for (let i = 0; i < s.vertices; i++) for (let k = 0; k < n; k++) out[i * n + k] = get(base + i * stride[a.stream], k);
      return out;
    };
    const find = (f) => s.attrs.find(f);
    const f32 = (at, k) => buf.f32(at + 4 * k), snorm = (at, k) => Math.max(-1, buf.i16(at + 2 * k) / 32767), f16 = (at, k) => half(buf.u16(at + 2 * k));
    const position = read(find((a) => a.semantic === 0 && a.bytes === 12), 3, f32);
    const packed = (sem, n) => { const a = find((x) => x.semantic === sem && x.format === 5 && x.bytes === 8); return a && read(a, n, snorm); };
    const place = (u) => { const a = find((x) => x.semantic === 4 && x.usage === u && x.components === 2 && (x.format === 8 || x.format === 3)); return a && read(a, 2, a.format === 8 ? f32 : f16); };
    const uv0 = place(0) ?? new Float32Array(s.vertices * 2);
    const bytes = (sem) => { const a = find((x) => x.semantic === sem && x.components === 4 && x.bytes === 4); return a && read(a, 4, (at, k) => buf.u8[at + k]); };
    const index = new Uint32Array(s.indices);
    for (let i = 0; i < s.indices; i++) index[i] = s.indexSize === 2 ? buf.u16(s.indexAt + 2 * i) : buf.u32(s.indexAt + 4 * i);
    return { position, normal: packed(2, 3), tangent: packed(3, 4), places: [uv0, ...[1, 2, 3].map((k) => place(k) ?? uv0)], joints: bytes(5), weights: bytes(6), index, material: s.material, name: s.name };
  });
  return { parts, hook: findHook(scene) };
}

/** Where a body says its booster hangs: a joint, a turn and a place in the joint's space. */
function findHook(scene) {
  for (let i = 0; i + 16 <= scene.length; i++) {
    if (scene.u32(i + 4) !== 0x016b4b61 || scene.sym(i) !== BOOSTER_LOCATOR) continue;
    const at = i + 8 + scene.i32(i + 8); // counted from itself, either way
    if (!(at >= 0 && at + 0x28 <= scene.length)) continue;
    const v = Array.from({ length: 7 }, (_, k) => scene.f32(at + 8 + 4 * k));
    if (Math.abs(Math.hypot(...v.slice(0, 4)) - 1) < 1e-3 && v.slice(4).every((x) => Math.abs(x) < 2)) return { joint: scene.sym(at), turn: v.slice(0, 4), at: v.slice(4) };
  }
  return null;
}

// CSkeletonResource: arrays in this order after a fixed header.
const MEMBERS = [[0x40, 8], [0x80, 4], [0xb8, 4], [0xf0, 4], [0x128, 8], [0x160, 8], [0x198, 4], [0x1d0, 4], [0x208, 8], [0x240, 4], [0x278, 8], [0x2b0, 4], [0x2e8, 4], [0x320, 4], [0x358, 8], [0x398, 8], [0x3d8, 8], [0x418, 8], [0x468, 4]];

/** Joints as [{name, parent, turn, at, scale}], parents first or not. */
export function readSkeleton(u8) {
  const b = new Bytes(u8), align = (p, a) => Math.ceil(p / a) * a, found = {};
  let pos = 0x5e8;
  for (const [member, al] of MEMBERS) {
    const size = b.size(member + 8);
    if (!size) continue;
    pos = align(pos, al);
    found[member] = [pos, size];
    const start = pos;
    pos += size;
    if (member === 0x40) {
      for (let k = 0; k * 0x78 < size; k++) {
        const sub = b.size(start + k * 0x78 + 0x48);
        if (sub) pos = align(pos, 4) + sub;
      }
    }
  }
  const [bind, stride] = found[0xb8] ? [found[0xb8], 32] : [found[0xf0], 48], tree = found[0x160];
  if (!bind || !tree) throw new Error('The skeleton could not be read.');
  return Array.from({ length: tree[1] / 24 }, (_, i) => {
    const t = bind[0] + stride * i, f = (k) => b.f32(t + 4 * k);
    return { name: b.sym(tree[0] + 24 * i), parent: b.i32(tree[0] + 24 * i + 8), turn: [f(0), f(1), f(2), f(3)], at: [f(4), f(5), f(6)], scale: f(7) || 1 };
  });
}
