// "View on chassis": any suit of the player's own Echo VR, wearing any mix of
// the game's cosmetics, saved designs and the design being edited.

import { KINDS, bake, hexToRgb, isArt, tinted } from './tint.js';
import { flatten, canvasOf } from './doc.js';
import { TINTS } from './stock.js';
import { settings, keepSettings, listDesigns, loadDesign } from './store.js';
import { h, fill, button, iconButton, choice, toggle, colourButton, toast, icon, popover, closePopover } from './ui.js';
import { echo, onEcho, setEcho, askEcho, items, stockPicture, stockFace, canRemember, dropped, forget } from './game.js';
import { greyOf, greyOfStock } from './worn.js';
import { readTexture } from './echo/texture.js';
import { download } from './export.js';

let view = null, viewOf = null, loading = null;
const listeners = new Set(), missed = new Set();
const say = (t) => listeners.forEach((f) => f(t));
async function chassis() {
  const pkg = echo();
  if (view && viewOf === pkg) return view;
  loading ??= (async () => {
    const { ChassisView } = await import('./echo/viewer.js');
    const v = new ChassisView(document.createElement('canvas'));
    await v.load(pkg, say);
    viewOf = pkg;
    return view = v;
  })().finally(() => { loading = null; });
  return loading;
}

const SLOTS = { chassis: 'Chassis', booster: 'Booster', bracer: 'Bracers', tint: 'Tint', emissive: 'Emissive', pattern: 'Pattern', emblem: 'Emblem', banner: 'Banner', medal: 'Medal', tag: 'Tag', pip: 'Pip', title: 'Title', emote: 'Emote' };
const GEAR = ['chassis', 'booster', 'bracer'];
const PAUSE = 5; // seconds between two rounds of an emote
const SHOTS = { front: [0.35, 0.05, 3.35, 1.2], back: [Math.PI - 0.4, 0.08, 3.35, 1.2], head: [0.28, 0.04, 1.6, 1.85], chest: [-0.12, 0.02, 1.15, 1.32], legs: [0.4, 0, 1.7, 0.5], banner: [0.12, 0, 5, 1.42] };
const rgb = (hex) => hexToRgb(hex).map((x) => x / 255);

/** The picture as the game stores and reads it: finished, and with no alpha, but for medals. */
function stored(doc, frame, scale = 1) {
  const c = flatten(doc, frame === undefined ? { scale } : { frame, scale }), g = c.getContext('2d'), img = bake(g.getImageData(0, 0, c.width, c.height), doc.kind, doc.clean);
  if (!KINDS[doc.kind].full) for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  g.putImageData(img, 0, 0);
  return c;
}

const CLASSIC = { emblem: [1024, 1446], medal: [1024, 2446] }; // most banners' own, and the first one's
/** The banner as the game's canvas 2f544c95a8289028 has it: the pattern in its red, the flag, the emblem, and the medal in its own colours, both where this banner wants them. */
function hang(flag, { emblem, medal, grey }, tint, at, k = 1) {
  const c = canvasOf(1024 * k, 2048 * k), g = c.getContext('2d'), as = { clean: false, baked: true };
  g.imageSmoothingQuality = 'high';
  g.drawImage(tinted(flag, 'banner', tint, { ...as, pattern: grey }), 0, 0, 1024 * k, 2048 * k);
  const put = (pic, [x, y], size) => g.drawImage(pic, (x - size / 2) / 2 * k, (y - size / 2) / 2 * k, size / 2 * k, size / 2 * k);
  if (emblem) put(tinted(emblem, 'emblem', tint, as), at.emblem, 1024);
  if (medal) put(medal, at.medal, 768);
  return c;
}

/**
 * Puts a chassis inside `host`, wearing `doc` (if there is one) over the
 * player's saved outfit. Returns {update(doc), close()}.
 */
export function mount(host, doc, { controls = true, shot = 'front' } = {}) {
  let v = null, closed = false, mine = [], all = {}, turn = 0, worn = '', off = null;
  const stage = h('div.chassis-stage'), side = h('div.chassis-side'), note = h('div.chassis-note', { hidden: true, role: 'status' });
  let fine = false, onFace = null; // everything at the game's full size, for the Blender scene; the emote on the visor
  let played, began = null; // the emote on the visor, and when its round started
  const show = { emote: true, plate: shot !== 'banner', spin: false }; // the tag would hide the banner's emblem
  // What each slot holds: "g:item" of the game, a design's id, "doc", or "" for nothing.
  const outfit = settings.outfit, trying = doc ? { [doc.kind]: 'doc' } : {};
  const held = (slot) => trying[slot] ?? outfit[slot];
  const stock = (slot, id) => all[slot]?.find((x) => x.id === id);
  const first = (slot) => (slot === 'chassis' ? stock(slot, 'rwd_chassis_body_s11_a') ?? all.chassis?.[0] : null);
  const pictures = new Map(), docs = new Map();
  fill(host, stage, controls && side);

  const suit = () => (held('chassis')?.startsWith('g:') && stock('chassis', held('chassis').slice(2))) || first('chassis');
  /** The item, design or nothing in a slot. Booster and bracers follow the chassis until told otherwise. */
  async function holding(slot) {
    const ref = held(slot);
    if (ref === 'doc') return { doc };
    if (slot === 'chassis') return { item: suit() };
    if (ref === undefined && (slot === 'booster' || slot === 'bracer')) {
      const name = suit()?.name.replace('Series-', 'S');
      return { item: all[slot]?.find((x) => x.name === name) ?? (slot === 'booster' ? all.booster?.[0] : null), matched: true };
    }
    if (!ref) return {};
    if (ref.startsWith('g:')) return { item: stock(slot, ref.slice(2)) };
    if (!docs.has(ref)) docs.set(ref, await loadDesign(ref).catch(() => null));
    return { doc: docs.get(ref) };
  }

  const ask = () => {
    const zone = h('div.ask', icon('body', 44), h('h3', 'See it on a real chassis'),
      h('p', 'Choose the folder Echo VR (PC) is installed in. The page reads the suits and cosmetics from it, here on your computer. Nothing is uploaded.'),
      button('Choose Echo folder', () => askEcho(), { kind: 'main', ico: 'folder' }),
      h('p.quiet', 'Or drop the folder here. It is usually called ready-at-dawn-echo-arena. The browser may ask to "upload" the files: that only lets this page read them, and they stay on your computer.'),
      canRemember && h('p.quiet', 'To skip this next time, ', h('button.link', { type: 'button', onclick: () => askEcho(true) }, 'pick it and remember it'), '. Browsers refuse that for folders in Program Files.'));
    fill(stage, zone);
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', async (e) => { e.preventDefault(); e.stopPropagation(); zone.classList.remove('over'); try { const p = await dropped(e); p ? setEcho(p) : toast('Drop the Echo VR folder itself.', { bad: true }); } catch (x) { toast(x.message, { bad: true }); } });
  };
  const failed = (e) => { console.error(e); if (!closed) fill(stage, h('div.ask', icon('close', 40), h('p', e.message), button('Choose another folder', async () => { await forget(); setEcho(null); ask(); await askEcho(); }))); };

  const start = async () => {
    const text = h('p', 'Opening Echo VR…'), told = (t) => { text.textContent = t; note.textContent = t; };
    fill(stage, h('div.ask', h('i.spin'), text));
    listeners.add(told);
    off.push(() => listeners.delete(told));
    try {
      [v, all, mine] = await Promise.all([chassis(), items(), listDesigns()]);
      if (closed) return;
      v.tick = null;
      worn = '';
      if (doc?.kind === 'medal' && !held('banner') && all.banner?.length) trying.banner = 'g:' + (all.banner.find((x) => /default/.test(x.id)) ?? all.banner[0]).id; // a medal needs a banner to be on
      await update(doc);
      if (closed) return;
      fill(stage, v.canvas, note);
      aim(shot);
      v.start();
      if (controls) panel();
    } catch (e) { failed(e); }
  };
  const aim = (s) => { const [yaw, pitch, dist, y] = SHOTS[s]; Object.assign(v.orbit, { yaw, pitch, dist, y }); };

  const cached = async (key, make) => { if (!pictures.has(key)) { const p = make(); p.catch(() => pictures.delete(key)); pictures.set(key, p); } return pictures.get(key); };
  async function update(d) {
    doc = d;
    if (!v || closed) return;
    const now = ++turn, got = Object.fromEntries(await Promise.all(Object.keys(SLOTS).map(async (s) => [s, await holding(s)])));
    const look = { tag: null, pip: null, emblem: null, pattern: null, banner: null, medal: null, grey: null, emissive: null, name: settings.name, title: '' };
    const swap = got.tint.item?.swap ?? (held('tint') === 'doc' ? false : !!settings.tint.swap);
    const lost = new Set(), miss = (what) => (e) => { console.warn(what, e); lost.add(what); return null; };
    const work = ['tag', 'pip', 'emblem', 'pattern', 'banner', 'medal'].map(async (k) => {
      const { item, doc: own } = got[k];
      if (item) look[k] = await (fine ? stockPicture(item) : cached(item.picture, () => stockPicture(item, k === 'tag' || k === 'banner' ? 1024 : 512))).catch(miss(item.name));
      else if (own) look[k] = stored(own, undefined, k === 'banner' && !fine ? 0.5 : 1);
    });
    if (got.pattern.item?.grey) work.push(cached(got.pattern.item.grey, () => greyOfStock(got.pattern.item)).then((c) => { look.grey = c; }).catch(miss(got.pattern.item.name)));
    else if (got.pattern.doc) look.grey = greyOf(got.pattern.doc);
    if (got.emissive.item) work.push(stockLight(got.emissive.item).then((l) => { look.emissive = l; }).catch(miss(got.emissive.item.name)));
    else if (got.emissive.doc) look.emissive = { colors: got.emissive.doc.colors.map(rgb), rate: got.emissive.doc.rate };
    look.title = got.title.item?.text ?? got.title.doc?.text ?? '';
    let face = null;
    const e = got.emote;
    if (show.emote && e.item) work.push(Promise.all(e.item.frames.map((f) => cached(f, () => stockPicture(e.item, 256, f)).catch(miss(e.item.name)))).then((all) => { const frames = all.filter(Boolean); if (frames.length) face = { frames, fps: 15 }; }));
    else if (show.emote && e.doc) face = { frames: e.doc.frames.map((_, i) => stored(e.doc, i)), fps: e.doc.fps };
    await Promise.all(work);
    if (now !== turn || closed) return;
    const [body] = got.chassis.item.models, booster = got.booster.item?.models[0], bracers = got.bracer.item?.models ?? [], key = [body, booster, ...bracers].join();
    if (key !== worn) {
      note.hidden = false;
      try { if (!await v.dress({ body, booster, bracers, swap: got.chassis.item.swap, lost: (what) => lost.add(got[what === 'bracers' ? 'bracer' : what].item?.name ?? what) }, say)) return; worn = key; } finally { note.hidden = true; }
      if (now !== turn || closed) return;
    }
    const fresh = [...lost].filter((x) => !missed.has(x));
    fresh.forEach((x) => missed.add(x));
    if (fresh.length) toast(`Left off, because this copy of the game has them damaged: ${fresh.join(', ')}.`, { bad: true });
    const t = got.tint.doc ?? settings.tint;
    if (look.banner) look.banner = hang(look.banner, look, t, (got.banner.item ?? stock('banner', got.banner.doc?.like))?.at ?? CLASSIC, fine ? 2 : 1);
    v.wear({ ...look, swap, tint: { primary: rgb(t.primary), secondary: rgb(t.secondary) }, tintHex: t, team: settings.team, plate: show.plate });
    v.face(null);
    onFace = face;
    // One full round, then the visor clears; again after a pause, unless it is to play once.
    const playing = e.item?.id ?? e.doc?.id;
    if (playing !== played) { played = playing; began = null; }
    let at = -2;
    v.tick = face && ((s) => {
      began ??= s;
      const long = face.frames.length / face.fps, t = settings.emoteOnce ? s - began : (s - began) % (long + PAUSE), i = t < long ? Math.floor(t * face.fps) : -1;
      if (i !== at) { at = i; v.face(face.frames[i] ?? null); }
    });
    v.spin = show.spin;
  }
  const redo = () => { keepSettings(); return update(doc).catch((e) => toast(e.message, { bad: true })); };

  /** Everything on show as a Blender file, with the game's textures at their full size. */
  async function saveBlend(b) {
    const tell = (t) => { note.hidden = false; note.textContent = t; }, spun = v.spin;
    side.inert = b.disabled = true; // nothing may change under it
    v.spin = false;
    try {
      tell('Reading full-size pictures…');
      const { blendScene } = await import('./echo/scene.js');
      fine = true;
      await update(doc);
      if (closed) return;
      const blob = await blendScene(v, { emote: onFace && { ...onFace, pause: PAUSE, once: settings.emoteOnce }, say: tell });
      if (closed) return;
      download(blob, `${(doc?.name || suit().name).replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-') || 'chassis'}-chassis.blend`);
      toast(`Blender scene saved, ${Math.round(blob.size / 1e6)} MB. Open it in Blender 5.0 or newer.`);
    } catch (e) { console.error(e); toast(`The Blender scene was not saved: ${e.message}`, { bad: true }); }
    finally {
      fine = false;
      note.hidden = true; side.inert = b.disabled = false;
      if (!closed) { await redo(); v.spin = spun; }
    }
  }

  // The panel.

  const rows = {};
  function set(slot, ref) {
    if (ref === 'doc') trying[slot] = 'doc';
    else {
      if (slot in trying) trying[slot] = ref ?? ''; // only for this visit: the design stays a press away
      else if (ref === undefined) delete outfit[slot]; else outfit[slot] = ref;
      const t = slot === 'tint' && ref && (ref.startsWith('g:') ? stock('tint', ref.slice(2)) : docs.get(ref) ?? null);
      if (t) { settings.tint = { primary: t.primary, secondary: t.secondary, swap: !!t.swap, name: t.name }; host.dispatchEvent(new Event('tint', { bubbles: true })); }
    }
    row(slot);
    if (slot === 'chassis') { row('booster'); row('bracer'); row('pattern'); }
    if (slot === 'banner') row('medal');
    if (slot === 'tint') for (const s of ['tag', 'pip', 'emblem', 'pattern', 'banner']) row(s);
    return redo();
  }
  const tintNow = () => (held('tint') === 'doc' ? doc : settings.tint);
  async function small({ item, doc: own }, least = 128) {
    if (own) { const k = KINDS[own.kind]; if (!isArt(own.kind)) return swatch(own); const c = flatten(own, { scale: Math.min(1, 220 / Math.max(k.w, k.h)), frame: 0 }), o = canvasOf(c.width, c.height); o.getContext('2d').drawImage(tinted(c, own.kind, tintNow(), { clean: own.clean }), 0, 0); return o; }
    if (!item) return null;
    if (!item.picture || !isArt(item.kind) && !GEAR.includes(item.kind)) return swatch(item);
    return stockFace(item, tintNow(), least, view && ((t) => view.read(t))).catch(() => null);
  }
  const swatch = (x) => (x.primary ? h('i.two', { style: { '--a': x.primary, '--b': x.secondary } }) : x.colors ? h('i.glow', { style: { background: `linear-gradient(90deg, ${[...x.colors, x.colors[0]].join()})` } }) : x.text ? h('span.words', x.text) : icon('body', 22));

  /** Everything a slot could hold, in order: for the picker and for stepping through. */
  const choices = (slot) => [
    ...(doc?.kind === slot ? [['doc', 'This design', { doc }]] : []),
    ...(slot === 'chassis' ? [] : slot === 'booster' || slot === 'bracer' ? [[undefined, 'Match chassis', null], ['', 'None', null]] : slot === 'tint' ? [] : [['', slot === 'emissive' ? 'Match tint' : 'None', null]]),
    ...mine.filter((d) => d.kind === slot && d.id !== doc?.id).map((d) => [d.id, d.name, { design: d }]),
    ...(all[slot] ?? []).map((x) => ['g:' + x.id, x.name, { item: x }]),
  ];
  function step(slot, by) {
    const list = choices(slot), at = list.findIndex(([ref]) => ref === held(slot)), n = slot === 'chassis' && at < 0 ? list.findIndex(([ref]) => ref === 'g:' + suit().id) : at;
    const next = list[(Math.max(0, n) + by + list.length) % list.length];
    return ready(next[0], next[2]).then(() => set(slot, next[0]));
  }
  const ready = async (ref, what) => { if (what?.design && !docs.has(ref)) docs.set(ref, await loadDesign(ref)); };
  async function row(slot) {
    const r = rows[slot];
    if (!r) return;
    const got = await holding(slot), name = held(slot) === 'doc' ? 'This design' : got.item ? got.item.name : got.doc?.name ?? (slot === 'tint' ? settings.tint.name ?? 'Your colours' : slot === 'emissive' ? 'Match tint' : 'None');
    r.name.textContent = name;
    r.kind.textContent = SLOTS[slot] + (got.matched && got.item ? ', matches chassis' : slot === 'pattern' && v?.patterned === false && (got.item || got.doc) ? ', not shown on this suit' : slot === 'medal' && !held('banner') && (got.item || got.doc) ? ', needs a banner to be on' : '');
    r.box.classList.toggle('own', held(slot) === 'doc');
    const pic = await small(slot === 'tint' && held(slot) !== 'doc' ? { item: { ...settings.tint, kind: 'tint' } } : got);
    fill(r.pic, pic);
  }
  function picker(slot, anchor) {
    const find = h('input', { type: 'search', placeholder: `Search ${SLOTS[slot].toLowerCase()}`, 'aria-label': 'Search', oninput: () => draw() }), grid = h('div.pickgrid');
    const seen = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { seen.unobserve(e.target); e.target.show(); } }, { rootMargin: '200px' });
    const cell = ([ref, name, what]) => {
      const pic = h('span.pic'), b = h('button' + (held(slot) === ref ? '.on' : ''), { type: 'button', title: name, onclick: async () => { grid.querySelector('.on')?.classList.remove('on'); b.classList.add('on'); await ready(ref, what); set(slot, ref); } }, pic, h('span', name));
      b.show = async () => { if (what?.design?.thumb) fill(pic, h('img', { src: what.design.thumb, alt: '' })); else if (what?.design) fill(pic, swatch(what.design.data ?? {})); else if (what) fill(pic, await small(what)); else fill(pic, icon(ref === undefined ? 'magic' : 'close', 18)); };
      seen.observe(b);
      return b;
    };
    const draw = () => {
      const q = find.value.trim().toLowerCase(), list = choices(slot).filter(([, name]) => name.toLowerCase().includes(q)), part = (title, some) => some.length > 0 && [h('h4', title), h('div', some.map(cell))];
      fill(grid, part('', list.filter(([, , w]) => !w || w.doc)), part('Your designs', list.filter(([, , w]) => w?.design)), part('In the game', list.filter(([, , w]) => w?.item)), !list.length && h('p.quiet', 'Nothing by that name.'));
    };
    draw();
    popover(anchor, h('div.picker-pop.for-' + slot, slot === 'tint' && tintPair(() => { settings.tint.name = undefined; if ('tint' in trying) trying.tint = ''; else outfit.tint = ''; row('tint'); redo(); host.dispatchEvent(new Event('tint', { bubbles: true })); }).element, find, grid), { side: 'left', onclose: () => seen.disconnect() });
  }
  function panel() {
    const list = Object.keys(SLOTS).map((slot) => {
      const r = rows[slot] = { pic: h('span.pic'), name: h('b'), kind: h('small') };
      r.box = h('div.slot', h('button.what', { type: 'button', onclick: () => picker(slot, r.box) }, r.pic, h('span', r.kind, r.name)), iconButton('left', `Previous ${SLOTS[slot].toLowerCase()}`, () => step(slot, -1)), iconButton('right', `Next ${SLOTS[slot].toLowerCase()}`, () => step(slot, 1)));
      row(slot);
      return r.box;
    });
    fill(side,
      h('section', choice([['front', 'Front'], ['back', 'Back'], ['head', 'Head'], ['chest', 'Chest'], ['legs', 'Legs'], ['banner', 'Banner']], shot, aim, 'fill'), toggle('Turn slowly', show.spin, (on) => { show.spin = v.spin = on; })),
      h('section', h('div.head', h('h3', 'Wearing'), held('tint') !== 'doc' && button('Random tint', () => set('tint', 'g:' + randomTint()), { ico: 'dice' }), button('Take all off', () => { for (const s of Object.keys(SLOTS)) if (!['chassis', 'tint'].includes(s) && held(s) !== 'doc') { if (s in trying) trying[s] = ''; else if (GEAR.includes(s)) delete outfit[s]; else outfit[s] = ''; row(s); } redo(); })), h('div.wearing', list)),
      h('section', h('h3', 'Team'), choice([[null, 'None'], ['blue', 'Blue'], ['orange', 'Orange']], settings.team, (t) => { settings.team = t; redo(); }, 'fill'), h('p.quiet', 'On a team the game lights the suit in the team\'s colour, whatever emissive you wear.')),
      h('section', h('h3', 'Show'),
        toggle('Emote on the visor', show.emote, (on) => { show.emote = on; redo(); if (on && !held('emote')) toast('Pick an emote under Wearing.'); }),
        h('div.row', choice([[false, 'Every 5 seconds', 'Play the whole emote, wait 5 seconds, play it again'], [true, 'Once', 'Play the whole emote one time']], settings.emoteOnce, (once) => { settings.emoteOnce = once; keepSettings(); began = null; }), button('Play', () => { began = null; if (!held('emote')) toast('Pick an emote under Wearing.'); else if (!show.emote) toast('Turn on Emote on the visor first.'); }, { ico: 'play' })),
        toggle('Tag above the head', show.plate, (on) => { show.plate = on; redo(); }),
        h('label.field', h('span', 'Name'), h('input', { value: settings.name, maxLength: 32, oninput: (e) => { settings.name = e.target.value; redo(); } }))),
      h('section', button('Save a picture', () => { v.draw(); v.canvas.toBlob((b) => { const a = h('a', { href: URL.createObjectURL(b), download: 'chassis.png' }); a.click(); }); }, { ico: 'save' }),
        button('Save as .blend', (e) => saveBlend(e.currentTarget), { ico: 'body', title: 'The suit, booster, bracers, banner, tag, lights and camera as one Blender scene' }),
        h('p.quiet', 'The .blend has all that is shown here as one scene, with the textures at the game\'s full size inside it. It needs Blender 5.0 or newer and takes a few seconds to make.'),
        h('p.quiet', 'Paint, pattern, emblem, lights, visor, tag and banner follow the game\'s own shaders. The banner hangs where the lobby\'s cosmetics terminal has it, and is left out when you look from behind. The room\'s light is a plain studio, since Echo\'s is baked into each map. Drag to turn, scroll to zoom, right-drag to move.')));
  }

  off = [onEcho((pkg) => { if (pkg && !closed) start(); })];
  echo() ? start() : ask();
  return { update: (d) => update(d).catch(failed), close() { closed = true; closePopover(); off.forEach((f) => f()); if (v) { v.tick = null; v.stop(); } } };
}

async function stockLight({ colors, rate, picture }) {
  const out = { colors: colors.map(rgb), rate };
  if (picture && view) {
    const t = await readTexture(echo(), picture, 512).catch(() => null);
    if (t) { const img = view.read(t), c = canvasOf(img.width, img.height); c.getContext('2d').putImageData(img, 0, 0); out.picture = c; }
  }
  return out;
}

function tintPair(onchange) {
  const put = (k) => (c) => { settings.tint = { ...settings.tint, [k]: c, swap: false }; keepSettings(); onchange(); };
  const main = colourButton(settings.tint.primary, put('primary'), { label: 'Main colour' }), accent = colourButton(settings.tint.secondary, put('secondary'), { label: 'Accent colour' });
  return { main, accent, element: h('div.pair', h('label', 'Main', main), h('label', 'Accent', accent)) };
}
/** Previews in one of the game's tints, on the chassis too. */
function useTint([id, name, a, b]) {
  settings.tint = { primary: '#' + a, secondary: '#' + b, name };
  settings.outfit.tint = 'g:' + id;
  keepSettings();
}

/** Choosing the tint things are previewed in: the game's own or your own two colours. */
export function tintPicker(onchange) {
  const { main, accent, element } = tintPair(() => { settings.tint.name = undefined; settings.outfit.tint = ''; keepSettings(); onchange(); });
  return h('div.tintpick', element, h('div.tints', TINTS.map((t) => { const [, name, a, b] = t; return h('button', { type: 'button', title: name, 'aria-label': name, style: { '--a': '#' + a, '--b': '#' + b }, onclick: () => { useTint(t); main.set('#' + a); accent.set('#' + b); onchange(); } }); })));
}

/** Any of the game's own tints but the one in use. `bright` leaves out those with a near-black colour, which mixes into nothing. */
export function randomTint(bright = false) {
  const lit = (c) => Math.max(...hexToRgb(c)) > 90, list = TINTS.filter(([, n, a, b]) => n !== settings.tint.name && (!bright || lit(a) && lit(b))), one = list[Math.floor(Math.random() * list.length)];
  useTint(one);
  return one[0];
}

/** The full window, over the editor. */
export function openChassis(doc, onclose) {
  const host = h('div.chassis'), box = h('dialog.chassis-box', h('header', h('h2', `${doc.name} on a chassis`), iconButton('close', 'Close', () => box.close())), host);
  document.body.append(box);
  box.showModal();
  const m = mount(host, doc, { shot: ['tag', 'pip', 'emote'].includes(doc.kind) ? 'head' : ['banner', 'medal'].includes(doc.kind) ? 'banner' : 'front' });
  box.addEventListener('close', () => { m.close(); box.remove(); onclose?.(); });
}
