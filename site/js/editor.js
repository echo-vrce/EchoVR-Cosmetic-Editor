// The drawing surface: view, tools, selection and history. Panels talk to it
// through its methods and listen to `change` and `select`.

import { KINDS, tinted, hexToRgb } from './tint.js';
import { recolour, recolourFlat, palette, ADJUST } from './colour.js';
import { bounds, corners, wrapped, canvasOf, copyFrames, copyLayer, drawLayers, flatten, layersOf, makeShape, makeText, makePixels, matrixOf, fitText, newId, solid, toPixels, isFullPixels } from './doc.js';
import { settings } from './store.js';

export const TOOLS = {
  move: ['Move', 'V', 'move'], brush: ['Draw', 'B', 'brush'], eraser: ['Erase', 'E', 'eraser'], bucket: ['Fill', 'G', 'bucket'],
  shape: ['Shape', 'U', 'shape'], text: ['Text', 'T', 'text'], swap: ['Recolour brush', 'R', 'swap'], pick: ['Pick colour', 'I', 'pick'],
  marquee: ['Select box', 'M', 'marquee', true], ellipse: ['Select circle', 'O', 'ellipse', true], lasso: ['Lasso', 'L', 'lasso', true], wand: ['Magic wand', 'W', 'wand', true], gradient: ['Gradient', 'D', 'gradient', true],
  hand: ['Pan', 'H', 'hand'], zoom: ['Zoom', 'Z', 'zoom'],
};
const SELECTS = ['marquee', 'ellipse', 'lasso', 'wand'];
const rad = Math.PI / 180;

export class Editor extends EventTarget {
  constructor(doc, stage) {
    super();
    this.doc = doc; this.stage = stage;
    this.kind = KINDS[doc.kind];
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'surface'; this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', 'Drawing');
    stage.append(this.canvas);
    this.g = this.canvas.getContext('2d');
    this.picked = new Set();
    this.tool = 'move'; this.view = 'game'; this.backdrop = '#3a3f47'; this.repeat = !!this.kind.tiles;
    this.past = []; this.future = [];
    this.o = { colour: this.kind.full ? '#ff8a3c' : '#ff0000', size: Math.round(this.kind.w / 24), hard: 100, opacity: 100, smooth: 40, shape: 'star', tolerance: 24, contiguous: true, all: true, feather: 0, second: this.kind.full ? '#ffffff' : '#0000ff', gradient: 'linear' };
    this.zoom = 1; this.x = 0; this.y = 0;
    this.snap = true;
    this.listen();
    this.resize = new ResizeObserver(() => { const first = !this.sized; this.sized = true; first ? this.fit() : this.paint(); });
    this.resize.observe(stage);
  }
  destroy() { this.resize.disconnect(); this.stopPlay(); this.gone = true; removeEventListener('keyup', this.onKeyUp); }

  get layers() { return layersOf(this.doc); }
  get layer() { return this.layers.find((l) => l.id === this.main && this.picked.has(l.id)) ?? null; }
  get chosen() { return this.layers.filter((l) => this.picked.has(l.id)); }
  tint = () => settings.tint;

  // History. A step keeps layers by value and shares their pixels, which are never drawn on once kept.
  state() { return { frames: copyFrames(this.doc.frames), frame: this.doc.frame, bg: this.doc.bg, fps: this.doc.fps, clean: this.doc.clean, picked: [...this.picked], main: this.main, mask: this.mask, outline: this.outline }; }
  restore(s) { const { picked, main, mask, outline, ...doc } = s; Object.assign(this.doc, doc, { frames: copyFrames(doc.frames) }); this.picked = new Set(picked); this.main = main; this.mask = mask; this.outline = outline; }
  /** Call before changing anything. `tag`: changes in a row with the same tag are one step. */
  keep(tag) {
    if (tag && this.lastTag === tag) return;
    this.lastTag = tag;
    this.past.push(this.state());
    this.future.length = 0;
    let bytes = 0;
    const seen = new Set();
    for (let i = this.past.length - 1; i >= 0; i--) {
      for (const f of this.past[i].frames) for (const l of f.layers) if (l.canvas && !seen.has(l.canvas)) { seen.add(l.canvas); bytes += l.canvas.width * l.canvas.height * 4; }
      if (bytes > 7e8 || this.past.length - i > 80) { this.past.splice(0, i + 1); break; }
    }
  }
  settle() { this.lastTag = null; }
  undo() { this.step(this.past, this.future); }
  redo() { this.step(this.future, this.past); }
  step(from, to) { if (!from.length) return; this.lastTag = null; to.push(this.state()); this.restore(from.pop()); this.changed(); this.emit('select'); }
  emit(name) { this.dispatchEvent(new Event(name)); }
  changed() { this.dirty = true; this.version = (this.version ?? 0) + 1; this.paint(); this.emit('change'); }

  select(ids, main = ids.at(-1)) { this.picked = new Set(ids); this.main = main; this.lastTag = null; this.paint(); this.emit('select'); }

  // Layers.

  addLayer(l, keep = true) {
    if (keep) this.keep();
    const at = this.layer ? this.layers.indexOf(this.layer) + 1 : this.layers.length;
    this.layers.splice(at, 0, l);
    this.select([l.id]);
    this.changed();
    return l;
  }
  middle() { return [this.kind.w / 2, this.kind.h / 2]; }
  addShape(id) { const [x, y] = this.middle(), s = Math.min(this.kind.w, this.kind.h) * 0.55; this.setTool('move'); return this.addLayer(makeShape(id, { x, y, w: s, h: s, fill: solid(this.o.colour) })); }
  addText(text = 'TEXT') { const [x, y] = this.middle(), l = makeText(text, { x, y, size: Math.round(Math.min(this.kind.h * 0.5, this.kind.w * 0.24)), fill: solid(this.o.colour) }); if (l.w > this.kind.w * 0.9) { l.size *= this.kind.w * 0.9 / l.w; l.size = Math.round(l.size); fitText(l); } this.setTool('move'); return this.addLayer(l); }
  async addPicture(source, name = 'Picture', cover = false) {
    const bmp = source instanceof Blob ? await createImageBitmap(source, { colorSpaceConversion: 'none' }).catch(() => fromSvg(source)) : source;
    const most = 2 * Math.max(this.kind.w, this.kind.h), k0 = Math.min(1, most / Math.max(bmp.width, bmp.height)), c = canvasOf(bmp.width * k0, bmp.height * k0), g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const [x, y] = this.middle(), k = (cover ? Math.max : Math.min)(this.kind.w / c.width, this.kind.h / c.height) * (cover ? 1 : c.width === this.kind.w ? 1 : 0.9);
    this.setTool('move');
    return this.addLayer(makePixels(c, { name, x, y, w: c.width * k, h: c.height * k }));
  }
  remove() {
    if (this.mask && this.layer) return this.clearSelected();
    if (!this.picked.size) return;
    this.keep();
    this.doc.frames[this.doc.frame].layers = this.layers.filter((l) => !this.picked.has(l.id) || l.locked);
    this.select([]);
    this.changed();
  }
  duplicate() {
    if (!this.picked.size) return;
    this.keep();
    const d = Math.round(this.kind.w / 50), all = this.layers, ids = [];
    for (const l of this.chosen) { const n = { ...copyLayer(l), id: newId(), x: l.x + d, y: l.y + d }; ids.push(n.id); all.splice(all.indexOf(l) + 1, 0, n); }
    this.select(ids); this.changed();
  }
  copy() { this.clip = this.chosen.map(copyLayer); return this.clip.length; }
  paste() { if (!this.clip?.length) return; this.keep(); const ids = this.clip.map((l) => { const n = { ...copyLayer(l), id: newId() }; this.layers.push(n); return n.id; }); this.select(ids); this.changed(); }
  reorder(id, to) { const all = this.layers, from = all.findIndex((l) => l.id === id); if (from < 0 || to === from) return; this.keep(); const [l] = all.splice(from, 1); all.splice(Math.max(0, Math.min(all.length, to)), 0, l); this.changed(); }
  shift(by) { const l = this.layer; if (!l) return; const i = this.layers.indexOf(l); this.reorder(l.id, by === Infinity ? this.layers.length - 1 : by === -Infinity ? 0 : Math.max(0, Math.min(this.layers.length - 1, i + by))); }
  set(props, tag, layers = this.chosen) {
    this.keep(tag);
    for (const l of layers) { for (const [k, v] of Object.entries(props)) l[k] = v && typeof v === 'object' && !(v instanceof Element) ? { ...l[k], ...v } : v; if (l.type === 'text') fitText(l); }
    this.changed();
  }
  align(h, v) {
    this.keep();
    const { w: W, h: H } = this.kind;
    for (const l of this.chosen) { const b = bounds(l); if (h !== null) l.x += [0 - b[0], W / 2 - (b[0] + b[2]) / 2, W - b[2]][h]; if (v !== null) l.y += [0 - b[1], H / 2 - (b[1] + b[3]) / 2, H - b[3]][v]; }
    this.changed();
  }
  fitLayer(cover) { const l = this.layer; if (!l) return; this.keep(); const k = (cover ? Math.max : Math.min)(this.kind.w / l.w, this.kind.h / l.h); if (l.type === 'text') { l.size *= k; fitText(l); } else { l.w *= k; l.h *= k; } [l.x, l.y] = this.middle(); l.rot = 0; this.changed(); }
  rasterize(l = this.layer) { if (!l || isFullPixels(this.doc, l)) return l; this.keep(); return this.swapIn(l, toPixels(this.doc, l)); }
  swapIn(l, n) { this.layers[this.layers.indexOf(l)] = n; this.changed(); return n; }
  merge(all) {
    const list = all ? this.layers.filter((l) => l.visible) : this.picked.size > 1 ? this.chosen : [this.layers[this.layers.indexOf(this.layer) - 1], this.layer].filter(Boolean);
    if (list.length < 2) return;
    this.keep();
    const c = canvasOf(this.kind.w, this.kind.h);
    drawLayers(c.getContext('2d'), list);
    const n = makePixels(c, { name: all ? 'Everything' : list[0].name, x: this.kind.w / 2, y: this.kind.h / 2 }), at = this.layers.indexOf(list[0]);
    const rest = this.layers.filter((l) => !list.includes(l));
    rest.splice(Math.min(at, rest.length), 0, n);
    this.doc.frames[this.doc.frame].layers = rest;
    this.select([n.id]); this.changed();
  }

  // Colours of the whole design, or of the chosen layers.

  colours(scope = this.layers) {
    const { w, h } = this.kind;
    return palette(pixelsOf(flatten(this.doc, { scale: Math.min(1, 420 / Math.max(w, h)), layers: scope })), 12);
  }
  /** Replaces colours everywhere; `base` is the state to start from, so it can be called again while choosing. */
  recolour(pairs, opts = {}, base) {
    if (base) this.restore(base);
    const only = opts.layers && new Set(opts.layers), change = (c) => { const n = recolourFlat(c, pairs, Math.min(60, opts.reach ?? 60)); return n; };
    for (const f of opts.frames === false ? [this.doc.frames[this.doc.frame]] : this.doc.frames) {
      f.layers = f.layers.filter((l) => {
        if (only && !only.has(l.id)) return true;
        if (l.type !== 'pixels') {
          const a = change(l.fill.a), b = change(l.fill.b), solidGone = l.fill.type === 'solid' && a === null;
          if (solidGone && !l.outline.on) return false;
          l.fill.a = a ?? '#000000'; l.fill.b = b ?? '#000000';
        } else {
          const c = canvasOf(l.canvas.width, l.canvas.height), g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(l.canvas, 0, 0);
          const img = g.getImageData(0, 0, c.width, c.height);
          recolour(img, pairs, opts);
          g.putImageData(img, 0, 0);
          l.canvas = this.mask ? this.masked(l, c) : c;
        }
        for (const e of [l.outline, l.shadow]) if (e.on) { const n = change(e.color); if (n === null) e.on = false; else e.color = n; }
        return true;
      });
    }
    if (!only && this.doc.bg) { const n = change(this.doc.bg); this.doc.bg = n; }
    this.changed();
  }
  /** Runs an adjustment on the chosen layer (or its selected part) from `base`. */
  adjust(id, amounts, base, extra = {}) {
    if (base) this.restore(base);
    for (let l of this.chosen) {
      if (l.type !== 'pixels') l = this.layers[this.layers.indexOf(l)] = toPixels(this.doc, l);
      const c = canvasOf(l.canvas.width, l.canvas.height), g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(l.canvas, 0, 0);
      const img = g.getImageData(0, 0, c.width, c.height);
      ADJUST[id].run(img, amounts, extra);
      g.putImageData(img, 0, 0);
      l.canvas = this.mask ? this.masked(l, c) : c;
    }
    this.changed();
  }

  // Selection: a canvas the size of the design whose alpha says how much is selected.

  setMask(c, how = 'new') {
    this.keep();
    if (c && this.mask && how !== 'new') {
      const m = canvasOf(this.kind.w, this.kind.h), g = m.getContext('2d');
      g.drawImage(this.mask, 0, 0);
      g.globalCompositeOperation = { add: 'source-over', cut: 'destination-out', cross: 'destination-in' }[how];
      g.drawImage(c, 0, 0);
      c = m;
    }
    this.mask = c; this.outline = c && trace(c);
    if (c && !this.outline) this.mask = null;
    this.paint(); this.emit('select');
  }
  selectAll() { const c = canvasOf(this.kind.w, this.kind.h); c.getContext('2d').fillRect(0, 0, c.width, c.height); this.setMask(c); }
  invertMask() { const c = canvasOf(this.kind.w, this.kind.h), g = c.getContext('2d'); g.fillRect(0, 0, c.width, c.height); if (this.mask) { g.globalCompositeOperation = 'destination-out'; g.drawImage(this.mask, 0, 0); } this.setMask(c); }
  maskFromLayer() { if (!this.layer) return; const c = canvasOf(this.kind.w, this.kind.h); drawLayers(c.getContext('2d'), [{ ...this.layer, opacity: 1, blend: 'source-over', visible: true, clip: false }]); this.setMask(c); }
  growMask(px) {
    if (!this.mask) return;
    const c = canvasOf(this.kind.w, this.kind.h), g = c.getContext('2d'), n = 32, r = Math.abs(px);
    const spread = (src, to) => { for (let i = 0; i < n; i++) to.drawImage(src, r * Math.cos(i * 2 * Math.PI / n), r * Math.sin(i * 2 * Math.PI / n)); to.drawImage(src, 0, 0); };
    if (px > 0) spread(this.mask, g);
    else { const inv = canvasOf(c.width, c.height), q = inv.getContext('2d'); q.fillRect(0, 0, c.width, c.height); q.globalCompositeOperation = 'destination-out'; q.drawImage(this.mask, 0, 0); g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'destination-out'; spread(inv, g); }
    this.setMask(c);
  }
  featherMask(px) { if (!this.mask) return; const c = canvasOf(this.kind.w, this.kind.h), g = c.getContext('2d'); g.filter = `blur(${px}px)`; g.drawImage(this.mask, 0, 0); this.setMask(c); }
  /** The mask as layer `l`'s own pixels see it. */
  maskFor(l) {
    if (isFullPixels(this.doc, l)) return this.mask;
    const c = canvasOf(l.canvas.width, l.canvas.height), g = c.getContext('2d'), m = new DOMMatrix().scale(c.width / l.w, c.height / l.h).translate(l.w / 2, l.h / 2).multiply(matrixOf(l).inverse());
    g.setTransform(m); g.drawImage(this.mask, 0, 0);
    return c;
  }
  /** `fresh` inside the selection, what layer l had outside it. */
  masked(l, fresh) {
    const m = this.maskFor(l), out = canvasOf(fresh.width, fresh.height), g = out.getContext('2d'), f = canvasOf(fresh.width, fresh.height), q = f.getContext('2d');
    g.drawImage(l.canvas, 0, 0); g.globalCompositeOperation = 'destination-out'; g.drawImage(m, 0, 0);
    q.drawImage(fresh, 0, 0); q.globalCompositeOperation = 'destination-in'; q.drawImage(m, 0, 0);
    g.globalCompositeOperation = 'lighter'; g.drawImage(f, 0, 0);
    return out;
  }
  clearSelected() { let l = this.layer; this.keep(); if (l.type !== 'pixels') l = this.swapIn(l, toPixels(this.doc, l)); const c = canvasOf(l.canvas.width, l.canvas.height); l.canvas = this.masked(l, c); this.changed(); }
  /** The selected part of the chosen layer as a layer of its own. */
  lift(cut) {
    if (!this.mask) return this.duplicate();
    this.keep();
    const src = this.chosen.length ? this.chosen : this.layers, c = canvasOf(this.kind.w, this.kind.h), g = c.getContext('2d');
    drawLayers(g, src); g.globalCompositeOperation = 'destination-in'; g.drawImage(this.mask, 0, 0);
    if (cut && this.layer) { let l = this.layer; if (l.type !== 'pixels') l = this.swapIn(l, toPixels(this.doc, l)); l.canvas = this.masked(l, canvasOf(l.canvas.width, l.canvas.height)); }
    this.mask = this.outline = null;
    this.addLayer(makePixels(c, { name: 'Cut-out', x: c.width / 2, y: c.height / 2 }), false);
  }
  fillWith(colour) {
    this.keep();
    const { w, h } = this.kind, c = canvasOf(w, h), g = c.getContext('2d');
    let l = this.layer;
    if (l && l.type !== 'pixels' && !this.mask) { l.fill = solid(colour); return this.changed(); }
    if (l && l.type === 'pixels' && !isFullPixels(this.doc, l)) l = this.swapIn(l, toPixels(this.doc, l));
    if (l?.type === 'pixels') g.drawImage(l.canvas, 0, 0);
    const q = canvasOf(w, h), k = q.getContext('2d');
    k.fillStyle = colour; k.fillRect(0, 0, w, h);
    if (this.mask) { k.globalCompositeOperation = 'destination-in'; k.drawImage(this.mask, 0, 0); }
    g.drawImage(q, 0, 0);
    if (l?.type === 'pixels') { l.canvas = c; this.changed(); } else this.addLayer(makePixels(q, { name: 'Fill', x: w / 2, y: h / 2 }), false);
  }

  // Frames of an emote.

  get frame() { return this.doc.frame; }
  goFrame(i) { this.settle(); this.doc.frame = (i + this.doc.frames.length) % this.doc.frames.length; const n = this.layers.at(-1); this.select(n ? [n.id] : []); this.dirty = true; this.paint(); this.emit('frame'); }
  addFrame(copy = true) { this.keep(); const f = copy ? { layers: this.layers.map((l) => ({ ...copyLayer(l), id: newId() })) } : { layers: [] }; this.doc.frames.splice(this.doc.frame + 1, 0, f); this.doc.frame++; this.picked.clear(); this.changed(); this.emit('frame'); }
  dropFrame() { if (this.doc.frames.length < 2) return; this.keep(); this.doc.frames.splice(this.doc.frame, 1); this.doc.frame = Math.min(this.doc.frame, this.doc.frames.length - 1); this.picked.clear(); this.changed(); this.emit('frame'); }
  moveFrame(by) { const to = this.doc.frame + by; if (to < 0 || to >= this.doc.frames.length) return; this.keep(); const [f] = this.doc.frames.splice(this.doc.frame, 1); this.doc.frames.splice(to, 0, f); this.doc.frame = to; this.changed(); this.emit('frame'); }
  play() { if (this.timer) return this.stopPlay(); this.timer = setInterval(() => { this.doc.frame = (this.doc.frame + 1) % this.doc.frames.length; this.dirty = true; this.paint(); this.emit('frame'); }, 1000 / this.doc.fps); this.emit('frame'); }
  stopPlay() { clearInterval(this.timer); this.timer = null; this.emit('frame'); }
  /** Makes frames in which the chosen layers move. */
  animate(how, n) {
    this.keep();
    const base = this.layers.map(copyLayer), ids = new Set(this.picked.size ? this.picked : base.map((l) => l.id)), W = this.kind.w;
    this.doc.frames = Array.from({ length: n }, (_, i) => {
      const t = i / n, s = Math.sin(t * 2 * Math.PI);
      return { layers: base.map((b) => {
        const l = { ...copyLayer(b), id: i ? newId() : b.id };
        if (!ids.has(b.id)) return l;
        const scale = (kx, ky = kx) => { if (l.type === 'text' && kx === ky) { l.size *= kx; fitText(l); } else { l.w *= kx; l.h *= ky; } };
        if (how === 'bounce') l.y -= Math.abs(Math.sin(t * Math.PI)) * W * 0.16;
        if (how === 'float') l.y += s * W * 0.05;
        if (how === 'spin') l.rot += t * 360;
        if (how === 'wobble') l.rot += s * 14;
        if (how === 'pulse') scale(1 + 0.16 * s);
        if (how === 'shake') { l.x += [0, 1, -1, 0.7, -0.6, 0.3][i % 6] * W * 0.035; l.y += [0, -0.5, 0.6, 0.4, -0.7, 0.2][i % 6] * W * 0.02; }
        if (how === 'slide') l.x = ((l.x + t * W * 1.6 + W * 0.3) % (W * 1.6)) - W * 0.3;
        if (how === 'blink' && l.type !== 'text') scale(1, t > 0.75 && t < 0.92 ? 0.08 : 1);
        if (how === 'fade') l.opacity *= 0.5 + 0.5 * Math.cos(t * 2 * Math.PI);
        if (how === 'glitch') { const r = Math.sin(i * 91.7) ; l.x += (Math.abs(r) > 0.6 ? r : 0) * W * 0.09; l.visible = l.visible && i % 7 !== 5; }
        if (how === 'type' && l.type === 'text') { const full = l.text; l.text = full.slice(0, Math.min(full.length, Math.floor(t * (full.length + 3)) + 1)); const w0 = l.w; fitText(l); l.x += (l.w - w0) / 2; }
        return l;
      }) };
    });
    this.doc.frame = 0;
    this.changed(); this.emit('frame');
    if (!this.timer) this.play();
  }

  // View.

  fit() { const r = this.stage.getBoundingClientRect(), pad = r.width < 600 ? 24 : 56; this.zoom = Math.min((r.width - pad * 2) / this.kind.w, (r.height - pad * 2) / this.kind.h); this.x = (r.width - this.kind.w * this.zoom) / 2; this.y = (r.height - this.kind.h * this.zoom) / 2; this.dirty = true; this.paint(); this.emit('view'); }
  zoomTo(z, x = this.stage.clientWidth / 2, y = this.stage.clientHeight / 2) { z = Math.max(0.02, Math.min(16, z)); this.x = x - (x - this.x) * z / this.zoom; this.y = y - (y - this.y) * z / this.zoom; this.zoom = z; this.dirty = true; this.paint(); this.emit('view'); }
  toDoc(e) { const r = this.canvas.getBoundingClientRect(); return [(e.clientX - r.left - this.x) / this.zoom, (e.clientY - r.top - this.y) / this.zoom]; }

  paint() { if (this.queued || this.gone) return; this.queued = true; requestAnimationFrame(() => { this.queued = false; if (!this.gone) this.render(); }); }

  /** The design at the size it is seen, tinted if the view says so. */
  compose() {
    const dpr = Math.min(2, devicePixelRatio || 1), { w, h } = this.kind;
    let scale = Math.min(1, this.zoom * dpr);
    if (this.drag || this.stroke) scale = Math.min(scale, 1400 / Math.max(w, h));
    const c = this.sheet ??= canvasOf(1, 1), cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    const g = c.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cw, ch);
    if (this.doc.bg) { g.fillStyle = this.doc.bg; g.fillRect(0, 0, cw, ch); }
    g.setTransform(cw / w, 0, 0, ch / h, 0, 0);
    drawLayers(g, wrapped(this.doc, this.stroke ? this.layers.map((l) => (l.id === this.stroke.layer.id ? { ...l, canvas: this.stroke.canvas } : l)) : this.layers));
    g.setTransform(1, 0, 0, 1, 0, 0);
    this.dirty = false;
    if (this.view === 'raw' || this.kind.full) { this.shown = c; return; }
    const t = tinted(c, this.doc.kind, settings.tint, { clean: this.doc.clean, pattern: this.pattern });
    const s = this.sheet2 ??= canvasOf(1, 1);
    if (s.width !== cw || s.height !== ch) { s.width = cw; s.height = ch; }
    const q = s.getContext('2d');
    q.globalCompositeOperation = 'copy'; q.drawImage(t, 0, 0);
    this.shown = s;
  }

  render() {
    const dpr = Math.min(2, devicePixelRatio || 1), W = this.stage.clientWidth, H = this.stage.clientHeight, c = this.canvas, g = this.g;
    if (!W || !H) return;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    if (this.dirty || !this.shown) this.compose();
    const { w, h } = this.kind, z = this.zoom;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.save();
    if (this.repeat && this.kind.tiles) {
      g.globalAlpha = 0.45;
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (i || j) g.drawImage(this.shown, this.x + i * w * z, this.y + j * h * z, w * z, h * z);
      g.globalAlpha = 1;
    } else { g.beginPath(); g.rect(this.x, this.y, w * z, h * z); this.checker(g); }
    g.imageSmoothingEnabled = z * dpr < 3; g.imageSmoothingQuality = 'high';
    g.drawImage(this.shown, this.x, this.y, w * z, h * z);
    if (this.kind.glow && this.onion && !this.timer && this.doc.frames.length > 1) { g.globalAlpha = 0.25; g.globalCompositeOperation = 'lighter'; g.drawImage(flatten(this.doc, { frame: (this.doc.frame - 1 + this.doc.frames.length) % this.doc.frames.length, bg: null }), this.x, this.y, w * z, h * z); }
    g.restore();
    g.strokeStyle = '#ffffff30'; g.lineWidth = 1; g.strokeRect(this.x - 0.5, this.y - 0.5, w * z + 1, h * z + 1);
    this.overlay(g);
  }
  checker(g) {
    if (this.backdrop !== 'checker') { g.fillStyle = this.backdrop; g.fill(); return; }
    if (!this.tiles) { const t = canvasOf(20, 20), q = t.getContext('2d'); q.fillStyle = '#55595f'; q.fillRect(0, 0, 20, 20); q.fillStyle = '#6b7077'; q.fillRect(0, 0, 10, 10); q.fillRect(10, 10, 10, 10); this.tiles = g.createPattern(t, 'repeat'); }
    g.fillStyle = this.tiles; g.fill();
  }

  overlay(g) {
    const z = this.zoom;
    const two = (draw, dash = []) => { g.setLineDash([]); g.strokeStyle = '#000c'; g.lineWidth = 3; draw(); g.setLineDash(dash); g.strokeStyle = '#fff'; g.lineWidth = 1.25; draw(); g.setLineDash([]); };
    if (this.guides) { g.strokeStyle = '#ff5ca8'; g.lineWidth = 1; for (const [v, at] of this.guides) { g.beginPath(); if (v) { g.moveTo(this.x + at * z, 0); g.lineTo(this.x + at * z, this.stage.clientHeight); } else { g.moveTo(0, this.y + at * z); g.lineTo(this.stage.clientWidth, this.y + at * z); } g.stroke(); } }
    if (this.outline) { g.save(); g.translate(this.x, this.y); g.scale(z, z); g.lineWidth = 1 / z; g.strokeStyle = '#000'; g.stroke(this.outline); g.strokeStyle = '#fff'; g.setLineDash([6 / z, 6 / z]); g.stroke(this.outline); g.restore(); }
    if (this.path) { g.save(); g.translate(this.x, this.y); g.scale(z, z); two(() => { g.lineWidth /= z; g.beginPath(); this.path(g); g.stroke(); }); g.restore(); }
    if (this.tool === 'move' && !this.timer) {
      for (const l of this.chosen) {
        const p = corners(l).map(([x, y]) => [this.x + x * z, this.y + y * z]);
        two(() => { g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.stroke(); });
      }
      if (this.layer && this.picked.size === 1 && !this.layer.locked) for (const [x, y, id] of this.handles()) {
        g.beginPath();
        if (id === 'rot') g.arc(x, y, 6, 0, 7); else g.rect(x - 4.5, y - 4.5, 9, 9);
        g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 1.5; g.fill(); g.stroke();
      }
    }
    if (this.cursor && ['brush', 'eraser', 'swap'].includes(this.tool)) { const r = Math.max(1.5, this.o.size * z / 2); two(() => { g.beginPath(); g.arc(...this.cursor, r, 0, 7); g.stroke(); }); }
  }
  handles() {
    const l = this.layer, z = this.zoom, p = corners(l).map(([x, y]) => [this.x + x * z, this.y + y * z]), mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], out = [];
    p.forEach((q, i) => out.push([...q, 'c' + i]));
    const top = mid(p[0], p[1]), low = mid(p[3], p[2]), d = Math.hypot(top[0] - low[0], top[1] - low[1]) || 1;
    if (Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]) > 40 && d > 40) [[0, 1], [1, 2], [2, 3], [3, 0]].forEach(([a, b], i) => out.push([...mid(p[a], p[b]), 'e' + i]));
    out.push([top[0] + (top[0] - low[0]) / d * 26, top[1] + (top[1] - low[1]) / d * 26, 'rot']);
    return out;
  }

  /** The topmost layer drawn at a point of the design. */
  hit(x, y) {
    const c = this.probe ??= canvasOf(3, 3), g = c.getContext('2d', { willReadFrequently: true });
    for (let i = this.layers.length - 1; i >= 0; i--) {
      const l = this.layers[i];
      if (!l.visible || l.locked) continue;
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 3, 3);
      const k = Math.min(1, this.zoom);
      g.setTransform(k, 0, 0, k, 1.5 - x * k, 1.5 - y * k);
      drawLayers(g, [{ ...l, clip: false, opacity: 1, blend: 'source-over', shadow: { ...l.shadow, on: false } }]);
      if (g.getImageData(1, 1, 1, 1).data[3] > 40) return l;
    }
    return null;
  }

  // Pointer.

  setTool(t) { this.tool = t; this.path = null; this.canvas.dataset.tool = t; this.paint(); this.emit('tool'); }

  listen() {
    const c = this.canvas, fingers = new Map();
    this.canvas.dataset.tool = this.tool;
    let pinch = null;
    c.addEventListener('pointerdown', (e) => {
      c.focus({ preventScroll: true });
      c.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, [e.offsetX, e.offsetY]);
      if (fingers.size === 2) { this.cancel(); const [a, b] = [...fingers.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; return; }
      if (this.timer) this.stopPlay();
      const pan = e.button === 1 || this.space || this.tool === 'hand';
      if (pan) { this.drag = { pan: true, at: [e.offsetX, e.offsetY] }; c.classList.add('grabbing'); return; }
      if (e.button) return;
      this.down(e, ...this.toDoc(e));
    });
    c.addEventListener('pointermove', (e) => {
      this.cursor = e.pointerType === 'touch' ? null : [e.offsetX, e.offsetY];
      if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.offsetX, e.offsetY]);
      if (pinch && fingers.size === 2) { const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; this.x += m[0] - pinch.m[0]; this.y += m[1] - pinch.m[1]; this.zoomTo(this.zoom * d / pinch.d, ...m); pinch = { d, m }; return; }
      if (this.drag?.pan) { this.x += e.offsetX - this.drag.at[0]; this.y += e.offsetY - this.drag.at[1]; this.drag.at = [e.offsetX, e.offsetY]; return this.paint(); }
      if (this.drag) return this.moveTo(e);
      if (this.tool === 'move') { const n = this.handleAt(e.offsetX, e.offsetY); c.style.cursor = n ? (n === 'rot' ? 'grab' : 'nwse-resize') : ''; } else c.style.cursor = '';
      if (['brush', 'eraser', 'swap'].includes(this.tool)) this.paint();
    });
    const up = (e) => { fingers.delete(e.pointerId); if (fingers.size < 2) pinch = null; c.classList.remove('grabbing'); const d = this.drag; this.drag = null; if (d && !d.pan) this.up(e, d); else if (d) this.dirty = true; this.paint(); };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', () => { this.cursor = null; this.paint(); });
    c.addEventListener('wheel', (e) => { e.preventDefault(); if (e.ctrlKey || e.metaKey || !e.shiftKey && Math.abs(e.deltaX) < 1) this.zoomTo(this.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), e.offsetX, e.offsetY); else { this.x -= e.deltaX || e.deltaY; this.paint(); } }, { passive: false });
    c.addEventListener('dblclick', (e) => { const l = this.tool === 'move' && this.hit(...this.toDoc(e)); if (l?.type === 'text') this.emit('edittext'); });
    this.onKeyUp = (e) => { if (e.code === 'Space') { this.space = false; c.classList.remove('grab'); } };
    addEventListener('keyup', this.onKeyUp);
  }
  cancel() { if (this.stroke) { this.stroke = null; this.dirty = true; } else if (this.drag?.kept) { this.restore(this.past.pop()); this.dirty = true; } this.drag = this.path = this.guides = null; this.paint(); }
  handleAt(x, y) { if (!this.layer || this.picked.size !== 1 || this.layer.locked) return null; let best = null, d = 13; for (const [hx, hy, id] of this.handles()) { const q = Math.hypot(hx - x, hy - y); if (q < d) { d = q; best = id; } } return best; }

  down(e, x, y) {
    const t = this.tool, o = this.o;
    if (t === 'zoom') return this.zoomTo(this.zoom * (e.altKey ? 0.6 : 1.7), e.offsetX, e.offsetY);
    if (t === 'pick') { const c = this.colourAt(x, y); if (c) { o.colour = c; this.emit('colour'); } return; }
    if (t === 'move') {
      const handle = this.handleAt(e.offsetX, e.offsetY);
      if (handle) { this.drag = { handle, from: [x, y], base: copyLayer(this.layer) }; return; }
      const l = this.hit(x, y);
      if (e.shiftKey && l) { const ids = new Set(this.picked); ids.has(l.id) ? ids.delete(l.id) : ids.add(l.id); this.select([...ids]); }
      else if (l && !this.picked.has(l.id)) this.select([l.id]);
      else if (!l) { const inside = this.layer && !this.layer.locked && within(this.layer, x, y); if (!inside) { this.select([]); this.drag = { pan: true, at: [e.offsetX, e.offsetY] }; return; } }
      this.drag = { move: this.chosen.filter((q) => !q.locked).map((q) => [q, q.x, q.y]), from: [x, y] };
      return;
    }
    if (t === 'shape') { this.drag = { shape: true, from: [x, y] }; return; }
    if (t === 'text') { const l = this.hit(x, y); if (l?.type === 'text') { this.select([l.id]); this.emit('edittext'); return; } const n = this.addText('TEXT'); n.x = x; n.y = y; this.changed(); this.emit('edittext'); return; }
    if (t === 'bucket') return this.bucket(x, y);
    if (t === 'wand') { const m = this.similar(x, y); if (m) this.setMask(m, how(e)); return; }
    if (SELECTS.includes(t)) { this.drag = { pick: t, from: [x, y], points: [[x, y]], how: how(e) }; return; }
    if (t === 'gradient') { this.drag = { gradient: true, from: [x, y] }; return; }
    if (['brush', 'eraser', 'swap'].includes(t)) return this.startStroke(e, x, y);
  }

  moveTo(e) {
    const d = this.drag, [x, y] = this.toDoc(e);
    if (this.stroke) { for (const q of e.getCoalescedEvents?.() ?? [e]) this.strokeTo(...this.toDoc(q), q.pressure); return this.paint(); }
    if (d.move) {
      let dx = x - d.from[0], dy = y - d.from[1];
      if (!d.kept) { if (Math.hypot(dx, dy) * this.zoom < 3) return; this.keep(); d.kept = true; const by = new Map(this.layers.map((l) => [l.id, l])); d.move = d.move.map(([l, a, b]) => [by.get(l.id), a, b]); if (e.altKey) { for (const [l] of d.move) this.layers.splice(this.layers.indexOf(l), 0, { ...copyLayer(l), id: newId() }); } }
      if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? dy = 0 : dx = 0;
      this.guides = null;
      for (const [l, a, b] of d.move) { l.x = a + dx; l.y = b + dy; }
      if (this.snap && !e.ctrlKey && d.move.length) this.snapTo(d.move.map((m) => m[0]));
      this.dirty = true;
    } else if (d.handle) {
      if (!d.kept) { this.keep(); d.kept = true; }
      this.transform(d, x, y, e);
    } else if (d.shape || d.pick === 'marquee' || d.pick === 'ellipse') {
      let w = x - d.from[0], h = y - d.from[1];
      if (e.shiftKey) { const s = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w) * s; h = Math.sign(h) * s; }
      d.box = e.altKey ? [d.from[0] - w, d.from[1] - h, 2 * w, 2 * h] : [d.from[0], d.from[1], w, h];
      const [bx, by, bw, bh] = d.box;
      this.path = d.pick === 'ellipse' ? (g) => g.ellipse(bx + bw / 2, by + bh / 2, Math.abs(bw / 2), Math.abs(bh / 2), 0, 0, 7) : (g) => g.rect(bx, by, bw, bh);
    } else if (d.pick === 'lasso') { d.points.push([x, y]); const p = d.points; this.path = (g) => p.forEach((q, i) => (i ? g.lineTo(...q) : g.moveTo(...q))); }
    else if (d.gradient) { d.to = [x, y]; this.path = (g) => { g.moveTo(...d.from); g.lineTo(x, y); }; }
    this.paint();
  }

  up(e, d) {
    this.path = this.guides = null;
    if (this.stroke) return this.endStroke();
    if (d.kept) { this.settle(); return this.changed(); }
    if (d.shape) {
      const [bx, by, bw, bh] = d.box ?? [0, 0, 0, 0], big = Math.abs(bw) * this.zoom > 6 && Math.abs(bh) * this.zoom > 6, s = Math.min(this.kind.w, this.kind.h) * 0.4;
      this.addLayer(makeShape(this.o.shape, { fill: solid(this.o.colour), ...(big ? { x: bx + bw / 2, y: by + bh / 2, w: Math.abs(bw), h: Math.abs(bh) } : { x: d.from[0], y: d.from[1], w: s, h: s }) }));
      return this.setTool('move');
    }
    if (d.pick) {
      const c = canvasOf(this.kind.w, this.kind.h), g = c.getContext('2d');
      if (this.o.feather) g.filter = `blur(${this.o.feather}px)`;
      g.beginPath();
      if (d.pick === 'lasso') { if (d.points.length < 4) return this.setMask(null); d.points.forEach((q, i) => (i ? g.lineTo(...q) : g.moveTo(...q))); }
      else { if (!d.box || Math.abs(d.box[2] * d.box[3]) < 4) return this.setMask(null); const [bx, by, bw, bh] = d.box; if (d.pick === 'ellipse') g.ellipse(bx + bw / 2, by + bh / 2, Math.abs(bw / 2), Math.abs(bh / 2), 0, 0, 7); else g.rect(bx, by, bw, bh); }
      g.fill();
      return this.setMask(c, d.how);
    }
    if (d.gradient && d.to) {
      const [x0, y0] = d.from, [x1, y1] = d.to, { w, h } = this.kind, c = canvasOf(w, h), g = c.getContext('2d'), q = this.o.gradient === 'radial' ? g.createRadialGradient(x0, y0, 0, x0, y0, Math.hypot(x1 - x0, y1 - y0)) : g.createLinearGradient(x0, y0, x1, y1);
      q.addColorStop(0, this.o.colour); q.addColorStop(1, this.o.fade ? this.o.colour + '00' : this.o.second);
      g.fillStyle = q; g.fillRect(0, 0, w, h);
      if (this.mask) { g.globalCompositeOperation = 'destination-in'; g.drawImage(this.mask, 0, 0); }
      this.addLayer(makePixels(c, { name: 'Gradient', x: w / 2, y: h / 2 }));
    }
  }

  snapTo(moved) {
    const all = moved.map(bounds), b = [Math.min(...all.map((q) => q[0])), Math.min(...all.map((q) => q[1])), Math.max(...all.map((q) => q[2])), Math.max(...all.map((q) => q[3]))], reach = 7 / this.zoom, { w, h } = this.kind, guides = [];
    const others = this.layers.filter((l) => l.visible && !moved.includes(l) && !isFullPixels(this.doc, l)).slice(-30).map(bounds);
    for (const v of [1, 0]) {
      const [a, z, size] = v ? [b[0], b[2], w] : [b[1], b[3], h], lines = [0, size / 2, size, ...others.flatMap((o) => (v ? [o[0], (o[0] + o[2]) / 2, o[2]] : [o[1], (o[1] + o[3]) / 2, o[3]]))];
      let best = null;
      for (const at of lines) for (const mine of [(a + z) / 2, a, z]) { const q = at - mine; if (Math.abs(q) < reach && (!best || Math.abs(q) < Math.abs(best[0]) - 0.01)) best = [q, at]; }
      if (best) { for (const l of moved) v ? l.x += best[0] : l.y += best[0]; guides.push([v, best[1]]); }
    }
    this.guides = guides.length ? guides : null;
  }

  transform(d, x, y, e) {
    const l = this.layer, b = d.base;
    if (d.handle === 'rot') {
      let a = Math.atan2(y - b.y, x - b.x) / rad + 90;
      if (e.shiftKey) a = Math.round(a / 15) * 15; else if (this.snap) { const n = Math.round(a / 45) * 45; if (Math.abs(a - n) < 2.5) a = n; }
      l.rot = Math.round(((a + 540) % 360 - 180) * 10) / 10;
    } else {
      const c = Math.cos(-b.rot * rad), s = Math.sin(-b.rot * rad), local = (px, py) => [(px - b.x) * c - (py - b.y) * s, (px - b.x) * s + (py - b.y) * c];
      const p = local(x, y), f = local(...d.from), n = +d.handle[1];
      const [sx, sy] = d.handle[0] === 'c' ? [[-1, -1], [1, -1], [1, 1], [-1, 1]][n] : [[0, -1], [1, 0], [0, 1], [-1, 0]][n], mid = e.altKey;
      let w = b.w + sx * (p[0] - f[0]) * (mid ? 2 : 1), h = b.h + sy * (p[1] - f[1]) * (mid ? 2 : 1);
      // Pictures and text keep their proportions unless Shift is held; shapes the other way round.
      if (sx && sy && (b.type === 'shape' ? e.shiftKey : !e.shiftKey)) { const k = Math.max(w / b.w, h / b.h); w = b.w * k; h = b.h * k; }
      w = Math.max(2, w); h = Math.max(2, h);
      if (l.type === 'text') {
        if (sx && sy) { l.size = Math.max(4, Math.round(b.size * w / b.w)); l.stretch = b.stretch; } else if (sx) l.stretch = Math.max(0.1, b.stretch * w / b.w); else { l.size = Math.max(4, Math.round(b.size * h / b.h)); l.stretch = b.stretch * b.size / l.size; }
        fitText(l); w = l.w; h = l.h;
      } else { l.w = w; l.h = h; }
      const mx = mid ? 0 : sx * (w - b.w) / 2, my = mid ? 0 : sy * (h - b.h) / 2;
      l.x = b.x + mx * c + my * s; l.y = b.y - mx * s + my * c;
    }
    this.dirty = true;
  }

  // Painting.

  /** The layer to paint on: the chosen pixels, or a new empty layer. */
  paper(forErase) {
    let l = this.layer;
    if (l?.locked) { this.message?.('That layer is locked.'); return null; }
    if (l && (l.type === 'pixels' || forErase)) { if (!isFullPixels(this.doc, l)) { const n = toPixels(this.doc, l); this.layers[this.layers.indexOf(l)] = n; l = n; } return l; }
    if (forErase) { this.message?.('Choose a layer first.'); return null; }
    l = makePixels(canvasOf(this.kind.w, this.kind.h), { name: 'Drawing', x: this.kind.w / 2, y: this.kind.h / 2 });
    this.layers.splice(this.layer ? this.layers.indexOf(this.layer) + 1 : this.layers.length, 0, l);
    return l;
  }
  startStroke(e, x, y) {
    this.keep();
    const l = this.paper(this.tool !== 'brush');
    if (!l) { this.past.pop(); return; }
    this.picked = new Set([l.id]); this.main = l.id;
    const { w, h } = this.kind, canvas = canvasOf(w, h), ink = canvasOf(w, h);
    canvas.getContext('2d').drawImage(l.canvas, 0, 0);
    this.stroke = { layer: l, canvas, ink, last: [x, y], smooth: [x, y], line: this.lineFrom && e.shiftKey ? this.lineFrom : null };
    if (this.tool === 'swap') { const c = this.colourAt(x, y, l); this.stroke.from = c ?? '#ff0000'; this.stroke.pixels = canvas.getContext('2d', { willReadFrequently: true }); }
    this.drag = { stroke: true };
    if (this.stroke.line) { this.stroke.last = this.stroke.line; this.stroke.smooth = [x, y]; this.dab(this.stroke.line, [x, y], 1); }
    this.dab([x, y], [x, y], e.pointerType === 'pen' ? e.pressure : 1);
    this.paint();
  }
  strokeTo(x, y, pressure) {
    const s = this.stroke, k = 1 - this.o.smooth / 100 * 0.85;
    const n = [s.smooth[0] + (x - s.smooth[0]) * k, s.smooth[1] + (y - s.smooth[1]) * k];
    this.dab(s.smooth, n, pressure && pressure !== 0.5 ? 0.3 + 0.7 * pressure : 1);
    s.smooth = n; s.last = [x, y];
  }
  dab(a, b, pressure) {
    const s = this.stroke, o = this.o, g = s.ink.getContext('2d'), size = Math.max(1, o.size * pressure), soft = (100 - o.hard) / 100 * size / 2;
    g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = Math.max(1, size - soft); g.strokeStyle = this.tool === 'brush' ? o.colour : '#000';
    if (soft > 0.5) { g.shadowBlur = soft; g.shadowColor = g.strokeStyle; }
    const { w, h } = this.kind, wrap = this.kind.tiles && this.doc.wrap !== false ? [-1, 0, 1] : [0];
    for (const i of wrap) for (const j of wrap) { g.beginPath(); g.moveTo(a[0] + i * w, a[1] + j * h); g.lineTo(b[0] + i * w + 0.01, b[1] + j * h); g.stroke(); }
    g.shadowBlur = 0;
    this.redrawStroke();
  }
  redrawStroke() { this.strokeDue = true; const s = this.stroke; if (s.queued) return; s.queued = true; requestAnimationFrame(() => { s.queued = false; if (this.stroke === s) { this.applyInk(s); this.dirty = true; this.paint(); } }); }
  applyInk(s) {
    const g = s.canvas.getContext('2d'), { w, h } = this.kind;
    let ink = s.ink;
    if (this.mask) { ink = canvasOf(w, h); const q = ink.getContext('2d'); q.drawImage(s.ink, 0, 0); q.globalCompositeOperation = 'destination-in'; q.drawImage(this.mask, 0, 0); }
    if (this.tool === 'swap') {
      s.swapped ??= (() => { const c = canvasOf(w, h), q = c.getContext('2d', { willReadFrequently: true }); q.drawImage(s.layer.canvas, 0, 0); const img = q.getImageData(0, 0, w, h); const all = palette(img, 10).map((p) => ({ from: p.hex, to: p.hex })), near = all.reduce((b, p) => (far(p.from, s.from) < far(b.from, s.from) ? p : b), all[0] ?? { from: s.from }); const pairs = far(near.from, s.from) < 60 ? all.map((p) => (p === near ? { from: p.from, to: this.o.colour } : p)) : [...all, { from: s.from, to: this.o.colour }]; recolour(img, pairs, {}); q.putImageData(img, 0, 0); return c; })();
      const part = canvasOf(w, h), q = part.getContext('2d');
      q.drawImage(s.swapped, 0, 0); q.globalCompositeOperation = 'destination-in'; q.drawImage(ink, 0, 0);
      g.globalCompositeOperation = 'copy'; g.drawImage(s.layer.canvas, 0, 0);
      g.globalCompositeOperation = 'destination-out'; g.drawImage(ink, 0, 0);
      g.globalCompositeOperation = 'lighter'; g.drawImage(part, 0, 0);
      g.globalCompositeOperation = 'source-over';
      return;
    }
    g.globalCompositeOperation = 'copy'; g.globalAlpha = 1; g.drawImage(s.layer.canvas, 0, 0);
    g.globalCompositeOperation = this.tool === 'eraser' ? 'destination-out' : 'source-over'; g.globalAlpha = this.o.opacity / 100;
    g.drawImage(ink, 0, 0);
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }
  endStroke() { const s = this.stroke; this.strokeTo(...s.last); this.applyInk(s); this.stroke = null; s.layer.canvas = s.canvas; this.lineFrom = s.last; this.settle(); this.changed(); this.emit('select'); }

  colourAt(x, y, layer) {
    const c = canvasOf(1, 1), g = c.getContext('2d', { willReadFrequently: true });
    if (this.doc.bg && !layer) { g.fillStyle = this.doc.bg; g.fillRect(0, 0, 1, 1); }
    g.setTransform(1, 0, 0, 1, 0.5 - x, 0.5 - y);
    drawLayers(g, layer ? [{ ...layer, opacity: 1, clip: false }] : this.layers);
    const d = g.getImageData(0, 0, 1, 1).data;
    return d[3] < 8 ? null : '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  /** A mask of what looks like the pixel at a point. */
  similar(x, y) {
    const { w, h } = this.kind;
    x = Math.floor(x); y = Math.floor(y);
    if (x < 0 || y < 0 || x >= w || y >= h) return null;
    const src = flatten(this.doc, this.o.all || !this.layer ? {} : { layers: [this.layer], bg: null }), d = pixelsOf(src).data, out = new ImageData(w, h), o = out.data;
    const at = 4 * (y * w + x), a = [d[at], d[at + 1], d[at + 2], d[at + 3]], reach = this.o.tolerance * 2.55 + 1;
    const diff = (i) => Math.max(Math.abs(d[i + 3] - a[3]), Math.max(Math.abs(d[i] - a[0]), Math.abs(d[i + 1] - a[1]), Math.abs(d[i + 2] - a[2])) * Math.min(d[i + 3], a[3]) / 255);
    if (!this.o.contiguous) { for (let i = 0; i < d.length; i += 4) if (diff(i) <= reach) o[i + 3] = 255; } else {
      const todo = [x + y * w], seen = new Uint8Array(w * h);
      seen[todo[0]] = 1;
      while (todo.length) {
        const p = todo.pop(), px = p % w;
        o[4 * p + 3] = 255;
        for (const n of [px > 0 ? p - 1 : -1, px < w - 1 ? p + 1 : -1, p - w, p + w]) if (n >= 0 && n < w * h && !seen[n]) { seen[n] = 1; if (diff(4 * n) <= reach) todo.push(n); }
      }
    }
    const c = canvasOf(w, h);
    c.getContext('2d').putImageData(out, 0, 0);
    return c;
  }
  bucket(x, y) {
    // A click on a shape or text recolours it; anything else is filled up to its edges.
    const l = this.hit(x, y);
    if (l && l.type !== 'pixels' && !this.mask) { this.select([l.id]); return this.set({ fill: solid(this.o.colour) }, null, [this.layers.find((q) => q.id === l.id)]); }
    if (!l && !this.mask && this.doc.bg !== undefined && !this.layers.some((q) => q.type === 'pixels')) { this.keep(); this.doc.bg = this.o.colour === '#000000' && !this.kind.glow && !this.kind.cloth ? null : this.o.colour; return this.changed(); }
    const m = this.similar(x, y);
    if (!m) return;
    this.keep();
    const { w, h } = this.kind, c = canvasOf(w, h), g = c.getContext('2d');
    // One pixel wider than the area, under what is there, so no seam shows along soft edges.
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) g.drawImage(m, dx, dy);
    if (this.mask) { g.globalCompositeOperation = 'destination-in'; g.drawImage(this.mask, 0, 0); }
    g.globalCompositeOperation = 'source-in'; g.fillStyle = this.o.colour; g.fillRect(0, 0, w, h);
    let t = this.layer?.type === 'pixels' && !this.layer.locked ? this.layer : l?.type === 'pixels' ? l : null;
    if (!t) return this.addLayer(makePixels(c, { name: 'Fill', x: w / 2, y: h / 2 }), false);
    t = this.layers.find((q) => q.id === t.id);
    if (!isFullPixels(this.doc, t)) t = this.swapIn(t, toPixels(this.doc, t));
    const out = canvasOf(w, h), q = out.getContext('2d');
    q.drawImage(t.canvas, 0, 0); q.drawImage(c, 0, 0);
    t.canvas = out;
    this.select([t.id]); this.changed();
  }
  nudge(dx, dy) { if (!this.picked.size) return false; this.keep('nudge'); for (const l of this.chosen) if (!l.locked) { l.x += dx; l.y += dy; } this.changed(); return true; }
}

const how = (e) => (e.shiftKey ? 'add' : e.altKey ? 'cut' : 'new');
const far = (a, b) => { const x = hexToRgb(a), y = hexToRgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
export const pixelsOf = (c) => c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
const within = (l, x, y) => { const p = matrixOf(l).inverse().transformPoint({ x, y }); return Math.abs(p.x) <= l.w / 2 && Math.abs(p.y) <= l.h / 2; };

/** The outline of a mask as a path, in the design's coordinates. */
function trace(mask) {
  const k = Math.min(1, 640 / Math.max(mask.width, mask.height)), w = Math.ceil(mask.width * k), h = Math.ceil(mask.height * k), c = canvasOf(w, h), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(mask, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && d[4 * (y * w + x) + 3] > 127, p = new Path2D(), sx = mask.width / w, sy = mask.height / h;
  let any = false;
  for (let y = 0; y <= h; y++) for (let x = 0, s = -1; x <= w; x++) { const e = x < w && on(x, y) !== on(x, y - 1); if (e && s < 0) s = x; if (!e && s >= 0) { p.moveTo(s * sx, y * sy); p.lineTo(x * sx, y * sy); s = -1; any = true; } }
  for (let x = 0; x <= w; x++) for (let y = 0, s = -1; y <= h; y++) { const e = y < h && on(x, y) !== on(x - 1, y); if (e && s < 0) s = y; if (!e && s >= 0) { p.moveTo(x * sx, s * sy); p.lineTo(x * sx, y * sy); s = -1; any = true; } }
  return any ? p : null;
}
async function fromSvg(blob) { const i = new Image(); i.src = URL.createObjectURL(blob); try { await i.decode(); } catch { throw new Error('That picture could not be opened.'); } const k = 1024 / Math.max(i.naturalWidth || 300, i.naturalHeight || 300), c = canvasOf((i.naturalWidth || 300) * k, (i.naturalHeight || 300) * k); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); URL.revokeObjectURL(i.src); return c; }
