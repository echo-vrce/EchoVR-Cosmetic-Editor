// Everything but the editor: the start page, one page per kind of cosmetic,
// and the makers for tints, emissives and titles.

import { KINDS, isArt, isSlotted, tinted, hexToRgb, rgbToHex } from './tint.js';
import { fromHsl, toHsl } from './colour.js';
import { makeDoc, flatten, canvasOf, unpack } from './doc.js';
import { TINTS, LIGHTS, TITLES } from './stock.js';
import { h, fill, icon, iconButton, button, toast, confirmBox, colourEditor, colourButton, slider, menu, choice } from './ui.js';
import { settings, listDesigns, loadDesign, deleteDesign, saveDesign } from './store.js';
import { mount } from './chassis.js';
import { echo, askEcho, onEcho, items, stockFace, stockDoc } from './game.js';
import { sendToApp, saveProject } from './export.js';
import { thumb } from './studio.js';

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const go = (hash) => { location.hash = hash; };
export const openDoc = async (doc) => { await saveDesign(doc, isArt(doc.kind) ? thumb(doc).toDataURL('image/webp', 0.85) : null).catch(() => {}); fresh = doc; go(`edit/${doc.id}`); };
export let fresh = null;

/** What a design looks like on a card. */
function face(doc, tint, size = 260) {
  if (doc.kind === 'tint') return h('div.face.two', { style: { '--a': doc.primary, '--b': doc.secondary } });
  if (doc.kind === 'emissive') return h('div.face.light', { style: { '--g': `linear-gradient(90deg, ${[...doc.colors, doc.colors[0]].join(',')})`, '--t': doc.rate ? Math.max(0.5, 1000 / doc.rate) + 's' : '0s', '--c': doc.colors[0] } }, h('i'));
  if (doc.kind === 'title') return h('div.face.words', doc.text);
  const k = KINDS[doc.kind], c = flatten(doc, { scale: Math.min(1, size / Math.max(k.w, k.h)), frame: doc.kind === 'emote' ? Math.min(3, doc.frames.length - 1) : 0 }), out = canvasOf(c.width, c.height), g = out.getContext('2d');
  g.drawImage(tinted(c, doc.kind, tint, { clean: doc.clean }), 0, 0);
  const box = h('div.face', out);
  if (doc.kind === 'emote') { // moves while pointed at
    let t = null, i = 0, pics = null;
    box.addEventListener('pointerenter', () => { pics ??= doc.frames.map((_, n) => { const f = tinted(flatten(doc, { frame: n, scale: 0.75 }), 'emote', tint), q = canvasOf(f.width, f.height); q.getContext('2d').drawImage(f, 0, 0); return q; }); t ??= setInterval(() => g.drawImage(pics[i = (i + 1) % pics.length], 0, 0, out.width, out.height), 1000 / doc.fps); });
    box.addEventListener('pointerleave', () => { clearInterval(t); t = null; });
  }
  return box;
}
/** Draws a card's picture only once it comes into sight. */
const lazy = (make, cls) => { const box = h('div.face.wait' + (cls ? '.' + cls : '')), o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); setTimeout(async () => { try { box.replaceWith(await make()); } catch { box.classList.remove('wait'); } }); } }, { rootMargin: '300px' }); o.observe(box); return box; };

/** One of the game's own items: press it to start a design from it. */
const stockCard = (it) => h('button.card.' + it.kind, { type: 'button', title: `Start from ${it.name}`, onclick: () => openStock(it) }, isArt(it.kind) ? lazy(async () => {
  const c = await stockFace(it, settings.tint), box = h('div.face', c);
  if (it.frames?.length > 1) { // moves while pointed at
    let t = null, i = 0, pics = null;
    box.addEventListener('pointerenter', async () => { pics ??= Promise.all(it.frames.map((f) => stockFace({ ...it, picture: f }, settings.tint, 128))); const all = await pics; if (box.matches(':hover')) t ??= setInterval(() => { const g = c.getContext('2d'); g.drawImage(all[i = (i + 1) % all.length], 0, 0, c.width, c.height); }, 1000 / 15); });
    box.addEventListener('pointerleave', () => { clearInterval(t); t = null; });
  }
  return box;
}, it.kind) : face(it, settings.tint), h('span', it.name));
async function openStock(it) { try { await openDoc(await stockDoc(it)); } catch (e) { toast(e.message, { bad: true }); } }
/** The game's items of one kind, or how to get them. */
async function stockGrid(kind) {
  const all = await items(), list = all[kind] ?? (kind === 'title' ? TITLES.map((text) => ({ id: text, name: text, text, kind })) : null);
  if (list) return h('div.grid', list.map(stockCard));
  return h('div.callout', h('p', `Choose your Echo VR folder to see every ${KINDS[kind].name.toLowerCase()} in the game and start from any of them. They are read on your computer and never uploaded, which is why this page cannot show them by itself.`), button('Choose Echo folder', () => askEcho(), { kind: 'main', ico: 'folder' }));
}
/** The shape of a cosmetic, shown on its card until there is a real one. */
const outline = (kind) => { const k = KINDS[kind]; if (kind === 'tint') return face({ kind, ...settings.tint }); if (kind === 'emissive') return face({ kind, colors: ['#28c8ff', '#ff7d1e'], rate: 300 }); if (kind === 'title') return face({ kind, text: 'Dunk Master' }); return h('div.face', h('i.blank.' + kind, { style: { aspectRatio: `${k.w} / ${k.h}` } })); };

function mineCard(d, again) {
  const pic = d.thumb ? h('div.face', h('img', { src: d.thumb, alt: '' })) : d.data && !isArt(d.kind) ? face({ ...makeDoc(d.kind), ...d.data }, settings.tint) : h('div.face');
  return h('div.card.' + d.kind, h('button.open', { type: 'button', onclick: () => go(`edit/${d.id}`), title: `Open ${d.name}` }, pic, h('span', d.name)), iconButton('more', 'More', (e) => menu(e.currentTarget, [
    ['Open', () => go(`edit/${d.id}`)],
    ['Make a copy', async () => { const c = await loadDesign(d.id); c.id = makeDoc(d.kind).id; c.name += ' copy'; await saveDesign(c, d.thumb); again(); }],
    ['Export to the app…', async () => sendToApp(await loadDesign(d.id))], ['Save design file', async () => saveProject(await loadDesign(d.id))], null,
    ['Delete', async () => { if (await confirmBox(`Delete ${d.name}?`, 'It is only kept in this browser, so this cannot be undone.', 'Delete')) { await deleteDesign(d.id); again(); } }]])));
}

const pickFile = (accept) => new Promise((done) => { const i = h('input', { type: 'file', accept, onchange: () => done(i.files[0]) }); i.click(); });
export async function openFile(f) {
  f ??= await pickFile('.echostudio,.json');
  if (!f) return;
  try { const d = JSON.parse(await f.text()); if (d.format !== 'echostudio') throw new Error('That is not a design file from this site.'); const doc = await unpack(d.design); doc.id = makeDoc(doc.kind).id; await openDoc(doc); } catch (e) { toast(e instanceof SyntaxError ? 'That is not a design file from this site.' : e.message, { bad: true }); }
}

const top = (...kids) => h('header.site', h('a.brand', { href: '#' }, logo(), h('b', 'Echo Cosmetics Studio')), h('span.grow'), ...kids);
const logo = () => h('span.logo', { 'aria-hidden': 'true' }, h('i'), h('i'));
function echoButton() {
  const b = h('button.btn', { type: 'button', onclick: () => askEcho() });
  const show = () => fill(b, icon(echo() ? 'check' : 'folder', 18), echo() ? 'Echo VR found' : 'Choose Echo folder');
  show(); b.title = 'Read stock cosmetics and the chassis from your own copy. Nothing is uploaded.';
  const off = onEcho(show); b.addEventListener('gone', off);
  return b;
}
const foot = () => h('footer.site', h('p', 'Made by players. Not connected with Ready At Dawn or Meta. Your designs stay in this browser, and Echo VR\'s files never leave your computer.'), h('p', h('a', { href: 'https://github.com/echo-vrce/EchoVR-Cosmetic-Editor' }, 'Source and the PC and Quest app on GitHub')));

// The start page.

export function home(root) {
  const mine = h('section.mine');
  const list = async () => { const all = await listDesigns(); mine.hidden = !all.length; fill(mine, h('h2', 'Your designs'), h('div.grid', all.map((d) => mineCard(d, list)))); };
  list();
  let shown = 'tag', turn = 0;
  const wall = h('div'), cards = h('div.kinds');
  const drawWall = async () => { const now = ++turn, grid = await stockGrid(shown); if (now === turn) fill(wall, grid); };
  const drawCards = async () => {
    const all = await items();
    fill(cards, Object.entries(KINDS).map(([id, k]) => { const it = isArt(id) && all[id]?.[Math.min(LEAD[id] ?? 3, all[id].length - 1)]; return h('a.kindcard.' + id, { href: `#${id}` }, it ? lazy(async () => h('div.face', await stockFace(it, settings.tint)), id) : outline(id), h('b', k.name), h('span', k.blurb)); }),
      h('a.kindcard.suit', { href: '#chassis' }, h('div.face', icon('body', 72)), h('b', 'Try on a chassis'), h('span', 'Mix any suit, stock items and your own designs')));
  };
  const redraw = () => { drawCards(); drawWall(); };
  redraw();
  root.append(h('div.page',
    top(button('Open design file', () => openFile(), { ico: 'file' }), echoButton()),
    h('main',
      h('section.hero', h('h1', 'Make your own Echo VR cosmetics'), h('p', 'Pick what you want to make. You see it in your tint, the way the game paints it, and can try it on any chassis.')),
      h('section', cards),
      mine,
      h('section', h('div.head', h('h2', 'Start from one in the game'), choice(Object.entries(KINDS).map(([id, k]) => [id, k.plural]), shown, (v) => { shown = v; drawWall(); }, 'tabsline')), wall)),
    foot()));
  return onEcho(redraw);
}
const LEAD = { tag: 6, banner: 6, emblem: 8, pip: 4, pattern: 6, medal: 3, emote: 5 };

// The fitting room: a chassis and everything it can wear.

export function fittingRoom(root) {
  const host = h('div.chassis');
  root.append(h('div.fitting', h('header.top', iconButton('left', 'All cosmetics', () => go('')), h('b', 'Try on a chassis'), h('span.grow'), echoButton()), host));
  const m = mount(host, null);
  return () => m.close();
}

// One kind.

export function kindPage(root, kind) {
  const K = KINDS[kind], mine = h('section.mine'), stock = h('section.stock');
  const list = async () => { const all = (await listDesigns()).filter((d) => d.kind === kind); mine.hidden = !all.length; fill(mine, h('h2', `Your ${K.plural.toLowerCase()}`), h('div.grid', all.map((d) => mineCard(d, list)))); };
  list();
  const blank = () => openDoc(makeDoc(kind));
  const fromPicture = async () => {
    const f = await pickFile('image/*'); if (!f) return;
    const doc = makeDoc(kind, { name: f.name.replace(/\.\w+$/, '').slice(0, 50) });
    pending = f; openDoc(doc);
  };
  const drawStock = async () => { const grid = await stockGrid(kind); fill(stock, h('h2', `${K.plural} in the game`), grid); };
  const off = onEcho(drawStock);
  drawStock();
  root.append(h('div.page', top(echoButton()), h('main',
    h('section.hero.small', h('a.back', { href: '#' }, icon('left', 16), 'All cosmetics'), h('h1', K.plural), h('p', K.blurb + (K.w ? `. ${K.w} × ${K.h} pixels in the game.` : '.'))),
    h('section', h('div.starts', bigStart('plus', 'Blank', isArt(kind) ? 'An empty canvas' : 'From nothing', blank), isArt(kind) && bigStart('picture', 'From a picture', isSlotted(kind) ? 'Any image, turned into tintable parts' : 'Any image of yours', fromPicture), bigStart('dice', 'Surprise me', isArt(kind) || kind === 'title' ? 'A random one from the game' : 'Random colours', () => surprise(kind)))),
    mine,
    stock), foot()));
  return off;
}
const bigStart = (ico, name, text, onclick) => h('button.start', { type: 'button', onclick }, icon(ico, 26), h('b', name), h('span', text));
export let pending = null;
export const takePending = () => { const p = pending; pending = null; return p; };

async function surprise(kind) {
  if (isArt(kind) && !echo() && !await askEcho()) return;
  if (kind === 'tint') { const x = Math.random(); return openDoc(makeDoc(kind, { name: `${pick(FIRST)} ${pick(SECOND)}`, primary: hsl(x, 0.45 + Math.random() * 0.5, 0.16 + Math.random() * 0.3), secondary: hsl(x + pick([0.08, 0.33, 0.42, 0.5, 0.58]), 0.5 + Math.random() * 0.5, 0.55 + Math.random() * 0.3) })); }
  if (kind === 'emissive') { const x = Math.random(), n = 1 + Math.floor(Math.random() * 3); return openDoc(makeDoc(kind, { name: `${pick(FIRST)} ${pick(SECOND)}`, colors: Array.from({ length: n }, (_, i) => hsl(x + i * pick([0.12, 0.33, 0.5]), 1, 0.45 + Math.random() * 0.2)), rate: pick([60, 100, 180, 400]) })); }
  if (kind === 'title') { const text = pick(TITLES); return openDoc(makeDoc(kind, { name: text, text })); }
  openStock(pick((await items())[kind]));
}
const FIRST = ['Solar', 'Velvet', 'Static', 'Copper', 'Lunar', 'Neon', 'Quiet', 'Feral', 'Frozen', 'Rusty', 'Electric', 'Hollow'], SECOND = ['Drift', 'Comet', 'Tide', 'Orchard', 'Signal', 'Ember', 'Circuit', 'Mirage', 'Falcon', 'Canyon', 'Static', 'Bloom'];
const hsl = (a, s, l) => rgbToHex(...fromHsl((a % 1 + 1) % 1, s, l));

// Tints, emissives and titles.

export function maker(root, doc) {
  const kind = doc.kind, K = KINDS[kind], form = h('div.form'), stageBox = h('div.live'), sample = h('div.samples'), sampleBox = h('section', { hidden: true }, h('h3', 'On other cosmetics'), sample);
  let view, timer;
  const save = () => { clearTimeout(timer); timer = setTimeout(() => saveDesign(doc, null).catch(() => {}), 500); };
  const changed = () => { save(); view.update(doc); if (kind === 'tint') samples(); if (kind === 'emissive') bar(); };
  const name = h('input.name', { value: doc.name, 'aria-label': 'Name', maxLength: 60, oninput: (e) => { doc.name = e.target.value || K.name; save(); } });
  const samples = () => {
    clearTimeout(samples.t);
    samples.t = setTimeout(async () => {
      const all = await items(), tint = { primary: doc.primary, secondary: doc.secondary }, some = echo() ? ['tag', 'pip', 'emblem', 'pattern', 'banner'].map((k) => all[k][Math.min(LEAD[k], all[k].length - 1)]) : [];
      sampleBox.hidden = !some.length;
      fill(sample, await Promise.all(some.map(async (it) => h('div.face', await stockFace(it, tint)))));
    }, 60);
  };
  const strip = h('div.lightbar', h('i')), bar = () => { strip.style.setProperty('--n', doc.colors.length); };
  let frame;
  function drawForm() {
    if (kind === 'tint') {
      const two = [['primary', 'Main colour'], ['secondary', 'Accent colour']].map(([k, label]) => { const e = colourEditor(doc[k], (c) => { doc[k] = c; changed(); }); return h('section', h('h3', label), e.element); });
      const harmony = (d) => { const [x, s, l] = toHsl(...hexToRgb(doc.primary)); doc.secondary = hsl(x + d, Math.max(0.35, s), l < 0.5 ? 0.68 : 0.25); drawForm(); changed(); };
      fill(form, h('div.columns', two), h('section', h('h3', 'Match the accent to the main colour'), h('div.chips', [['Opposite', 0.5], ['Neighbour', 0.09], ['Warm turn', -0.12], ['Third', 1 / 3], ['Split', 0.42], ['Same hue', 0]].map(([n, d]) => h('button', { type: 'button', onclick: () => harmony(d) }, n)), h('button', { type: 'button', onclick: () => { [doc.primary, doc.secondary] = [doc.secondary, doc.primary]; drawForm(); changed(); } }, 'Swap the two'))),
        h('section', h('h3', 'Start from one in the game'), h('div.tints', TINTS.map(([, n, a, b]) => h('button', { type: 'button', title: n, 'aria-label': n, style: { '--a': '#' + a, '--b': '#' + b }, onclick: () => { doc.primary = '#' + a; doc.secondary = '#' + b; drawForm(); changed(); } })))), sampleBox);
      samples();
    }
    if (kind === 'emissive') {
      fill(form, h('section', h('h3', 'Lights'), strip, h('p.quiet', doc.colors.length > 1 ? 'The lights move between these.' : 'One colour stays steady. Add another to make the lights move.')),
        h('section', h('h3', 'Colours'), h('div.lights', doc.colors.map((c, i) => h('div', colourButton(c, (n) => { doc.colors[i] = n; changed(); }, { label: `Colour ${i + 1}` }), doc.colors.length > 1 && iconButton('close', 'Remove', () => { doc.colors.splice(i, 1); drawForm(); changed(); }))), doc.colors.length < 3 && button('Add a colour', () => { doc.colors.push(hsl(Math.random(), 1, 0.55)); if (!doc.rate) doc.rate = 100; drawForm(); changed(); }, { ico: 'plus' }))),
        doc.colors.length > 1 && h('section', slider('Speed', doc.rate, 0, 2000, 10, (v) => { doc.rate = v; changed(); }), h('p.quiet', '1000 is once a second. Most of the game\'s own are around 100.')),
        h('section', h('h3', 'Start from one in the game'), h('div.tints.wide', LIGHTS.filter((l) => !l[4]).map(([, n, cs, r]) => h('button', { type: 'button', title: n, 'aria-label': n, style: { background: `linear-gradient(90deg, ${cs.concat(cs.length < 2 ? cs : []).map((c) => '#' + c).join(',')})` }, onclick: () => { doc.colors = cs.slice(0, 3).map((c) => '#' + c); doc.rate = r; drawForm(); changed(); } })))));
      bar();
    }
    if (kind === 'title') {
      const count = h('p.quiet'), show = () => { const n = new TextEncoder().encode(doc.text).length; count.textContent = `${n} of 63 letters.` + (n > 34 ? ' Long titles run past the tag.' : ''); };
      fill(form, h('section', h('h3', 'Title'), h('input.big', { value: doc.text, maxLength: 63, 'aria-label': 'Title', oninput: (e) => { doc.text = e.target.value; if (!name.dataset.own) { doc.name = doc.text || 'Title'; name.value = doc.name; } show(); changed(); } }), count, h('p.quiet', 'Stick to English letters, numbers and simple signs: the game\'s lettering has no others.')),
        h('section', h('h3', 'Titles in the game'), h('div.chips', TITLES.map((t) => h('button', { type: 'button', onclick: () => { doc.text = t; doc.name = t; name.value = t; drawForm(); changed(); } }, t)))));
      show();
    }
  }
  name.addEventListener('input', () => { name.dataset.own = 1; });
  root.append(h('div.maker', h('header.top', iconButton('left', 'All designs', async () => { await saveDesign(doc, null).catch(() => {}); go(''); }), name, h('span.kind', K.name), h('span.grow'), button('Save design file', () => saveProject(doc), { ico: 'file' }), button('Export to app', () => sendToApp(doc), { kind: 'main', ico: 'send' })), h('div.split', form, stageBox)));
  drawForm();
  const off = kind === 'tint' ? onEcho(samples) : null;
  view = mount(stageBox, doc, { shot: kind === 'title' ? 'head' : 'front' });
  if (kind === 'emissive') { const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), tick = (now) => { frame = requestAnimationFrame(tick); const c = doc.colors.map(hexToRgb), at = (s) => 0.5 + 0.5 * Math.sin((now / 1000 * doc.rate / 1000 + s) * 2 * Math.PI); let x = c[0]; if (c[1]) x = mix(x, c[1], at(0)); if (c[2]) x = mix(x, c[2], at(1 / 3)); strip.style.setProperty('--c', rgbToHex(...x)); }; tick(0); }
  save();
  return () => { cancelAnimationFrame(frame); clearTimeout(timer); saveDesign(doc, null).catch(() => {}); view.close(); off?.(); };
}
