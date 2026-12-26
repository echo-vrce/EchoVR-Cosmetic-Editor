// Finding, replacing and swapping colours in artwork without wrecking its edges.
//
// Replacing "everything near red" leaves a halo, because the pixels along an
// edge are a blend of two colours. Here each pixel is explained as a blend of
// two of the picture's main colours, and those two are replaced instead.

import { hexToRgb, rgbToHex } from './tint.js';

const dist = (a, b) => {
  // Weighted towards how the eye sees differences ("redmean").
  const m = (a[0] + b[0]) / 2, r = a[0] - b[0], g = a[1] - b[1], u = a[2] - b[2];
  return Math.sqrt((2 + m / 256) * r * r + 4 * g * g + (2 + (255 - m) / 256) * u * u) / 3;
};

/** The main colours of ImageData, most used first: [{hex, rgb, share}]. */
export function palette(img, most = 8, near = 26) {
  const d = img.data, bins = new Map();
  let total = 0;
  const step = Math.max(1, Math.floor(d.length / 4 / 160000));
  for (let i = 0; i < d.length; i += 4 * step) {
    if (d[i + 3] < 24) continue;
    const w = d[i + 3] / 255, key = d[i] >> 3 << 10 | d[i + 1] >> 3 << 5 | d[i + 2] >> 3;
    let b = bins.get(key);
    if (!b) bins.set(key, b = [0, 0, 0, 0]);
    b[0] += d[i] * w; b[1] += d[i + 1] * w; b[2] += d[i + 2] * w; b[3] += w;
    total += w;
  }
  const list = [...bins.values()].map((b) => ({ rgb: [b[0] / b[3], b[1] / b[3], b[2] / b[3]], n: b[3] })).sort((a, b) => b.n - a.n);
  const picked = [];
  for (const c of list) {
    const like = picked.find((p) => dist(p.rgb, c.rgb) < near);
    if (like) { like.n += c.n; continue; }
    if (c.n / total < 0.004) continue;
    picked.push({ ...c });
  }
  // A colour that lies between two bigger ones is usually just their edge.
  const real = picked.filter((c, i) => {
    if (c.n / total > 0.05) return true;
    for (let a = 0; a < i; a++) for (let b = a + 1; b < i; b++) if (off(c.rgb, picked[a].rgb, picked[b].rgb).d < 14) return false;
    return true;
  });
  return real.slice(0, most).map((c) => ({ rgb: c.rgb.map(Math.round), hex: rgbToHex(...c.rgb), share: total ? c.n / total : 0 }));
}

/** Where p lies along a-b, and how far off it. */
function off(p, a, b) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], len = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / len)) : 0;
  return { t, d: dist(p, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]) };
}

/**
 * Replaces colours in ImageData in place.
 * @param pairs [{from: hex, to: hex | null}], null meaning see-through. Colours of the picture that stay must be listed too, with to = from.
 * @param opts.reach how unlike a listed colour a pixel may be and still count (0..255)
 * @param opts.shading keep light and dark within a replaced area
 * @param opts.hard no blends at all: every pixel becomes one of the colours
 */
export function recolour(img, pairs, { reach = 255, shading = false, hard = false } = {}) {
  if (!pairs.length || pairs.every((p) => p.to === p.from)) return img;
  const from = pairs.map((p) => hexToRgb(p.from));
  const to = pairs.map((p) => (p.to === null ? null : hexToRgb(p.to)));
  const same = pairs.map((p) => p.to === p.from);
  const d = img.data, memo = new Map();
  const solve = (p) => {
    let a = 0, best = Infinity;
    from.forEach((f, i) => { const x = dist(p, f); if (x < best) { best = x; a = i; } });
    let b = a, t = 0, d1 = best;
    if (!hard && best > 3) {
      from.forEach((f, i) => {
        if (i === a) return;
        const q = off(p, from[a], f);
        if (q.d < d1 - 1.5) { d1 = q.d; b = i; t = q.t; }
      });
    }
    if (d1 > reach || (same[a] && same[b] && !hard)) return null;
    const ta = to[a], tb = to[b];
    if (!ta && !tb) return [0, 0, 0, 0];
    const alpha = (ta ? 1 - t : 0) + (tb ? t : 0);
    const mix = !ta ? tb : !tb ? ta : [0, 1, 2].map((i) => ta[i] + (tb[i] - ta[i]) * t);
    if (shading) {
      const base = [0, 1, 2].map((i) => from[a][i] + (from[b][i] - from[a][i]) * t);
      const l = 0.3 * (p[0] - base[0]) + 0.59 * (p[1] - base[1]) + 0.11 * (p[2] - base[2]);
      return [...mix.map((v) => Math.max(0, Math.min(255, v + l))), alpha];
    }
    return [...mix, alpha];
  };
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const key = d[i] << 16 | d[i + 1] << 8 | d[i + 2];
    let r = memo.get(key);
    if (r === undefined) { r = solve([d[i], d[i + 1], d[i + 2]]); if (memo.size < 400000) memo.set(key, r); }
    if (!r) continue;
    d[i] = r[0]; d[i + 1] = r[1]; d[i + 2] = r[2]; d[i + 3] *= r[3];
  }
  return img;
}

/** The new colour for one flat colour (shapes and text), or itself. */
export function recolourFlat(hex, pairs, reach = 60) {
  let best = null, d = reach;
  const rgb = hexToRgb(hex);
  for (const p of pairs) { const x = dist(rgb, hexToRgb(p.from)); if (x < d) { d = x; best = p; } }
  return best ? best.to : hex;
}

/** Adjustments, each a function of ImageData and its amounts. */
export const ADJUST = {
  hue: { name: 'Hue and saturation', fields: [['Hue', -180, 180, 0], ['Saturation', -100, 100, 0], ['Lightness', -100, 100, 0]],
    run(img, [h, s, l]) {
      each(img, (r, g, b) => {
        let [H, S, L] = toHsl(r, g, b);
        H = (H + h / 360 + 1) % 1; S = clamp(S * (1 + s / 100)); L = clamp(l > 0 ? L + (1 - L) * l / 100 : L * (1 + l / 100));
        return fromHsl(H, S, L);
      });
    } },
  levels: { name: 'Brightness and contrast', fields: [['Brightness', -100, 100, 0], ['Contrast', -100, 100, 0]],
    run(img, [b, c]) { const k = c >= 0 ? 1 + c / 25 : 1 + c / 100; each(img, (...p) => p.map((v) => (v - 128) * k + 128 + b * 1.28)); } },
  threshold: { name: 'Two colours (threshold)', fields: [['Level', 1, 254, 128]],
    run(img, [t], { a = '#ff0000', b = '#0000ff' }) { const A = hexToRgb(a), B = hexToRgb(b); each(img, (r, g, u) => { const m = clamp((0.3 * r + 0.59 * g + 0.11 * u - t) / 14 + 0.5); return A.map((v, i) => B[i] + (v - B[i]) * m); }); } },
  posterize: { name: 'Fewer colours (posterize)', fields: [['Steps', 2, 12, 4]], run(img, [n]) { each(img, (...p) => p.map((v) => Math.round(v / 255 * (n - 1)) / (n - 1) * 255)); } },
  invert: { name: 'Invert', fields: [], run(img) { each(img, (...p) => p.map((v) => 255 - v)); } },
  grey: { name: 'Black and white', fields: [], run(img) { each(img, (r, g, b) => { const v = 0.3 * r + 0.59 * g + 0.11 * b; return [v, v, v]; }); } },
  harden: { name: 'Sharpen edges', fields: [['Strength', 0, 100, 60]], run(img, [k]) { const d = img.data, s = 1 + k / 8; for (let i = 3; i < d.length; i += 4) d[i] = (d[i] - 128) * s + 128; } },
};
const clamp = (v) => Math.max(0, Math.min(1, v));
function each(img, f) { const d = img.data; for (let i = 0; i < d.length; i += 4) if (d[i + 3]) { const r = f(d[i], d[i + 1], d[i + 2]); d[i] = r[0]; d[i + 1] = r[1]; d[i + 2] = r[2]; } }

export function toHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const x = Math.max(r, g, b), n = Math.min(r, g, b), l = (x + n) / 2, c = x - n;
  if (!c) return [0, 0, l];
  const h = x === r ? ((g - b) / c + 6) % 6 : x === g ? (b - r) / c + 2 : (r - g) / c + 4;
  return [h / 6, c / (1 - Math.abs(2 * l - 1)), l];
}
export function fromHsl(h, s, l) {
  const a = s * Math.min(l, 1 - l), f = (n) => { const k = (n + h * 12) % 12; return (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255; };
  return [f(0), f(8), f(4)];
}
export function toHsv(r, g, b) { const [h, s, l] = toHsl(r, g, b), v = l + s * Math.min(l, 1 - l); return [h, v ? 2 * (1 - l / v) : 0, v]; }
export function fromHsv(h, s, v) { const l = v * (1 - s / 2), m = Math.min(l, 1 - l); return fromHsl(h, m ? (v - l) / m : 0, l); }
