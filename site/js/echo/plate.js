// What floats over a player's head: title, name, and the tag with its pip and
// emblem. Places, sizes and lettering are the game's own: canvas
// e0c230a7e461f3e5 of 960 x 320 pixels, drawn on a plate of 1 x 0.333 metres
// whose foot is 0.25 m above the head's joint and which always faces you.

import { Bytes } from './symbol.js';
import { readTexture, decode } from './texture.js';
import { tinted } from '../tint.js';

export const PLATE = { w: 1, h: 0.333, over: 0.25, joint: 'dc009aa0b878fd03' };
const FONT = ['5e70da6eb739f0dc', 'dbcd462f8d9f0512'];
const STOCK = { tag: '80fc24f947ffa5a4', pip: 'e8869acba2b43cea' };
const RIGHT = 82; // the script moves this canvas so far to the right
const NAME = { blue: [0.439, 0.8098, 1], orange: [1, 0.659, 0.247], none: [1, 1, 1] };
const GREY = [0.784, 0.784, 0.784];

async function readFont(pkg, read) {
  const b = new Bytes(await pkg.get(...FONT)), faces = b.size(0x50);
  let at = 0xe8 + faces * 152 + 8;
  for (let k = 0; k < faces; k++) at += 32 * b.size(0xe8 + k * 152 + 0x50);
  const n = b.size(0xa0), glyphs = new Map(), i16 = (o) => b.u16(o) << 16 >> 16;
  for (let k = 0; k < n; k++, at += 32) glyphs.set(b.u32(at), { x: b.u16(at + 4), y: b.u16(at + 6), w: b.u16(at + 8), h: b.u16(at + 10), left: i16(at + 16), up: i16(at + 18), step: i16(at + 20) });
  const tex = await readTexture(pkg, b.sym(0xe0), 8192);
  if (!tex) throw new Error('The game\'s lettering was not found.');
  return { px: b.u32(0x58), ascent: b.u32(0x5c) | 0, descent: b.u32(0x60) | 0, glyphs, atlas: read(tex) };
}

const toCanvas = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d').putImageData(img, 0, 0); return c; };

export class Plate {
  static async load(pkg, read) {
    const p = new Plate();
    p.font = await readFont(pkg, read).catch((e) => (console.warn(e), null));
    p.stock = {};
    for (const [k, name] of Object.entries(STOCK)) {
      const t = await readTexture(pkg, name, 1024).catch(() => null);
      p.stock[k] = t && toCanvas(decode(t));
    }
    return p;
  }

  /** Letters, from the distances in the game's font sheet. */
  write(g, text, [x0, y0, x1, y1], size, rgb, k) {
    if (!text) return;
    const colour = rgb.map((v) => Math.round(v * 255)), f = this.font;
    if (!f) {
      g.fillStyle = `rgb(${colour})`; g.font = `${size * k}px "Bahnschrift", "DIN Alternate", sans-serif`; g.textBaseline = 'middle';
      g.fillText(text, x0 * k, (y0 + y1) / 2 * k);
      return;
    }
    const s = size / f.px * k, line = (f.ascent - f.descent) * s, base = y0 * k + ((y1 - y0) * k - line) / 2 + f.ascent * s;
    const a = f.atlas, at = (x, y, c) => a.data[4 * (Math.min(a.height - 1, Math.max(0, y)) * a.width + Math.min(a.width - 1, Math.max(0, x))) + c];
    let pen = x0 * k;
    for (const ch of text) {
      const q = f.glyphs.get(ch.codePointAt(0)) ?? f.glyphs.get(63);
      if (!q) continue;
      const left = pen + q.left * s, top = base - q.up * s, X = Math.floor(left), Y = Math.floor(top), w = Math.ceil(left + q.w * s) - X, h = Math.ceil(top + q.h * s) - Y;
      pen += q.step * s;
      if (w < 1 || h < 1 || !q.w) continue;
      const field = new Float32Array((w + 1) * (h + 1));
      for (let j = 0; j <= h; j++) for (let i = 0; i <= w; i++) {
        const u = q.x + Math.max(0.5, Math.min(q.w - 0.5, (X + i + 0.5 - left) / s)) - 0.5, v = q.y + Math.max(0.5, Math.min(q.h - 0.5, (Y + j + 0.5 - top) / s)) - 0.5, ui = Math.floor(u), vi = Math.floor(v), fu = u - ui, fv = v - vi;
        const c = [0, 1, 2].map((n) => (at(ui, vi, n) * (1 - fu) + at(ui + 1, vi, n) * fu) * (1 - fv) + (at(ui, vi + 1, n) * (1 - fu) + at(ui + 1, vi + 1, n) * fu) * fv);
        field[j * (w + 1) + i] = Math.max(Math.min(c[0], c[1]), Math.min(Math.max(c[0], c[1]), c[2])) / 255 - 0.5;
      }
      const img = new ImageData(w, h);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        // The edge is one pixel wide, whatever the size.
        const o = j * (w + 1) + i, d = field[o], slope = Math.hypot(field[o + 1] - d, field[o + w + 1] - d) || 1e-4;
        const p = 4 * (j * w + i);
        img.data[p] = colour[0]; img.data[p + 1] = colour[1]; img.data[p + 2] = colour[2];
        img.data[p + 3] = 255 * Math.max(0, Math.min(1, d / Math.max(slope, 1e-3) + 0.5));
      }
      const c = toCanvas(img);
      g.drawImage(c, X, Y);
    }
  }

  /** worn: {tag, pip, emblem} canvases as the game stores them, or nothing, and `grey`, the worn pattern's grey copy; words: {name, title}. */
  draw(worn, words, tint, team) {
    const k = 2, c = this.canvas ??= Object.assign(document.createElement('canvas'), { width: 960 * k, height: 320 * k }), g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = 'high';
    const layer = (kind, x, y, w, h) => {
      const pic = worn[kind] ?? this.stock[kind];
      if (pic) g.drawImage(tinted(pic, kind, tint, { clean: false, baked: true, pattern: worn.grey }), (x + RIGHT) * k, y * k, w * k, h * k);
    };
    layer('tag', 223, 141, 576, 144);
    layer('pip', 79, 141, 300, 144);
    layer('emblem', 117, 163, 100, 100);
    const rgb = NAME[team ?? 'none'], long = words.name.length >= 17, left = 79 + RIGHT;
    this.write(g, words.title, [left, 0, left + 700, 44], 38, GREY, k);
    if (long) this.write(g, words.name, [84 + RIGHT, 44, 605 + RIGHT, 104], 42, rgb, k);
    else this.write(g, words.name, [left, 32, 611 + RIGHT, 110], 52, rgb, k);
    g.fillStyle = `rgba(${rgb.map((v) => Math.round(v * 255))},0.8)`;
    g.fillRect((84 + RIGHT) * k, 118.6 * k, 696 * k, 7 * k);
    return c;
  }
}
