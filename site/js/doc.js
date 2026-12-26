// A design: its layers and how they are drawn.

import { KINDS, isArt } from './tint.js';
import { shapePath, SHAPES } from './shapes.js';

let count = 0;
export const newId = () => Date.now().toString(36) + (count++).toString(36) + Math.random().toString(36).slice(2, 6);

export const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
export const contextOf = (c) => c.getContext('2d', { willReadFrequently: false });

export const FONTS = [
  ['Impact, "Arial Narrow Bold", sans-serif', 'Impact'], ['"Arial Black", "Helvetica Neue", sans-serif', 'Arial Black'], ['"Bahnschrift", "DIN Alternate", "Roboto Condensed", sans-serif', 'Bahnschrift'],
  ['Arial, Helvetica, sans-serif', 'Arial'], ['"Trebuchet MS", sans-serif', 'Trebuchet'], ['Verdana, sans-serif', 'Verdana'], ['"Franklin Gothic Medium", "Arial Narrow", sans-serif', 'Franklin Gothic'],
  ['Consolas, "Courier New", monospace', 'Consolas'], ['Georgia, serif', 'Georgia'], ['"Palatino Linotype", Palatino, serif', 'Palatino'], ['"Segoe Script", "Brush Script MT", cursive', 'Script'], ['"Comic Sans MS", "Chalkboard SE", cursive', 'Comic Sans'],
];

export const solid = (c) => ({ type: 'solid', a: c, b: '#0000ff', angle: 0, size: 40, amount: 50 });
const common = (type, name) => ({
  id: newId(), type, name, visible: true, locked: false, opacity: 1, blend: 'source-over', clip: false,
  x: 0, y: 0, w: 100, h: 100, rot: 0, flipX: false, flipY: false, fill: solid('#ff0000'),
  outline: { on: false, color: '#0000ff', size: 12 }, shadow: { on: false, color: '#000000', blur: 0, x: 10, y: 10 },
});
export const makeShape = (shape, props = {}) => ({ ...common('shape', SHAPES[shape][0]), shape, corner: 30, ...props });
export const makeText = (text, props = {}) => fitText({ ...common('text', 'Text'), text, font: FONTS[0][0], size: 200, bold: false, italic: false, spacing: 0, lineHeight: 1, align: 'center', arc: 0, stretch: 1, ...props });
export const makePixels = (canvas, props = {}) => ({ ...common('pixels', 'Pixels'), canvas, w: canvas.width, h: canvas.height, ...props });

export function makeDoc(kind, props = {}) {
  const k = KINDS[kind];
  const doc = { id: newId(), kind, name: `My ${k.name.toLowerCase()}`, changed: Date.now(), clean: true };
  if (isArt(kind)) {
    doc.bg = kind === 'pattern' ? '#ff0000' : kind === 'emote' ? '#000000' : null;
    doc.frames = [{ layers: [] }];
    doc.frame = 0;
    if (kind === 'emote') doc.fps = 15;
  }
  if (kind === 'tint') Object.assign(doc, { primary: '#1b4f72', secondary: '#f4a340' });
  if (kind === 'emissive') Object.assign(doc, { colors: ['#ff3b6b', '#3bc9ff'], rate: 100, name: 'My emissive' });
  if (kind === 'title') Object.assign(doc, { text: 'Zero-G Menace', description: '' });
  return Object.assign(doc, props);
}
/** Five blocks: the tint's two colours and three the game mixes out of them. */
export function testDoc(kind, five) {
  const { w, h } = KINDS[kind], down = h > w, long = down ? h : w, at = (i) => Math.round(long * i / five.length);
  const doc = makeDoc(kind, { name: `${KINDS[kind].name} colour test`, clean: false });
  doc.frames[0].layers = five.map(([c, name], i) => { const size = at(i + 1) - at(i), mid = at(i) + size / 2; return makeShape('rect', { name, fill: solid(c), ...(down ? { x: w / 2, y: mid, w, h: size } : { x: mid, y: h / 2, w: size, h }) }); });
  return doc;
}
export const layersOf = (doc) => doc.frames[doc.frame].layers;

/** A copy that can be kept: pixels are shared, since painting always starts on a fresh canvas. */
export const copyLayer = (l) => ({ ...l, fill: { ...l.fill }, outline: { ...l.outline }, shadow: { ...l.shadow } });
export const copyFrames = (frames) => frames.map((f) => ({ layers: f.layers.map(copyLayer) }));

// Text.

const measure = canvasOf(1, 1).getContext('2d');
const fontOf = (l) => `${l.italic ? 'italic ' : ''}${l.bold ? 'bold ' : ''}${l.size}px ${l.font}`;
function setFont(g, l) { g.font = fontOf(l); g.letterSpacing = `${l.spacing / 100 * l.size}px`; g.textBaseline = 'alphabetic'; g.textAlign = 'left'; }
function lines(l) {
  setFont(measure, l);
  return l.text.split('\n').map((t) => { const m = measure.measureText(t || ' '); return { t, w: Math.max(1, m.width - (t.length ? l.spacing / 100 * l.size : 0)) }; });
}
/** Sets a text layer's box from what it says. */
export function fitText(l) {
  const all = lines(l), widest = Math.max(...all.map((x) => x.w));
  l.w = widest * l.stretch;
  l.h = l.size * (0.78 + (all.length - 1) * l.lineHeight);
  if (l.arc) { const a = Math.abs(l.arc) * Math.PI / 180, r = widest / a; l.h += r * (1 - Math.cos(Math.min(a, Math.PI * 2) / 2)); if (a > Math.PI) l.w = 2 * r * l.stretch; }
  return l;
}
/** Calls draw(text, x, y) for every run of a text layer, with the context turned along its arc. */
function eachRun(g, l, draw) {
  const all = lines(l), arc = l.arc * Math.PI / 180;
  setFont(g, l);
  const top = l.size * 0.74 - (l.size * (0.78 + (all.length - 1) * l.lineHeight)) / 2 + l.size * 0.02;
  all.forEach(({ t, w }, i) => {
    const y = top + i * l.size * l.lineHeight;
    if (!arc) {
      const widest = l.w / l.stretch;
      draw(t, l.align === 'left' ? -widest / 2 : l.align === 'right' ? widest / 2 - w : -w / 2, y);
      return;
    }
    const r = Math.max(...all.map((x) => x.w)) / arc, sag = Math.abs(r) * (1 - Math.cos(Math.min(Math.abs(arc), Math.PI * 2) / 2)) / 2 * Math.sign(arc);
    let at = -w / 2;
    for (const ch of t) {
      const cw = measure.measureText(ch).width;
      g.save();
      g.translate(0, r - sag);
      g.rotate((at + cw / 2) / r);
      draw(ch, -cw / 2, y - r);
      g.restore();
      at += cw;
    }
  });
}

// Fills.

export const FILLS = { solid: 'Solid', linear: 'Gradient', radial: 'Round gradient', stripes: 'Stripes', dots: 'Dots', checks: 'Checks', zigzag: 'Zigzag', halftone: 'Halftone fade', scan: 'Scan lines', hex: 'Honeycomb' };
const tiles = new Map();
function tile(f) {
  const key = [f.type, f.a, f.b, f.amount].join();
  let c = tiles.get(key);
  if (c) return c;
  c = canvasOf(128, 128);
  const g = c.getContext('2d'), k = f.amount / 100;
  g.fillStyle = f.a; g.fillRect(0, 0, 128, 128); g.fillStyle = f.b; g.strokeStyle = f.b;
  if (f.type === 'stripes' || f.type === 'scan') g.fillRect(0, 0, 128, 128 * k);
  if (f.type === 'checks') { g.fillRect(0, 0, 64, 64); g.fillRect(64, 64, 64, 64); }
  if (f.type === 'dots') for (const [x, y] of [[32, 32], [96, 96]]) { g.beginPath(); g.arc(x, y, 6 + 38 * k, 0, 7); g.fill(); }
  if (f.type === 'zigzag') { g.lineWidth = 8 + 56 * k; g.lineJoin = 'miter'; for (const y of [0, 128]) { g.beginPath(); g.moveTo(-64, y + 64); g.lineTo(0, y); g.lineTo(64, y + 64); g.lineTo(128, y); g.lineTo(192, y + 64); g.stroke(); } }
  if (f.type === 'hex') {
    c.width = 111; c.height = 192; // two rows of a 64-high honeycomb
    g.fillStyle = f.a; g.fillRect(0, 0, 111, 192); g.strokeStyle = f.b; g.lineWidth = 3 + 26 * k;
    for (const [x, y] of [[55.5, 0], [0, 96], [111, 96], [55.5, 192]]) { g.beginPath(); for (let i = 0; i < 6; i++) { const a = (i * 60 - 90) * Math.PI / 180; g.lineTo(x + 64 * Math.cos(a), y + 64 * Math.sin(a)); } g.closePath(); g.stroke(); }
  }
  if (tiles.size > 60) tiles.clear();
  tiles.set(key, c);
  return c;
}
/** A canvas fill style for a box of w x h centred on 0, 0. */
export function fillStyle(g, f, w, h) {
  if (f.type === 'solid') return f.a;
  const r = f.angle * Math.PI / 180;
  if (f.type === 'linear') {
    const half = (Math.abs(w * Math.sin(r)) + Math.abs(h * Math.cos(r))) / 2, x = Math.sin(r) * half, y = -Math.cos(r) * half, m = f.amount / 100, q = g.createLinearGradient(x, y, -x, -y);
    q.addColorStop(Math.max(0, m - 0.5), f.a); q.addColorStop(Math.min(1, m + 0.5), f.b);
    return q;
  }
  if (f.type === 'radial') { const q = g.createRadialGradient(0, 0, 0, 0, 0, Math.max(w, h) / 2); q.addColorStop(Math.max(0, f.amount / 50 - 1), f.a); q.addColorStop(Math.min(1, f.amount / 50 + 0.001), f.b); return q; }
  if (f.type === 'halftone') return halftone(g, f, w, h);
  const t = tile(f), p = g.createPattern(t, 'repeat'), s = f.size / 128;
  p.setTransform(new DOMMatrix().rotate(f.angle).scale(s, s));
  return p;
}
function halftone(g, f, w, h) {
  const key = ['h', f.a, f.b, f.angle, f.size, f.amount, w, h].join();
  let c = tiles.get(key);
  if (!c) {
    const k = Math.min(1, 1024 / Math.max(w, h)), q = (c = canvasOf(w * k, h * k)).getContext('2d'), r = f.angle * Math.PI / 180, step = Math.max(4, f.size * k * 0.7), half = (Math.abs(w * Math.sin(r)) + Math.abs(h * Math.cos(r))) / 2 * k;
    q.fillStyle = f.a; q.fillRect(0, 0, c.width, c.height); q.fillStyle = f.b; q.beginPath();
    for (let j = 0, y = 0; y < c.height + step; j++, y += step * 0.5) for (let x = j % 2 ? step / 2 : 0; x < c.width + step; x += step) {
      const u = ((x - c.width / 2) * -Math.sin(r) + (y - c.height / 2) * Math.cos(r)) / half / 2 + 0.5, s = Math.max(0, Math.min(1, u + f.amount / 100 - 0.5)) * step * 0.74;
      if (s > 0.3) { q.moveTo(x + s, y); q.arc(x, y, s, 0, 7); }
    }
    q.fill();
    if (tiles.size > 60) tiles.clear();
    tiles.set(key, c);
  }
  const p = g.createPattern(c, 'no-repeat');
  p.setTransform(new DOMMatrix().translate(-w / 2, -h / 2).scale(w / c.width, h / c.height));
  return p;
}

// Layers.

/** Doc coordinates from a layer's own (centred on 0, 0). */
export const matrixOf = (l) => new DOMMatrix().translate(l.x, l.y).rotate(l.rot).scale(l.flipX ? -1 : 1, l.flipY ? -1 : 1);

const silhouettes = new WeakMap();
function silhouette(canvas, colour) {
  let c = silhouettes.get(canvas);
  if (c?.colour !== colour) {
    c = canvasOf(canvas.width, canvas.height);
    c.colour = colour;
    const g = c.getContext('2d');
    g.drawImage(canvas, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = colour; g.fillRect(0, 0, c.width, c.height);
    silhouettes.set(canvas, c);
  }
  return c;
}

/** Draws one layer's content, without opacity or blending. */
function drawContent(g, l) {
  g.save();
  g.transform(...((m) => [m.a, m.b, m.c, m.d, m.e, m.f])(matrixOf(l)));
  const o = l.outline, zoom = Math.hypot(g.getTransform().a, g.getTransform().b);
  const cast = (on) => {
    g.shadowColor = on && l.shadow.on ? l.shadow.color : 'transparent';
    if (on && l.shadow.on) { g.shadowBlur = l.shadow.blur * zoom; g.shadowOffsetX = l.shadow.x * zoom; g.shadowOffsetY = l.shadow.y * zoom; }
  };
  g.lineJoin = 'round'; g.lineCap = 'round';
  const outlined = o.on && o.size > 0;
  if (l.type === 'shape') {
    const p = shapePath(l.shape, l.w, l.h, l.corner);
    cast(true);
    if (outlined) { g.strokeStyle = o.color; g.lineWidth = 2 * o.size; g.stroke(p); g.fillStyle = o.color; if (l.shape !== 'ring' && l.shape !== 'frame') g.fill(p, 'evenodd'); cast(false); }
    g.fillStyle = fillStyle(g, l.fill, l.w, l.h);
    g.fill(p, 'evenodd');
  } else if (l.type === 'text') {
    g.scale(l.stretch, 1);
    cast(true);
    if (outlined) { g.strokeStyle = o.color; g.lineWidth = 2 * o.size; eachRun(g, l, (t, x, y) => g.strokeText(t, x, y)); cast(false); }
    g.fillStyle = l.arc ? l.fill.type === 'solid' ? l.fill.a : fillStyle(g, l.fill, l.w / l.stretch, l.h) : fillStyle(g, l.fill, l.w / l.stretch, l.h);
    eachRun(g, l, (t, x, y) => g.fillText(t, x, y));
  } else if (l.canvas) {
    const box = [-l.w / 2, -l.h / 2, l.w, l.h];
    cast(true);
    g.imageSmoothingEnabled = l.smooth !== false; g.imageSmoothingQuality = 'high';
    if (outlined) {
      const s = silhouette(l.canvas, o.color);
      const rings = Math.max(1, Math.ceil(o.size / 40));
      for (let q = 1; q <= rings; q++) { const r = o.size * q / rings, n = Math.max(12, Math.min(48, Math.round(r * zoom * 3))); for (let i = 0; i < n; i++) { g.drawImage(s, box[0] + r * Math.cos(i * 2 * Math.PI / n), box[1] + r * Math.sin(i * 2 * Math.PI / n), box[2], box[3]); cast(false); } }
    }
    g.drawImage(l.canvas, ...box);
  }
  g.restore();
}

const spare = [];
function borrow(w, h) { const c = spare.pop() ?? canvasOf(w, h); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } else { const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h); } return c; }
const giveBack = (c) => { if (spare.length < 4) spare.push(c); };

/** Draws layers into g, whose transform maps the design to its canvas. */
export function drawLayers(g, layers, { skip } = {}) {
  const at = g.getTransform(), { width: w, height: h } = g.canvas;
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i], clipped = [];
    while (layers[i + 1]?.clip) clipped.push(layers[++i]);
    if (!l.visible || l === skip) continue;
    const shown = clipped.filter((c) => c.visible && c !== skip);
    if (!shown.length && l.blend === 'source-over' && (l.opacity === 1 || (!l.outline.on && !l.shadow.on))) {
      g.globalAlpha = l.opacity;
      drawContent(g, l);
      g.globalAlpha = 1;
      continue;
    }
    // A layer with others clipped to it, or a blend, is made on its own first.
    const c = borrow(w, h), q = c.getContext('2d');
    q.setTransform(at);
    drawContent(q, l);
    for (const x of shown) {
      const c2 = borrow(w, h), q2 = c2.getContext('2d');
      q2.setTransform(at);
      drawContent(q2, x);
      q.save(); q.setTransform(1, 0, 0, 1, 0, 0);
      q2.setTransform(1, 0, 0, 1, 0, 0); q2.globalCompositeOperation = 'destination-in'; q2.drawImage(c, 0, 0); q2.globalCompositeOperation = 'source-over';
      q.globalAlpha = x.opacity; q.globalCompositeOperation = x.blend === 'source-over' ? 'source-atop' : x.blend;
      q.drawImage(c2, 0, 0);
      q.restore();
      giveBack(c2);
    }
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = l.opacity; g.globalCompositeOperation = l.blend;
    g.drawImage(c, 0, 0);
    g.restore();
    giveBack(c);
  }
}

export function corners(l) { const m = matrixOf(l); return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => { const p = m.transformPoint({ x: x * l.w / 2, y: y * l.h / 2 }); return [p.x, p.y]; }); }
export function bounds(l) { const p = corners(l), x = p.map((q) => q[0]), y = p.map((q) => q[1]); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; }

/** On patterns, what sticks out at one edge comes in at the other. */
export function wrapped(doc, layers) {
  const k = KINDS[doc.kind];
  if (!k.tiles || doc.wrap === false) return layers;
  const out = [];
  for (let i = 0; i < layers.length; i++) {
    const group = [layers[i]];
    while (layers[i + 1]?.clip) group.push(layers[++i]);
    const o = (group[0].outline.on ? group[0].outline.size : 0) + (group[0].shadow.on ? group[0].shadow.blur + Math.abs(group[0].shadow.x) + Math.abs(group[0].shadow.y) : 0), b = bounds(group[0]);
    for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) {
      if ((dx || dy) && (b[0] - o + dx * k.w >= k.w - 1 || b[2] + o + dx * k.w <= 1 || b[1] - o + dy * k.h >= k.h - 1 || b[3] + o + dy * k.h <= 1)) continue;
      for (const l of group) out.push(dx || dy ? { ...l, x: l.x + dx * k.w, y: l.y + dy * k.h } : l);
    }
  }
  return out;
}

/** The whole design as a canvas, `scale` times its real size. */
export function flatten(doc, { scale = 1, frame = doc.frame, layers = doc.frames[frame].layers, bg = doc.bg } = {}) {
  const { w, h } = KINDS[doc.kind], c = canvasOf(w * scale, h * scale), g = c.getContext('2d');
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height); }
  g.setTransform(c.width / w, 0, 0, c.height / h, 0, 0);
  drawLayers(g, wrapped(doc, layers));
  g.setTransform(1, 0, 0, 1, 0, 0);
  return c;
}

/** One layer turned into pixels the size of the design. */
export function toPixels(doc, layer) {
  const { w, h } = KINDS[doc.kind], c = canvasOf(w, h);
  drawLayers(c.getContext('2d'), [{ ...layer, opacity: 1, blend: 'source-over', clip: false, visible: true }]);
  return makePixels(c, { id: layer.id, name: layer.name, x: w / 2, y: h / 2, opacity: layer.opacity, blend: layer.blend, clip: layer.clip, visible: layer.visible });
}
export const isFullPixels = (doc, l) => l.type === 'pixels' && l.canvas.width === KINDS[doc.kind].w && l.canvas.height === KINDS[doc.kind].h && !l.rot && !l.flipX && !l.flipY && l.w === l.canvas.width && l.h === l.canvas.height && l.x === l.w / 2 && l.y === l.h / 2 && !l.outline.on && !l.shadow.on;

// Saving: pixels as PNG data URLs, the rest as it is.

const toUrl = (c) => new Promise((done) => c.toBlob((b) => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsDataURL(b); }));
export async function fromUrl(url) {
  const bmp = await createImageBitmap(await (await fetch(url)).blob(), { premultiplyAlpha: 'default', colorSpaceConversion: 'none' });
  const c = canvasOf(bmp.width, bmp.height);
  c.getContext('2d').drawImage(bmp, 0, 0);
  return c;
}
const packed = new WeakMap(); // canvases never change once they are in a layer that is saved
export async function pack(doc) {
  const out = { ...doc };
  if (doc.frames) out.frames = await Promise.all(doc.frames.map(async (f) => ({ layers: await Promise.all(f.layers.map(async (l) => {
    if (!l.canvas) return l;
    if (!packed.has(l.canvas)) packed.set(l.canvas, await toUrl(l.canvas));
    const { canvas, ...rest } = l;
    return { ...rest, png: packed.get(canvas) };
  })) })));
  return out;
}
export async function unpack(data) {
  if (!KINDS[data?.kind]) throw new Error('This is not a design from this site.');
  const doc = { ...makeDoc(data.kind), ...data };
  if (data.frames) doc.frames = await Promise.all(data.frames.map(async (f) => ({ layers: await Promise.all((f.layers ?? []).map(async (l) => {
    const base = l.type === 'text' ? makeText('') : l.type === 'pixels' ? common('pixels', 'Pixels') : makeShape('rect');
    const { png, ...rest } = l, full = { ...base, ...rest };
    if (png) { if (!png.startsWith('data:image/')) throw new Error('This design holds a picture that is not embedded.'); full.canvas = await fromUrl(png); }
    return full;
  })) })));
  doc.frame = Math.min(doc.frame ?? 0, (doc.frames?.length ?? 1) - 1);
  return doc;
}
