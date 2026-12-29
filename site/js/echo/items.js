// The cosmetics in the player's own copy: to look at, to wear, to start from.

import { Bytes, symbol, NONE } from './symbol.js';
import { TYPES } from './package.js';
import { readTexture, decode } from './texture.js';
import { TINTS, LIGHTS } from '../stock.js';

const TABLE = ['32f30fe361939dee', '43934c379cf1e366'];
const KINDS = { tag: 'tag', banner: 'banner', pip: 'pip', emblem: 'decal', pattern: 'pattern', medal: 'medal', emote: 'emote', chassis: 'chassis', booster: 'booster', bracer: 'bracer', title: 'title' };
const SWAP = 0x100, TINT_SWAP = new Set();
const hex = (c) => (c ? '#' + c : c);

// Known without the game: names and numbers.
const plain = {
  tint: TINTS.map(([id, name, a, b]) => ({ id, name, kind: 'tint', primary: hex(a), secondary: hex(b) })),
  emissive: LIGHTS.map(([id, name, colors, rate, picture]) => ({ id, name, kind: 'emissive', colors: colors.map(hex), rate, picture })),
};

/**
 * Where a banner has the middles of its emblem and its medal, in its own pixels. Each banner names them itself,
 * and R15OverrideBannerShapeNode moves both there. They count from the top of a canvas that starts 304 above the flag.
 */
function places(b, o) {
  const [x, y, , , mx, my] = [400, 404, 408, 412, 416, 420].map((k) => b.f32(o + k));
  return [x, y, mx, my].every((v) => v > 0 && v < 4400) ? { emblem: [x, y - 304], medal: [mx, my - 304] } : null;
}

/** {tag: [{id, name, kind, picture, frames, thumb, models, swap}], …} */
export async function readItems(pkg) {
  const out = { ...plain };
  if (!pkg) return out;
  const u8 = await pkg.get(...TABLE);
  if (!u8) return out;
  for (const k of Object.keys(KINDS)) out[k] = [];
  const b = new Bytes(u8), listed = b.size(48), n = listed && listed < 5000 ? listed : 941, by = new Map(Object.entries(KINDS).map(([k, v]) => [symbol(v), k])), tint = symbol('tint');
  const text = (o) => { let s = ''; for (let i = 0; i < 64 && u8[o + i]; i++) s += String.fromCharCode(u8[o + i]); return s.trim(); };
  let extra = 56 + 664 * n;
  for (let i = 0; i < n; i++) {
    const o = 56 + 664 * i, size = b.size(o + 440) + b.size(o + 496), at = extra, type = b.sym(o + 104), kind = by.get(type), id = text(o + 40);
    if (size > 0 && size < 1e5) extra += size;
    if (type === tint && b.u32(o + 0x18) & SWAP) TINT_SWAP.add(id);
    if (!kind) continue;
    const item = { id, name: text(o + 168) || id, kind, swap: !!(b.u32(o + 0x18) & SWAP) };
    if (kind === 'title') { if (item.name !== 'None') out.title.push({ ...item, text: item.name }); continue; }
    const pic = b.sym(o + 320), thumb = b.sym(o + 128), there = (t) => t !== NONE && pkg.has(TYPES.texture, t);
    if (['chassis', 'booster', 'bracer'].includes(kind)) {
      if (id.includes('ranger')) continue;
      item.models = [0x278, 0x290].map((k) => b.sym(o + k)); // as others see it
      item.models = item.models.filter((m) => m !== NONE && pkg.has(TYPES.mesh, m));
      if (!item.models.length) continue;
      item.picture = there(thumb) ? thumb : null;
    } else if (kind === 'emote') {
      item.frames = size > 0 && size < 1e5 && at + size <= u8.length ? Array.from({ length: size >> 3 }, (_, j) => b.sym(at + 8 * j)).filter(there) : [];
      if (!item.frames.length) continue;
      item.picture = item.frames[item.frames.length >> 1];
    } else { if (!there(pic)) continue; item.picture = pic; }
    if (kind === 'pattern' && size >= 8 && at + 8 <= u8.length && there(b.sym(at))) item.grey = b.sym(at); // for tags and banners
    if (kind === 'banner') item.at = places(b, o);
    out[kind].push(item);
  }
  out.tint = out.tint.map((t) => ({ ...t, swap: TINT_SWAP.has(t.id) }));
  return out;
}

const toCanvas = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d').putImageData(img, 0, 0); return c; };
/** A stock picture as a canvas, no smaller than `least` if there is a choice. `read` handles kinds only a graphics card can. */
export async function picture(pkg, name, least = 4096, opaque = true, read = null) {
  const t = await readTexture(pkg, name, 4096);
  if (!t) throw new Error('That picture is not in this copy of the game.');
  let img;
  try { img = decode(t, least); } catch (e) { if (!read) throw e; img = read(t); }
  // Tinted art hides colour under low alpha that a canvas would lose, and the game ignores that alpha.
  if (opaque) for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  return toCanvas(img);
}
