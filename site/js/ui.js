// Small interface kit: elements, icons, pop-ups, dialogs, the colour picker.

import { mixes, KINDS, hexToRgb, rgbToHex, isSlotted, isPatterned, seenCss } from './tint.js';
import { toHsv, fromHsv } from './colour.js';

/** h('button.main', {onclick}, 'text', child…) */
export function h(tag, props, ...kids) {
  const [name, ...classes] = tag.split('.');
  const e = document.createElement(name || 'div');
  if (classes.length) e.className = classes.join(' ');
  if (props instanceof Node || Array.isArray(props) || typeof props !== 'object' || props === null) { kids.unshift(props); props = {}; }
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') for (const [n, x] of Object.entries(v)) n.startsWith('--') ? e.style.setProperty(n, x) : e.style[n] = x;
    else if (k === 'data') Object.assign(e.dataset, v);
    else if (k in e && !['list', 'form', 'width', 'height'].includes(k)) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  add(e, kids);
  return e;
}
function add(e, kids) { for (const k of kids.flat(9)) if (k !== null && k !== undefined && k !== false && k !== true) e.append(k); }
export const fill = (e, ...kids) => { e.replaceChildren(); add(e, kids); return e; };

const ICONS = {
  move: 'M5 3l14 8-6 1.5L10 19z', hand: 'M8 12V5.5a1.5 1.5 0 013 0V11m0-6.5a1.5 1.5 0 013 0V11m0-4.5a1.5 1.5 0 013 0V14c0 4-2 7-6 7-3 0-4.5-1.5-6-4l-2.5-4a1.5 1.5 0 012.5-1.5L8 14',
  zoom: 'M10.5 17a6.5 6.5 0 100-13 6.5 6.5 0 000 13zM15.5 15.5L21 21', brush: 'M20 4L10 14M9 14c-3 0-3.5 2-4 4-.3 1.2-1 2-2 2 4 1.5 8.5 0 8.5-3.5 0-1.5-1-2.5-2.5-2.5z',
  eraser: 'M8 20h12M5 15l9-10 6 5.5L11.5 20H8l-3-3a1.5 1.5 0 010-2zM9.5 10l6 5.5', bucket: 'M4 13l8-8 8 8-7 7a2 2 0 01-2.8 0L4 13zm0 0h15M9 2l3 3M21 16s1.5 2.2 1.5 3.3a1.5 1.5 0 01-3 0C19.5 18.2 21 16 21 16z',
  pick: 'M14 6l4 4M12.5 7.5l4 4L8 20H4v-4zM15 5a2.8 2.8 0 014 4l-1.5 1.5-4-4z', shape: 'M4 4h10v10H4zM14.5 9.2a6 6 0 11-5.3 5.3', text: 'M5 7V4.5h14V7M12 4.5V20M9 20h6',
  picture: 'M4 5h16v14H4zM4 16l5-5 4 4 2.5-2.5L20 17M15.5 9.5h.01', marquee: 'M4 8V4h4M12 4h0M16 4h4v4M20 12h0M20 16v4h-4M12 20h0M8 20H4v-4M4 12h0', ellipse: 'M12 4c5 0 8 3.6 8 8s-3 8-8 8-8-3.6-8-8 3-8 8-8z',
  lasso: 'M12 5c5 0 8.5 2 8.5 5S17 15 12 15s-8.5-2-8.5-5S7 5 12 5zM7 14c-1.5 1-1.5 3 0 3.5S8 20 6 21', wand: 'M4 20L14 10M15 3v3M15 11v3M10 8.5h3M17.5 8.5H20M18 5l-1.5 1.5M18 12l-1.5-1.5', swap: 'M4 8h13l-3.5-3.5M20 16H7l3.5 3.5',
  gradient: 'M4 5h16v14H4zM8 5v14M11 5v14M13.5 5v14M15.5 5v14M17 5v14', undo: 'M8 5L4 9l4 4M4 9h10a5.5 5.5 0 010 11h-3', redo: 'M16 5l4 4-4 4M20 9H10a5.5 5.5 0 000 11h3', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', close: 'M6 6l12 12M18 6L6 18',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 100-6 3 3 0 000 6z', eyeoff: 'M4 4l16 16M9.5 5.900A9 9 0 0112 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 01-3 3.7M6.3 7.5A16 16 0 002.5 12S6 18.5 12 18.5a9 9 0 004-.9', lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3', unlock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 016.7-1.5',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', left: 'M15 6l-6 6 6 6', right: 'M9 6l6 6-6 6', clip: 'M7 4v11h12M16 12l3 3-3 3', play: 'M7 4.5v15l12-7.5z', pause: 'M8 5v14M16 5v14',
  folder: 'M3 6h6l2 2.5h10V19H3z', file: 'M6 3h8l4 4v14H6zM14 3v4h4', save: 'M12 4v11M7.5 10.5L12 15l4.5-4.5M4 19h16', send: 'M13 5h6v6M19 5l-9 9M10 6H5v13h13v-5', body: 'M12 7.5a2.7 2.7 0 100-5.400 2.7 2.7 0 000 5.400zM6 10.5c4-1.5 8-1.5 12 0M9 10v5l-1 7M15 10v5l1 7M9 15h6', menu: 'M4 7h16M4 12h16M4 17h16', more: 'M6 12h.01M12 12h.01M18 12h.01',
  check: 'M5 12.5l4.5 4.5L19 7', dice: 'M5 5h14v14H5zM9 9h.01M15 15h.01M15 9h.01M9 15h.01', heart: 'M12 20S4 15 4 9.5A4.3 4.3 0 0112 7a4.3 4.3 0 018 2.5C20 15 12 20 12 20z', flipx: 'M12 4v16M9 7l-5 10h5zM15 7l5 10h-5z', flipy: 'M4 12h16M7 9l10-5v5zM7 15l10 5v-5z', sliders: 'M5 7h8M17 7h2M5 17h2M11 17h8M15 5v4M9 15v4', help: 'M9 9a3 3 0 115 2.3c-1.2 1-2 1.5-2 3M12 18h.01', magic: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
};
export function icon(name, size = 20) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('class', 'icon'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(s.namespaceURI, 'path');
  p.setAttribute('d', ICONS[name] ?? ICONS.more);
  if (name === 'more' || name === 'dice') s.classList.add('dots');
  s.append(p);
  return s;
}
export const iconButton = (name, title, onclick, cls = '') => h('button.ib' + (cls && '.' + cls), { type: 'button', title, 'aria-label': title, onclick }, icon(name));
export const button = (label, onclick, { kind = '', ico, title, disabled } = {}) => h('button.btn' + (kind && '.' + kind), { type: 'button', onclick, title, disabled }, ico && icon(ico, 18), label);

// Pop-ups.

let open = null;
/** Shows `content` beside `anchor` (an element, or {x, y}). Returns a function that closes it. */
export function popover(anchor, content, { cls = '', onclose, side } = {}) {
  const under = open?.box.contains(anchor) ? open : null; // one opened from inside another keeps it open
  if (!under) open?.();
  const box = h('div.pop' + (cls && '.' + cls), {}, content);
  (under?.box ?? anchor.closest?.('dialog') ?? document.body).append(box); // a dialog covers everything outside itself
  const place = () => {
    const a = anchor.getBoundingClientRect?.() ?? { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y }, w = box.offsetWidth, t = box.offsetHeight;
    let x = side === 'left' ? a.left - w - 8 : side === 'right' ? a.right + 8 : a.left, y = side ? a.top : a.bottom + 6;
    if (side === 'left' && x < 8) x = a.left;
    if (!side && y + t > innerHeight - 8 && a.top - t - 6 > 8) y = a.top - t - 6;
    box.style.left = Math.max(8, Math.min(innerWidth - w - 8, x)) + 'px';
    box.style.top = Math.max(8, Math.min(innerHeight - t - 8, y)) + 'px';
  };
  place();
  const outside = (e) => { if (!box.contains(e.target) && !anchor.contains?.(e.target)) close(); };
  const key = (e) => { if (e.key === 'Escape' && open === close) { e.preventDefault(); e.stopImmediatePropagation(); close(); anchor.focus?.(); } };
  const close = () => { if (open !== close && open?.box && box.contains(open.box)) open(); if (open === close) open = under; box.remove(); removeEventListener('pointerdown', outside, true); removeEventListener('keydown', key, true); onclose?.(); };
  setTimeout(() => { addEventListener('pointerdown', outside, true); addEventListener('keydown', key, true); });
  close.place = place; close.box = box;
  return open = close;
}
export const closePopover = () => open?.();

/** items: [label, action, {key, off, on}] or null for a line. */
export function menu(anchor, items, opts = {}) {
  let close;
  const list = h('div.menu', { role: 'menu' }, items.filter((i) => i !== undefined && i !== false).map((i) => i === null ? h('hr') : h('button', { type: 'button', role: 'menuitem', disabled: i[2]?.off, onclick: () => { close(); i[1](); } }, h('span.tick', i[2]?.on ? icon('check', 14) : ''), h('span', i[0]), h('kbd', i[2]?.key ?? ''))));
  list.addEventListener('keydown', (e) => {
    const all = [...list.querySelectorAll('button:not(:disabled)')], at = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus(); }
  });
  close = popover(anchor, list, { cls: 'menupop', ...opts });
  if (opts.focus !== false) list.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  return close;
}

export function toast(text, { bad = false, action } = {}) {
  document.querySelector('.toast')?.remove();
  const t = h('div.toast' + (bad ? '.bad' : ''), { role: 'status' }, h('span', text), action && h('button', { type: 'button', onclick: () => { t.remove(); action[1](); } }, action[0]));
  ([...document.querySelectorAll('dialog[open]')].pop() ?? document.body).append(t);
  setTimeout(() => t.remove(), bad || action ? 9000 : 3500);
}

/** A window over the page. `make(close)` gives its content. Resolves with what close() was given. */
export function dialog(title, make, { wide = false, live = false } = {}) {
  return new Promise((done) => {
    const d = h('dialog' + (wide ? '.wide' : '') + (live ? '.floating' : ''));
    let value;
    const close = (v) => { value = v; d.close(); };
    d.append(h('header', h('h2', title), iconButton('close', 'Close', () => close())), h('div.body', make(close, d)));
    d.addEventListener('close', () => { d.remove(); done(value); });
    d.addEventListener('pointerdown', (e) => { if (e.target === d && !live) close(); });
    document.body.append(d);
    d.showModal();
  });
}
export const confirmBox = (title, text, yes, kind = 'danger') => dialog(title, (close) => [h('p', text), h('div.row.end', button('Cancel', () => close(false)), button(yes, () => close(true), { kind }))]);

// Fields.

export function slider(label, value, min, max, step, oninput, { unit = '', ondone, wide } = {}) {
  const num = h('input.num', { type: 'number', min, max, step, value: +(+value).toFixed(2), 'aria-label': label });
  const range = h('input', { type: 'range', min, max, step, value, 'aria-label': label });
  const show = () => range.style.setProperty('--at', `${(range.value - min) / (max - min) * 100}%`);
  range.oninput = () => { num.value = +(+range.value).toFixed(2); show(); oninput(+range.value); };
  num.oninput = () => { if (num.value === '') return; range.value = num.value; show(); oninput(+num.value); };
  range.onchange = num.onchange = () => ondone?.();
  show();
  return h('label.slider' + (wide ? '.widerow' : ''), h('span', label), range, h('span.numbox', num, unit && h('i', unit)));
}
export const choice = (options, value, onpick, cls = '') => h('div.choice' + (cls && '.' + cls), { role: 'group' }, options.map(([v, label, title]) => h('button', { type: 'button', className: v === value ? 'on' : '', 'aria-pressed': String(v === value), title: title ?? '', onclick: (e) => { for (const b of e.currentTarget.parentNode.children) { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); } e.currentTarget.classList.add('on'); e.currentTarget.setAttribute('aria-pressed', 'true'); onpick(v); } }, label)));
export const toggle = (label, on, onchange) => h('label.toggle', h('input', { type: 'checkbox', checked: on, onchange: (e) => onchange(e.target.checked) }), h('i'), h('span', label));
export const select = (options, value, onchange, label) => h('select', { 'aria-label': label ?? '', onchange: (e) => onchange(e.target.value) }, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));

// Colours.

/** The colours that mean something to the game for a kind: [hex, name, what it does]. */
export function slots(kind) {
  const k = KINDS[kind].slots;
  if (!k) return null;
  const says = { primary: ['Main', 'the tint\'s first colour'], secondary: ['Accent', 'the tint\'s second colour'], white: ['White', 'always white'] };
  const out = [['#ff0000', ...says[k.r]], ['#0000ff', ...says[k.b]]];
  if (KINDS[kind].under) out[0][2] = 'the tint\'s second colour, with the pattern you wear on it';
  if (k.r !== 'primary') out.reverse();
  if (k.g) out.push(['#00ff00', 'Plain accent', 'the tint\'s second colour, never with a pattern']);
  out.push(kind === 'pattern' ? ['#000000', 'Black', 'always black'] : ['#000000', 'Clear', 'see-through: cuts a hole']);
  return out;
}
export const slotName = (kind, hex) => [...slots(kind) ?? [], ...mixes(kind)].find((s) => s[0] === hex)?.[1];

const recent = [];
/** A colour editor: {element, set(hex)}. Calls onchange(hex) as it moves and ondone() when let go. */
export function colourEditor(value, onchange, { kind, tint, clean, ondone, near = [] } = {}) {
  let [H, S, V] = toHsv(...hexToRgb(value)), hex = value;
  const field = h('canvas.sv', { width: 220, height: 130, tabIndex: 0, 'aria-label': 'Shade' }), knob = h('i.knob'), hue = h('input.hue', { type: 'range', min: 0, max: 360, step: 1, 'aria-label': 'Hue' });
  const text = h('input.hex', { type: 'text', maxLength: 7, spellcheck: false, 'aria-label': 'Hex colour' });
  const nums = ['R', 'G', 'B'].map((n) => h('input.num', { type: 'number', min: 0, max: 255, 'aria-label': n }));
  const slotRow = h('div.slotrows'), seenNote = h('div.seen');
  const draw = () => {
    const g = field.getContext('2d'), [r, gg, b] = fromHsv(H, 1, 1);
    g.fillStyle = `rgb(${r},${gg},${b})`; g.fillRect(0, 0, 220, 130);
    let q = g.createLinearGradient(0, 0, 220, 0); q.addColorStop(0, '#fff'); q.addColorStop(1, '#fff0'); g.fillStyle = q; g.fillRect(0, 0, 220, 130);
    q = g.createLinearGradient(0, 0, 0, 130); q.addColorStop(0, '#0000'); q.addColorStop(1, '#000'); g.fillStyle = q; g.fillRect(0, 0, 220, 130);
    knob.style.left = S * 100 + '%'; knob.style.top = (1 - V) * 100 + '%'; knob.style.background = hex;
    hue.value = H * 360;
    if (document.activeElement !== text) text.value = hex;
    hexToRgb(hex).forEach((v, i) => { if (document.activeElement !== nums[i]) nums[i].value = v; });
    if (kind && isSlotted(kind)) {
      const row = (list) => h('div.slots', list.map(([c, name, what]) => h('button' + (c === hex ? '.on' : ''), { type: 'button', title: `${name}: ${what}`, onclick: () => { set(c); onchange(c); ondone?.(); } }, slotChip(c, kind, tint()), name)));
      fill(slotRow, row(slots(kind)), h('small', 'Extra tints, mixed from the two'), row(mixes(kind)));
      if (!slotName(kind, hex)) fill(seenNote, h('i.chip', { style: { '--c': seenCss(hex, kind, tint(), clean) } }), 'What the game makes of this colour with the current tint.');
      else seenNote.replaceChildren();
    }
  };
  const set = (c) => { hex = c; const n = toHsv(...hexToRgb(c)); if (n[1] && n[2]) H = n[0]; if (n[2]) S = n[1]; V = n[2]; draw(); };
  const own = () => { hex = rgbToHex(...fromHsv(H, S, V)); draw(); onchange(hex); };
  const track = (e) => { const r = field.getBoundingClientRect(); S = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); V = 1 - Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)); own(); };
  field.onpointerdown = (e) => { field.setPointerCapture(e.pointerId); track(e); field.onpointermove = track; field.onpointerup = () => { field.onpointermove = null; keep(); }; };
  field.onkeydown = (e) => { const d = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }[e.key]; if (!d) return; e.preventDefault(); S = Math.max(0, Math.min(1, S + d[0])); V = Math.max(0, Math.min(1, V + d[1])); own(); };
  hue.oninput = () => { H = hue.value / 360; own(); }; hue.onchange = () => keep();
  text.oninput = () => { const c = text.value.trim().replace(/^#?/, '#').toLowerCase(); if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(c)) { const full = rgbToHex(...hexToRgb(c)); set(full); onchange(full); } };
  text.onchange = () => { text.value = hex; keep(); };
  nums.forEach((n) => { n.oninput = () => { const c = rgbToHex(...nums.map((x) => Math.max(0, Math.min(255, +x.value || 0)))); set(c); onchange(c); }; n.onchange = () => keep(); });
  const keep = () => { const i = recent.indexOf(hex); if (i >= 0) recent.splice(i, 1); recent.unshift(hex); recent.length = Math.min(recent.length, 10); ondone?.(); };
  const eye = 'EyeDropper' in window && iconButton('pick', 'Pick a colour from anywhere on screen', async () => { try { const r = await new window.EyeDropper().open(); set(r.sRGBHex); onchange(hex); keep(); } catch { /* cancelled */ } });
  const others = [...new Set([...near, ...recent])].slice(0, 14);
  const element = h('div.picker', slotRow, h('div.svbox', field, knob), hue, h('div.row', text, nums, eye), others.length ? h('div.swatches', others.map((c) => h('button', { type: 'button', title: c, style: { background: c }, onclick: () => { set(c); onchange(c); ondone?.(); } }))) : null, seenNote);
  draw();
  return { element, set };
}

/** A swatch that opens the colour editor. */
export function colourButton(value, onchange, { kind, tint, clean, ondone, label = 'Colour', near } = {}) {
  let now = value;
  const paint = () => { b.firstChild.classList.toggle('patterned', !!kind && isPatterned(now, kind)); b.style.setProperty('--c', kind ? seenCss(now, kind, tint(), clean) : now); b.lastChild.textContent = (kind && slotName(kind, now)) || now; };
  const b = h('button.swatch', { type: 'button', title: label, 'aria-label': label, onclick: () => {
    const p = colourEditor(now, (c) => { now = c; paint(); onchange(c); }, { kind, tint, clean, ondone, near: typeof near === 'function' ? near() : near });
    popover(b, p.element, { side: 'left' });
  } }, h('i.chip'), h('span'));
  paint();
  b.set = (c) => { now = c; paint(); };
  return b;
}
/** A chip in the colour the game makes of `hex`, striped where the worn pattern shows. */
export const slotChip = (hex, kind, tint, clean) => h('i.chip' + (isPatterned(hex, kind) ? '.patterned' : ''), { style: { '--c': seenCss(hex, kind, tint, clean) } });
export const chip = (c, title) => h('i.chip', { style: { '--c': c }, title: title ?? '' });
