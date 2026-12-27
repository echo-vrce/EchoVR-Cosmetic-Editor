// The editor page: tools on the left, picture in the middle, panels on the right.

import { mixes, KINDS, isSlotted, tinted, seenCss } from './tint.js';
import { ADJUST, toHsl } from './colour.js';
import { SHAPES } from './shapes.js';
import { canvasOf, FILLS, FONTS, flatten, makePixels, drawLayers, unpack } from './doc.js';
import { Editor, TOOLS, pixelsOf } from './editor.js';
import { h, fill, icon, iconButton, button, popover, closePopover, menu, toast, dialog, confirmBox, slider, choice, toggle, select, colourButton, colourEditor, slots, slotName, chip, slotChip } from './ui.js';
import { settings, keepSettings, saveDesign } from './store.js';
import { openChassis, tintPicker, randomTint } from './chassis.js';
import { patternPicker, previewPattern } from './worn.js';
import { savePicture, saveProject, sendToApp } from './export.js';
import { readFrames } from './gif.js';
import { onEcho } from './game.js';

export const thumb = (doc, size = 220, pattern = null) => {
  const k = KINDS[doc.kind], c = flatten(doc, { scale: Math.min(1, size / Math.max(k.w, k.h)), frame: 0 }), t = tinted(c, doc.kind, settings.tint, { clean: doc.clean, pattern });
  const out = canvasOf(c.width, c.height);
  out.getContext('2d').drawImage(t, 0, 0);
  return out;
};
const BLENDS = [['source-over', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'], ['darken', 'Darken'], ['lighten', 'Lighten'], ['color-dodge', 'Colour dodge'], ['color-burn', 'Colour burn'], ['hard-light', 'Hard light'], ['soft-light', 'Soft light'], ['difference', 'Difference'], ['exclusion', 'Exclusion'], ['hue', 'Hue'], ['saturation', 'Saturation'], ['color', 'Colour'], ['luminosity', 'Luminosity'], ['lighter', 'Add'], ['destination-out', 'Cut out of what is below']];

export function studio(root, doc, { home }) {
  const kind = doc.kind, K = KINDS[kind];
  let saveTimer = null, saved = true;
  const stage = h('div.stage'), left = h('div.tools', { role: 'toolbar', 'aria-label': 'Tools' }), options = h('div.options'), edit = h('div.panel'), colours = h('div.panel.colours'), layerList = h('div.layers'), strip = h('div.frames'), zoomNote = h('button.zoomnote', { type: 'button', title: 'Fit to screen', onclick: () => ed.fit() });
  const nameBox = h('input.name', { value: doc.name, 'aria-label': 'Name', maxLength: 60, oninput: (e) => { doc.name = e.target.value || K.name; later(); } });
  const undo = iconButton('undo', 'Undo (Ctrl+Z)', () => ed.undo()), redo = iconButton('redo', 'Redo (Ctrl+Y)', () => ed.redo());
  const stateNote = h('span.saved', 'Saved here');
  let tab = 'edit';
  const tabs = h('div.tabs');
  const viewSwitch = K.slots || K.glow ? choice([['game', 'In game', 'With the tint applied, exactly as Echo VR shows it'], ['raw', 'Artwork', K.slots?.g ? 'The red, green and blue picture the game stores' : 'The red and blue picture the game stores']], 'game', (v) => { ed.view = v; ed.dirty = true; ed.paint(); drawLayerList(); }) : null;
  const tintButton = K.slots && h('button.tintbtn', { type: 'button', title: 'Tint to preview with', onclick: () => popover(tintButton, tintPicker(retint)) }, h('i'), h('i'), h('span', 'Tint'));
  const diceButton = K.slots && button('Random tint', () => { randomTint(); retint(); }, { ico: 'dice', title: 'Try it in another of the game\'s tints' });

  const patternName = h('span'), patternButton = K.under && h('button.btn', { type: 'button', title: 'Pattern to preview with: the game shows the one a player wears on the Accent parts', onclick: () => popover(patternButton, patternPicker(repattern)) }, icon('bucket', 18), patternName);
  async function repattern() { const p = await previewPattern().catch(() => null); if (!p) return; patternName.textContent = `Pattern: ${p.name}`; ed.pattern = p.pattern; ed.dirty = true; ed.paint(); }

  root.append(h('div.studio' + (settings.pro ? '.pro' : ''),
    h('header.top', iconButton('left', `All ${K.plural.toLowerCase()}`, leave), nameBox, h('span.kind', K.name), h('nav.menus', ['File', 'Edit', 'Image', 'Layer', 'Select', 'View'].map((m) => h('button', { type: 'button', onclick: (e) => menu(e.currentTarget, MENUS[m]()) }, m))), h('button.ib.allmenus', { type: 'button', title: 'Menu', 'aria-label': 'Menu', onclick: (e) => { const at = e.currentTarget; menu(at, ['File', 'Edit', 'Image', 'Layer', 'Select', 'View'].map((m) => [m, () => menu(at, MENUS[m]())])); } }, icon('menu')), undo, redo, stateNote, h('span.grow'),
      K.chassis ? button('View on chassis', () => openChassis(doc), { ico: 'body' }) : null, button('Export', (e) => menu(e.currentTarget, MENUS.Export(), { side: undefined }), { kind: 'main', ico: 'send' })),
    options, left, stage, h('aside', tabs, h('div.panels', edit, colours), h('div.layerbox', h('div.head', h('h3', 'Layers'), iconButton('up', 'Bring forward', () => ed.shift(1)), iconButton('down', 'Send back', () => ed.shift(-1)), iconButton('copy', 'Duplicate (Ctrl+J)', () => ed.duplicate()), iconButton('trash', 'Delete', () => ed.remove())), layerList)),
    h('footer', kind === 'emote' && strip, h('div.bar', viewSwitch, tintButton, diceButton, patternButton, K.tiles && toggle('Show repeating', true, (on) => { ed.repeat = on; ed.paint(); }), h('span.grow'), h('span.note', `${K.w} × ${K.h}`), iconButton('minus', 'Zoom out', () => ed.zoomTo(ed.zoom / 1.3)), zoomNote, iconButton('plus', 'Zoom in', () => ed.zoomTo(ed.zoom * 1.3))))));

  const ed = window.editor = new Editor(doc, stage);
  ed.message = (t) => toast(t);
  const T = { kind, tint: ed.tint, get clean() { return doc.clean; } };
  const near = () => ed.colours().map((c) => c.hex);

  // Tools.

  const add = [
    ['shape', 'Add shape', (b) => popover(b, shapeGrid((id) => { closePopover(); ed.addShape(id); }), { side: 'right' })],
    ['text', 'Add text', () => { ed.addText(kind === 'emote' ? 'GG' : 'TEXT'); focusText(); }],
    ['picture', 'Add picture', () => pickPicture()],
  ];
  function drawTools() {
    fill(left, h('div.adds', add.map(([ico, label, go]) => h('button.add', { type: 'button', onclick: (e) => go(e.currentTarget) }, icon(ico, 22), h('span', label.replace(/^Add (some |a )?\w/, (m) => m.at(-1).toUpperCase()))))), h('hr'),
      Object.entries(TOOLS).filter(([id, t]) => settings.pro || (!t[3] && !['shape', 'text', 'hand', 'zoom'].includes(id))).map(([id, [name, key, ico]]) => h('button.tool' + (ed.tool === id ? '.on' : ''), { type: 'button', title: `${name} (${key})`, 'aria-pressed': String(ed.tool === id), onclick: () => ed.setTool(id) }, icon(ico), h('span', name))),
      h('hr'), h('button.tool.more', { type: 'button', title: settings.pro ? 'Show only the basics' : 'Show every tool', onclick: () => { settings.pro = !settings.pro; keepSettings(); root.firstChild.classList.toggle('pro', settings.pro); drawTools(); } }, icon(settings.pro ? 'close' : 'more'), h('span', settings.pro ? 'Less' : 'More')));
  }
  function shapeGrid(onpick) {
    const groups = {};
    for (const [id, [name, group]] of Object.entries(SHAPES)) (groups[group] ??= []).push([id, name]);
    return h('div.shapegrid', Object.entries(groups).map(([g, list]) => [h('h4', g), h('div', list.map(([id, name]) => h('button', { type: 'button', title: name, 'aria-label': name, onclick: () => onpick(id) }, shapeIcon(id))))]));
  }
  function shapeIcon(id) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path');
    s.setAttribute('viewBox', '-6 -6 112 112'); p.setAttribute('d', SHAPES[id][2] ?? 'M25 0H75A25 25 0 0 1 100 25V75A25 25 0 0 1 75 100H25A25 25 0 0 1 0 75V25A25 25 0 0 1 25 0Z'); p.setAttribute('fill-rule', 'evenodd'); s.append(p);
    return s;
  }
  function drawOptions() {
    const t = ed.tool, o = ed.o, colour = (label = 'Colour') => h('label.inline', label, colourButton(o.colour, (c) => { o.colour = c; }, { ...T, label, near }));
    const size = () => slider('Size', o.size, 1, Math.round(K.w / 3), 1, (v) => { o.size = v; ed.paint(); }, { unit: 'px' });
    const list = {
      move: () => ed.picked.size ? [h('span.hint', 'Drag to move, corners to resize, the round handle to turn.'), iconButton('flipx', 'Flip left to right', () => ed.set({ flipX: !ed.layer?.flipX })), iconButton('flipy', 'Flip upside down', () => ed.set({ flipY: !ed.layer?.flipY })), button('Centre', () => ed.align(1, 1)), button('Fit', () => ed.fitLayer(false)), button('Cover', () => ed.fitLayer(true))] : [h('span.hint', ed.layers.length ? 'Click anything in the picture to change it.' : 'Add a shape, some text or a picture to begin.')],
      brush: () => [colour(), size(), slider('Hardness', o.hard, 0, 100, 1, (v) => { o.hard = v; }, { unit: '%' }), settings.pro && slider('Opacity', o.opacity, 1, 100, 1, (v) => { o.opacity = v; }, { unit: '%' }), slider('Smoothing', o.smooth, 0, 95, 1, (v) => { o.smooth = v; }, { unit: '%' })],
      eraser: () => [size(), slider('Hardness', o.hard, 0, 100, 1, (v) => { o.hard = v; }, { unit: '%' })],
      bucket: () => [colour(), slider('Tolerance', o.tolerance, 0, 100, 1, (v) => { o.tolerance = v; }), toggle('Touching only', o.contiguous, (v) => { o.contiguous = v; })],
      wand: () => [slider('Tolerance', o.tolerance, 0, 100, 1, (v) => { o.tolerance = v; }), toggle('Touching only', o.contiguous, (v) => { o.contiguous = v; }), toggle('All layers', o.all, (v) => { o.all = v; }), h('span.hint', 'Shift adds, Alt takes away.')],
      swap: () => [colour('Paint in'), size(), h('span.hint', 'Start on the colour you want gone. Only that colour changes.')],
      shape: () => [h('button.btn', { type: 'button', onclick: (e) => popover(e.currentTarget, shapeGrid((id) => { closePopover(); o.shape = id; drawOptions(); })) }, h('span.shapeicon', shapeIcon(o.shape)), SHAPES[o.shape][0]), colour(), h('span.hint', 'Drag to draw it. Shift keeps it square.')],
      text: () => [colour(), h('span.hint', 'Click where the text should go.')],
      gradient: () => [colour('From'), h('label.inline', 'To', colourButton(o.second, (c) => { o.second = c; }, { ...T, label: 'To', near })), choice([['linear', 'Straight'], ['radial', 'Round']], o.gradient, (v) => { o.gradient = v; }), toggle('Fade out', !!o.fade, (v) => { o.fade = v; }), h('span.hint', 'Drag across the picture.')],
      pick: () => [colour(), h('span.hint', 'Click a colour in the picture.')],
    };
    const sel = () => [slider('Feather', o.feather, 0, 60, 1, (v) => { o.feather = v; }, { unit: 'px' }), h('span.hint', 'Shift adds, Alt takes away.')];
    fill(options, h('strong', TOOLS[t][0]), (list[t] ?? (t === 'hand' || t === 'zoom' ? () => [h('span.hint', t === 'zoom' ? 'Click to zoom in, Alt-click to zoom out.' : 'Drag to move around. Holding Space does this in any tool.')] : sel))(),
      ed.mask && h('span.selected', 'Selection', button('Fill', () => ed.fillWith(o.colour)), button('To new layer', () => ed.lift(false)), button('Cut out', () => ed.lift(true)), button('Clear', () => ed.setMask(null))));
  }

  // Panels.

  function drawTabs() {
    fill(tabs, [['edit', 'Edit'], ['colours', 'Colours']].map(([id, label]) => h('button' + (tab === id ? '.on' : ''), { type: 'button', role: 'tab', 'aria-selected': String(tab === id), onclick: () => { tab = id; drawTabs(); } }, label)));
    edit.hidden = tab !== 'edit'; colours.hidden = tab !== 'colours';
    tab === 'edit' ? drawEdit() : drawColours();
  }
  let textBox = null;
  const focusText = () => { tab = 'edit'; drawTabs(); textBox?.focus(); textBox?.select(); };
  function fillFields(l) {
    const f = l.fill, put = (p, tag) => ed.set({ fill: p }, tag), done = () => ed.settle();
    const two = f.type !== 'solid';
    return h('section', h('div.head', h('h3', 'Fill'), select(Object.entries(FILLS), f.type, (type) => { put({ type }); drawEdit(); }, 'Fill')),
      h('div.pair', h('label', two ? 'First' : 'Colour', colourButton(f.a, (a) => put({ a }, 'fa'), { ...T, ondone: done, near })), two && h('label', 'Second', colourButton(f.b, (b) => put({ b }, 'fb'), { ...T, ondone: done, near }))),
      two && f.type !== 'radial' && slider('Angle', f.angle, 0, 360, 1, (angle) => put({ angle }, 'fan'), { unit: '°', ondone: done }),
      two && !['linear', 'radial'].includes(f.type) && slider('Scale', f.size, 4, Math.round(K.w / 2), 1, (size) => put({ size }, 'fs'), { unit: 'px', ondone: done }),
      two && f.type !== 'checks' && slider(f.type === 'linear' || f.type === 'radial' ? 'Balance' : 'Amount', f.amount, 0, 100, 1, (amount) => put({ amount }, 'fam'), { unit: '%', ondone: done }));
  }
  function drawEdit() {
    const l = ed.layer, done = () => ed.settle();
    textBox = null;
    if (!l) {
      fill(edit, ed.layers.length ? null : h('section.start', h('h3', 'Start with'), h('div.row.wrap', add.map(([ico, label, go]) => button(label, (e) => go(e.currentTarget), { ico }))), kind !== 'pattern' && h('p.quiet', 'Or drop a picture anywhere.')),
        h('section', h('h3', 'Background'), h('div.pair', h('label', K.tiles ? 'Base colour' : 'Colour', colourButton(doc.bg ?? '#000000', (c) => { ed.keep('bg'); doc.bg = c === '#000000' && !K.cloth && !K.glow && K.slots ? null : c; ed.changed(); }, { ...T, ondone: done, near })), doc.bg && !K.cloth && !K.glow && button('None', () => { ed.keep(); doc.bg = null; ed.changed(); drawEdit(); }))),
        isSlotted(kind) && h('section', h('h3', 'How colours work here'), h('p.quiet', K.slots.g ? 'Banners have three tinted parts. The pattern a player wears shows on Accent, and not on Plain accent.' : K.under ? 'The game paints this with your tint. The pattern a player wears shows on Accent.' : 'The game paints this with your tint.', ' Use these and it will look right with every tint:'), h('div.legend', slots(kind).map(([c, name, what]) => h('div', slotChip(c, kind, settings.tint), h('b', name), h('span', what)))), h('p.quiet', 'More tints: these fill both parts at once or one of them partly, and the game mixes another colour from the player\'s two.'), h('div.legend', mixes(kind).map(([c, name, what]) => h('div', slotChip(c, kind, settings.tint), h('b', name), h('span', what)))), h('p.quiet', 'Any other colour does not show as itself. The game only reads how much red, green and blue is in it, and fills that much of the parts above' + (K.slots.g ? '.' : K.cloth ? '; green counts as black.' : '; green is not drawn at all.') + ' So it can come out as a different colour entirely. "In game" below the picture shows which.'), toggle('Clean edges where two colours meet', doc.clean, (on) => { ed.keep(); doc.clean = on; ed.changed(); drawTabs(); })),
        kind === 'emote' && motion());
      return;
    }
    const many = ed.picked.size > 1;
    fill(edit,
      many && h('p.quiet', `${ed.picked.size} layers chosen. Changes apply to all of them.`),
      l.type === 'text' && h('section', h('h3', 'Text'), textBox = h('textarea', { rows: 2, value: l.text, 'aria-label': 'Text', oninput: (e) => ed.set({ text: e.target.value }, 'text', [ed.layer]), onchange: done }),
        select([...FONTS, ...(FONTS.some((f) => f[0] === l.font) ? [] : [[l.font, l.font]])], l.font, (font) => ed.set({ font }), 'Font'),
        h('div.row', choice([['b', 'Bold']], l.bold ? 'b' : '', () => { ed.set({ bold: !ed.layer.bold }); drawEdit(); }), choice([['i', 'Italic']], l.italic ? 'i' : '', () => { ed.set({ italic: !ed.layer.italic }); drawEdit(); }), choice([['left', 'Left'], ['center', 'Mid'], ['right', 'Right']], l.align, (align) => ed.set({ align }))),
        button('Use a font of mine', pickFont, { ico: 'file' }),
        slider('Size', l.size, 4, K.h, 1, (size) => ed.set({ size }, 'size'), { unit: 'px', ondone: done }), slider('Spacing', l.spacing, -20, 100, 1, (spacing) => ed.set({ spacing }, 'sp'), { ondone: done }), slider('Line gap', l.lineHeight, 0.5, 2.5, 0.05, (lineHeight) => ed.set({ lineHeight }, 'lh'), { ondone: done }), slider('Curve', l.arc, -360, 360, 1, (arc) => ed.set({ arc }, 'arc'), { unit: '°', ondone: done }), slider('Width', l.stretch * 100, 20, 300, 1, (v) => ed.set({ stretch: v / 100 }, 'st'), { unit: '%', ondone: done })),
      l.type === 'shape' && h('section', h('div.head', h('h3', 'Shape'), h('button.btn', { type: 'button', onclick: (e) => popover(e.currentTarget, shapeGrid((shape) => { closePopover(); ed.set({ shape, name: SHAPES[shape][0] }); drawEdit(); }), { side: 'left' }) }, h('span.shapeicon', shapeIcon(l.shape)), 'Change')), l.shape === 'round' && slider('Roundness', l.corner, 0, 100, 1, (corner) => ed.set({ corner }, 'corner'), { unit: '%', ondone: done })),
      l.type !== 'pixels' && fillFields(l),
      l.type === 'pixels' && h('section', h('h3', 'Picture'), h('div.row.wrap', isSlotted(kind) && button('Make game-ready', () => gameReady(), { kind: 'main', ico: 'magic' }), button('Remove background', () => cutBackground(), { ico: 'wand' }), button('Adjust', (e) => menu(e.currentTarget, adjustItems(), { side: 'left' }), { ico: 'sliders' })), K.glow && h('p.quiet', 'Only brightness counts on the visor: the game lights it in its own blue.')),
      h('section', h('div.head', h('h3', 'Outline'), toggle('', l.outline.on, (on) => { ed.set({ outline: { on } }); drawEdit(); })), l.outline.on && h('div.pair', h('label', 'Colour', colourButton(l.outline.color, (color) => ed.set({ outline: { color } }, 'oc'), { ...T, ondone: done, near }))), l.outline.on && slider('Width', l.outline.size, 1, Math.round(K.w / 10), 1, (size) => ed.set({ outline: { size } }, 'os'), { unit: 'px', ondone: done })),
      h('section', h('div.head', h('h3', 'Shadow'), toggle('', l.shadow.on, (on) => { ed.set({ shadow: { on, ...(on && isSlotted(kind) && l.shadow.color === '#000000' ? { color: '#0000ff' } : {}) } }); drawEdit(); })), l.shadow.on && [h('div.pair', h('label', 'Colour', colourButton(l.shadow.color, (color) => ed.set({ shadow: { color } }, 'sc'), { ...T, ondone: done, near }))), slider('Across', l.shadow.x, -200, 200, 1, (x) => ed.set({ shadow: { x } }, 'sx'), { unit: 'px', ondone: done }), slider('Down', l.shadow.y, -200, 200, 1, (y) => ed.set({ shadow: { y } }, 'sy'), { unit: 'px', ondone: done }), slider('Blur', l.shadow.blur, 0, 200, 1, (blur) => ed.set({ shadow: { blur } }, 'sb'), { unit: 'px', ondone: done })]),
      h('section', h('h3', 'Layer'), slider('Opacity', l.opacity * 100, 0, 100, 1, (v) => ed.set({ opacity: v / 100 }, 'op'), { unit: '%', ondone: done }), slider('Turn', l.rot, -180, 180, 1, (rot) => ed.set({ rot }, 'rot'), { unit: '°', ondone: done }),
        h('label.field', h('span', 'Blend'), select(BLENDS, l.blend, (blend) => ed.set({ blend }), 'Blend')), toggle('Only show inside the layer below', l.clip, (clip) => ed.set({ clip })),
        h('div.row.align', [['Left', 0, null], ['Centre', 1, null], ['Right', 2, null], ['Top', null, 0], ['Middle', null, 1], ['Bottom', null, 2]].map(([n, a, b]) => h('button', { type: 'button', onclick: () => ed.align(a, b) }, n)))),
      kind === 'emote' && motion());
  }
  const motion = () => {
    const o = ed.motion ??= { n: 14 };
    return h('section', h('h3', 'Animate'), h('p.quiet', ed.picked.size ? 'Makes frames that move what you chose.' : 'Makes frames that move everything. Choose a layer to move only that.'), slider('Frames', o.n, 4, 48, 1, (v) => { o.n = v; }), h('div.chips', [['bounce', 'Bounce'], ['float', 'Float'], ['pulse', 'Pulse'], ['spin', 'Spin'], ['wobble', 'Wobble'], ['shake', 'Shake'], ['blink', 'Blink'], ['slide', 'Slide past'], ['fade', 'Fade'], ['glitch', 'Glitch'], ['type', 'Type out']].map(([id, name]) => h('button', { type: 'button', onclick: async () => { if (doc.frames.length > 1 && !await confirmBox('Replace the frames?', 'This makes new frames from the one you are looking at and drops the others. You can undo it.', 'Replace', 'main')) return; ed.animate(id, o.n); } }, name))));
  };

  // The colour tab: every colour in the picture, to replace or swap.

  let swapPick = [];
  const reach = { scope: 'all', shading: false, hard: false };
  const scoped = () => (reach.scope === 'layer' && ed.picked.size ? ed.chosen : ed.layers);
  const options2 = () => ({ shading: reach.shading, hard: reach.hard, ...(reach.scope === 'layer' && ed.picked.size ? { layers: [...ed.picked] } : {}) });
  function drawColours() {
    const all = ed.colours(scoped()), list = all.slice(0, 10);
    if (doc.bg && reach.scope === 'all' && !list.some((c) => c.hex === doc.bg)) list.push({ hex: doc.bg, share: 0 });
    swapPick = swapPick.filter((c) => list.some((x) => x.hex === c));
    const stay = () => list.map((c) => ({ from: c.hex, to: c.hex }));
    const replace = (c) => (e) => {
      const base = ed.state(), pairs = stay(); let first = true, timer;
      const go = (to) => { clearTimeout(timer); timer = setTimeout(() => { if (first) { ed.keep(); first = false; } ed.recolour(pairs.map((p) => (p.from === c.hex ? { ...p, to } : p)), options2(), base); }, 40); };
      const p = colourEditor(c.hex, (to) => go(to === '#000000' && isSlotted(kind) && !K.cloth ? null : to), { ...T, near: list.map((x) => x.hex) });
      popover(e.currentTarget, h('div', h('p.quiet', 'Replace with'), p.element, h('div.row', button('Make see-through', () => { go(null); closePopover(); }))), { side: 'left', onclose: () => { ed.settle(); setTimeout(drawColours, 80); } });
    };
    fill(colours,
      h('section', h('div.head', h('h3', 'Colours in the picture'), choice([['all', 'Everything'], ['layer', 'This layer']], reach.scope, (v) => { reach.scope = v; drawColours(); })),
        list.length ? h('div.palette', list.map((c) => h('div.colour' + (swapPick.includes(c.hex) ? '.on' : ''),
          h('button.use', { type: 'button', title: 'Pick two of these to swap them', 'aria-pressed': String(swapPick.includes(c.hex)), onclick: () => { swapPick = swapPick.includes(c.hex) ? swapPick.filter((x) => x !== c.hex) : [...swapPick, c.hex].slice(-2); drawColours(); } }, ed.view === 'game' && K.slots ? slotChip(c.hex, kind, settings.tint, doc.clean) : chip(c.hex), h('span', h('b', slotName(kind, c.hex) ?? c.hex), h('small', c.share < 0.005 ? 'a little' : Math.round(c.share * 100) + '%'))),
          h('button.btn', { type: 'button', onclick: replace(c) }, 'Replace')))) : h('p.quiet', 'Nothing drawn yet.'),
        h('div.row.wrap', button(swapPick.length === 2 ? 'Swap these two' : 'Swap two colours', () => {
          const [a, b] = swapPick.length === 2 ? swapPick : list.slice(0, 2).map((c) => c.hex);
          if (!b) return toast('There is only one colour to swap.');
          ed.keep(); ed.recolour(stay().map((p) => (p.from === a ? { ...p, to: b } : p.from === b ? { ...p, to: a } : p)), options2());
          swapPick = []; drawColours();
        }, { ico: 'swap', kind: swapPick.length === 2 ? 'main' : '' }), isSlotted(kind) && button('Make game-ready', () => gameReady(), { ico: 'magic' }))),
      h('section', toggle('Keep light and dark', reach.shading, (v) => { reach.shading = v; }), h('p.quiet', 'Holds on to shading inside the replaced area.'), toggle('Hard edges', reach.hard, (v) => { reach.hard = v; }), h('p.quiet', 'Every pixel becomes one of the colours, with no blending between.')),
      h('section', h('h3', 'Change everything'), h('div.chips', Object.entries(ADJUST).map(([id, a]) => h('button', { type: 'button', onclick: () => adjust(id) }, a.name)))));
  }

  /** Turns any picture into the game's own colours, with a live preview. */
  function gameReady() {
    const scope = ed.picked.size && ed.layer?.type === 'pixels' ? ed.chosen : ed.layers, ids = scope.map((l) => l.id), base = ed.state();
    const found = ed.colours(scope).slice(0, 8);
    if (!found.length) return toast('There is nothing to convert yet.');
    const S = slots(kind), [main, accent] = [S.find((s) => s[1] === 'Main')[0], S.find((s) => s[1] === 'Accent' || s[1] === 'White')[0]], light = (c) => { const [, s, l] = toHsl(...c.rgb); return l + s * 0.1; };
    const M = mixes(kind), isPure = (hex) => [...S, ...M].some((s) => s[0] === hex), mid = (Math.max(...found.map(light)) + Math.min(...found.map(light))) / 2;
    const map = found.map((c) => ({ from: c.hex, share: c.share, to: isPure(c.hex) ? c.hex : light(c) >= mid ? accent : main }));
    ed.keep();
    let hard = false, applied = false;
    const run = () => ed.recolour(map.map(({ from, to }) => ({ from, to: to === '#000000' && !K.cloth ? null : to })), { hard, layers: ids }, base);
    const rows = h('div.mapping');
    const draw = () => fill(rows, map.map((m) => h('div', chip(m.from), h('small', Math.max(1, Math.round(m.share * 100)) + '%'), icon('right', 16), h('div.slots', S.map(([c, name, what]) => h('button' + (m.to === c ? '.on' : ''), { type: 'button', title: `${name}: ${what}`, onclick: () => { m.to = c; draw(); run(); } }, slotChip(c, kind, settings.tint), name)), M.map(([c, name, what]) => h('button.bare' + (m.to === c ? '.on' : ''), { type: 'button', title: `${name}: ${what}`, 'aria-label': name, onclick: () => { m.to = c; draw(); run(); } }, slotChip(c, kind, settings.tint))), !isPure(m.from) && h('button' + (m.to === m.from ? '.on' : ''), { type: 'button', title: 'Leave this colour alone: the game mixes its own shade from it', onclick: () => { m.to = m.from; draw(); run(); } }, chip(seenCss(m.from, kind, settings.tint)), 'As it is')))));
    draw(); run();
    dialog('Make game-ready', (close) => [h('p', 'Echo paints this with your tint, so each colour in your picture becomes a part the tint fills in. Pick what each one should be.'), rows, toggle('Hard edges', false, (v) => { hard = v; run(); }), h('div.row', button('Flip main and accent', () => { for (const m of map) m.to = m.to === main ? accent : m.to === accent ? main : m.to; draw(); run(); }, { ico: 'swap' })), h('div.row.end', button('Cancel', () => close()), button('Use this', () => { applied = true; close(); }, { kind: 'main' }))], { live: true }).then(() => { if (!applied) { ed.restore(ed.past.pop()); ed.changed(); ed.emit('select'); } ed.settle(); drawTabs(); });
  }
  function cutBackground() {
    const l = ed.rasterize();
    if (!l) return;
    // From every corner of the picture inwards, whatever looks like it.
    const base = ed.state(), start = l.canvas, img = pixelsOf(start), { width: w, height: hh } = img;
    let applied = false, tol = 14;
    ed.keep();
    const run = () => {
      const out = new ImageData(new Uint8ClampedArray(img.data), w, hh), d = img.data, o = out.data, seen = new Uint8Array(w * hh), todo = [];
      let b = null;
      const edge = []; for (let x = 0; x < w; x += 2) edge.push(x, (hh - 1) * w + x); for (let y = 0; y < hh; y += 2) edge.push(y * w, y * w + w - 1);
      const count = new Map(); for (const p of edge) if (d[4 * p + 3] > 200) { const k = d[4 * p] >> 4 << 8 | d[4 * p + 1] >> 4 << 4 | d[4 * p + 2] >> 4; count.set(k, [(count.get(k)?.[0] ?? 0) + 1, p]); }
      const top = [...count.values()].sort((x, y) => y[0] - x[0])[0];
      if (top) { const p = 4 * top[1]; b = [d[p], d[p + 1], d[p + 2]]; }
      const inner = !b && (() => { for (let p = 0; p < w * hh; p++) if (d[4 * p + 3] > 200) { b = [d[4 * p], d[4 * p + 1], d[4 * p + 2]]; return true; } })();
      if (!b) return;
      const far = (p) => (d[4 * p + 3] < 20 ? 0 : Math.max(Math.abs(d[4 * p] - b[0]), Math.abs(d[4 * p + 1] - b[1]), Math.abs(d[4 * p + 2] - b[2]))), lim = tol * 2.55, soft = lim + 40;
      for (const p of edge) if (!seen[p] && far(p) <= lim) { seen[p] = 1; todo.push(p); }
      if (inner && !todo.length) return;
      while (todo.length) {
        const p = todo.pop(), x = p % w, f = far(p);
        if (f > lim) { o[4 * p + 3] = Math.min(o[4 * p + 3], (f - lim) / (soft - lim) * 255); continue; }
        o[4 * p + 3] = 0;
        for (const n of [x ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (n >= 0 && n < w * hh && !seen[n] && far(n) < soft) { seen[n] = 1; todo.push(n); }
      }
      const c = canvasOf(w, hh); c.getContext('2d').putImageData(out, 0, 0);
      ed.restore(base); ed.layers.find((q) => q.id === l.id).canvas = c; ed.changed();
    };
    run();
    dialog('Remove background', (close) => [h('p', 'Takes away what matches the edges of the picture.'), slider('Amount', tol, 0, 60, 1, (v) => { tol = v; run(); }), h('div.row.end', button('Cancel', () => close()), button('Use this', () => { applied = true; close(); }, { kind: 'main' }))], { live: true }).then(() => { if (!applied) { ed.restore(ed.past.pop()); ed.changed(); } });
  }
  const adjustItems = () => Object.entries(ADJUST).map(([id, a]) => [a.name + (a.fields.length ? '…' : ''), () => adjust(id)]);
  function adjust(id) {
    if (!ed.picked.size) ed.select(ed.layers.map((l) => l.id));
    if (!ed.picked.size) return toast('There is nothing to change yet.');
    const a = ADJUST[id], amounts = a.fields.map((f) => f[3]), base = ed.state(), extra = isSlotted(kind) ? {} : { a: '#ffffff', b: '#000000' };
    ed.keep();
    ed.adjust(id, amounts, base, extra);
    if (!a.fields.length) { ed.settle(); return; }
    let applied = false, timer;
    const run = () => { clearTimeout(timer); timer = setTimeout(() => ed.adjust(id, amounts, base, extra), 30); };
    dialog(a.name, (close) => [a.fields.map(([n, lo, hi], i) => slider(n, amounts[i], lo, hi, 1, (v) => { amounts[i] = v; run(); })), h('div.row.end', button('Cancel', () => close()), button('Use this', () => { applied = true; close(); }, { kind: 'main' }))], { live: true }).then(() => { clearTimeout(timer); if (!applied) ed.restore(ed.past.pop()); else ed.adjust(id, amounts, base, extra); ed.settle(); ed.changed(); drawTabs(); });
  }

  // Layers.

  let dragged = null;
  function drawLayerList() {
    const all = [...ed.layers].reverse();
    fill(layerList, all.length ? all.map((l) => {
      const pic = canvasOf(44, 34), g = pic.getContext('2d'), k = Math.min(44 / K.w, 34 / K.h);
      g.setTransform(k, 0, 0, k, (44 - K.w * k) / 2, (34 - K.h * k) / 2);
      drawLayers(g, [{ ...l, visible: true, clip: false, blend: 'source-over', opacity: 1 }]);
      if (ed.view === 'game' && (K.slots || K.glow)) { const t = tinted(pic, kind, settings.tint, { clean: doc.clean }), c = canvasOf(44, 34); c.getContext('2d').drawImage(t, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 44, 34); g.drawImage(c, 0, 0); }
      const label = h('span.label', l.type === 'text' ? l.text.split('\n')[0] || 'Text' : l.name);
      const row = h('div.layer' + (ed.picked.has(l.id) ? '.on' : '') + (l.clip ? '.clipped' : '') + (l.visible ? '' : '.off'), { draggable: true, tabIndex: 0, role: 'button', 'aria-pressed': String(ed.picked.has(l.id)),
        onclick: (e) => { if (e.target.closest('button,input')) return; const ids = new Set(ed.picked); if (e.ctrlKey || e.metaKey || e.shiftKey) { ids.has(l.id) ? ids.delete(l.id) : ids.add(l.id); ed.select([...ids]); } else ed.select([l.id]); if (ed.tool !== 'move' && l.type !== 'pixels') ed.setTool('move'); },
        onkeydown: (e) => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); ed.select([l.id]); } },
        ondblclick: () => { const i = h('input', { value: l.name, onblur: () => { ed.set({ name: i.value || l.name }, null, [l]); }, onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') i.blur(); } }); label.replaceWith(i); i.select(); },
        oncontextmenu: (e) => { e.preventDefault(); if (!ed.picked.has(l.id)) ed.select([l.id]); menu({ x: e.clientX, y: e.clientY }, MENUS.Layer(), { focus: false }); },
        ondragstart: (e) => { dragged = l.id; e.dataTransfer.effectAllowed = 'move'; }, ondragover: (e) => { if (dragged) { e.preventDefault(); row.classList.add('drop'); } }, ondragleave: () => row.classList.remove('drop'),
        ondrop: (e) => { e.preventDefault(); e.stopPropagation(); if (dragged && dragged !== l.id) ed.reorder(dragged, ed.layers.findIndex((x) => x.id === l.id)); dragged = null; }, ondragend: () => { dragged = null; } },
        iconButton(l.visible ? 'eye' : 'eyeoff', l.visible ? 'Hide' : 'Show', () => ed.set({ visible: !l.visible }, null, [l])), l.clip && icon('clip', 14), pic, label, iconButton(l.locked ? 'lock' : 'unlock', l.locked ? 'Unlock' : 'Lock', () => ed.set({ locked: !l.locked }, null, [l]), l.locked ? 'held' : 'faint'));
      return row;
    }) : h('p.quiet', 'Everything you add shows up here, one on top of the other.'));
  }
  function drawFrames() {
    if (kind !== 'emote') return;
    const active = ed.frame;
    if (ed.timer && strip.childElementCount) { strip.querySelectorAll('.frame').forEach((f, i) => f.classList.toggle('on', i === active)); return; }
    fill(strip, h('div.frametools', button(ed.timer ? 'Stop' : 'Play', () => ed.play(), { ico: ed.timer ? 'pause' : 'play', kind: 'main' }), slider('Speed', doc.fps, 1, 30, 1, (v) => { ed.keep('fps'); doc.fps = v; if (ed.timer) { ed.stopPlay(); ed.play(); } ed.changed(); }, { unit: 'fps' }), iconButton('left', 'Move frame earlier', () => ed.moveFrame(-1)), iconButton('right', 'Move frame later', () => ed.moveFrame(1)), iconButton('copy', 'Copy this frame', () => ed.addFrame(true)), iconButton('trash', 'Delete frame', () => ed.dropFrame()), toggle('See the last frame', !!ed.onion, (on) => { ed.onion = on; ed.paint(); })),
      h('div.framelist', doc.frames.map((f, i) => { const t = tinted(flatten(doc, { frame: i, scale: 0.25 }), 'emote', settings.tint), c = canvasOf(64, 64); c.getContext('2d').drawImage(t, 0, 0); return h('button.frame' + (i === active ? '.on' : ''), { type: 'button', 'aria-label': `Frame ${i + 1}`, onclick: () => { ed.stopPlay(); ed.goFrame(i); } }, c, h('span', String(i + 1))); }), h('button.frame.new', { type: 'button', title: 'Empty frame', onclick: () => ed.addFrame(false) }, icon('plus'))));
  }

  // Files.

  const pickFile = (accept, multiple) => new Promise((done) => { const i = h('input', { type: 'file', accept, multiple, onchange: () => done([...i.files]) }); i.click(); });
  async function takeFiles(files) {
    for (const f of files) {
      try {
        if (/\.(echostudio|json)$/i.test(f.name)) { const d = JSON.parse(await f.text()); await saveDesign(await unpack(d.design), null); toast('Design opened. It is in your designs.'); home(); return; }
        if (kind === 'emote' && /gif|webp|apng/i.test(f.type)) { const { frames, fps } = await readFrames(f); if (frames.length > 1) { ed.keep(); const made = []; for (const c of frames) { await ed.addPictureTo(made, c); } doc.frames = made; doc.frame = 0; doc.fps = fps; ed.picked.clear(); ed.changed(); ed.play(); continue; } }
        if (/font|\.(ttf|otf|woff2?)$/i.test(f.type + f.name)) { await useFont(f); continue; }
        if (!f.type.startsWith('image/')) { toast(`${f.name} is not a picture.`, { bad: true }); continue; }
        await ed.addPicture(f, f.name.replace(/\.\w+$/, ''));
        const c = isSlotted(kind) && ed.colours([ed.layer]);
        if (c && c.some((x) => !slotName(kind, x.hex))) gameReady();
      } catch (e) { toast(e.message || 'That file could not be opened.', { bad: true }); }
    }
  }
  const pickPicture = async () => takeFiles(await pickFile('image/*', true));
  async function useFont(f) { const name = f.name.replace(/\.\w+$/, '').replace(/[^\w -]/g, ''), face = new FontFace(name, await f.arrayBuffer()); await face.load(); document.fonts.add(face); FONTS.push([`"${name}", sans-serif`, name]); if (ed.layer?.type === 'text') ed.set({ font: `"${name}", sans-serif` }); drawEdit(); toast(`${name} is ready to use here until you close the page. Turn the text into pixels to keep its look.`); }
  const pickFont = async () => { for (const f of await pickFile('.ttf,.otf,.woff,.woff2')) await useFont(f).catch(() => toast('That font could not be read.', { bad: true })); };
  ed.take = takeFiles;
  ed.addPictureTo = async (list, c) => { const k = Math.min(K.w / c.width, K.h / c.height); list.push({ layers: [makePixels(c, { name: 'Picture', x: K.w / 2, y: K.h / 2, w: c.width * k, h: c.height * k })] }); };
  stage.addEventListener('dragover', (e) => e.preventDefault());
  stage.addEventListener('drop', (e) => { e.preventDefault(); takeFiles([...e.dataTransfer.files]); });

  // Menus.

  const has = () => ed.picked.size > 0;
  const MENUS = {
    File: () => [['Open picture…', pickPicture], ['Open design file…', async () => takeFiles(await pickFile('.echostudio,.json'))], null, ['Save design file', () => saveProject(doc)], [kind === 'emote' ? 'Save GIF for the game' : 'Save PNG for the game', () => savePicture(doc)], ['Save picture as seen', () => { const t = thumb(doc, Math.max(K.w, K.h), ed.pattern); t.toBlob((b) => { const a = h('a', { href: URL.createObjectURL(b), download: 'preview.png' }); a.click(); }); }], ['Export to the app…', () => sendToApp(doc)], null, ['All designs', leave]],
    Export: () => [['Export to the app…', () => sendToApp(doc)], [kind === 'emote' ? 'Save GIF' : `Save PNG, ${K.w} × ${K.h}`, () => savePicture(doc)], ['Save design file, to edit later', () => saveProject(doc)]],
    Edit: () => [['Undo', () => ed.undo(), { key: 'Ctrl+Z', off: !ed.past.length }], ['Redo', () => ed.redo(), { key: 'Ctrl+Y', off: !ed.future.length }], null, ['Cut', () => { if (ed.copy()) ed.remove(); }, { key: 'Ctrl+X', off: !has() }], ['Copy', () => ed.copy(), { key: 'Ctrl+C', off: !has() }], ['Paste', () => ed.paste(), { key: 'Ctrl+V', off: !ed.clip }], ['Duplicate', () => ed.duplicate(), { key: 'Ctrl+J', off: !has() }], ['Delete', () => ed.remove(), { key: 'Del', off: !has() }], null, ['Fill with colour', () => ed.fillWith(ed.o.colour), { key: 'Alt+Del' }]],
    Image: () => [['Replace colours…', () => { tab = 'colours'; drawTabs(); }], isSlotted(kind) && ['Make game-ready…', () => gameReady()], ['Remove background…', () => cutBackground(), { off: ed.layer?.type !== 'pixels' }], null, ...adjustItems(), null, ['Merge everything', () => ed.merge(true), { off: ed.layers.length < 2 }]],
    Layer: () => [['Bring to front', () => ed.shift(Infinity), { off: !has() }], ['Bring forward', () => ed.shift(1), { key: ']', off: !has() }], ['Send back', () => ed.shift(-1), { key: '[', off: !has() }], ['Send to back', () => ed.shift(-Infinity), { off: !has() }], null, ['Flip left to right', () => ed.set({ flipX: !ed.layer?.flipX }), { off: !has() }], ['Flip upside down', () => ed.set({ flipY: !ed.layer?.flipY }), { off: !has() }], ['Fit inside', () => ed.fitLayer(false), { off: !has() }], ['Cover everything', () => ed.fitLayer(true), { off: !has() }], null, ['Only show inside the layer below', () => ed.set({ clip: !ed.layer.clip }), { off: !has(), on: !!ed.layer?.clip }], ['Turn into pixels', () => ed.rasterize(), { off: !ed.layer || ed.layer.type === 'pixels' }], ['Merge down', () => ed.merge(false), { key: 'Ctrl+E', off: !has() }], ['Duplicate', () => ed.duplicate(), { off: !has() }], ['Delete', () => ed.remove(), { off: !has() }]],
    Select: () => [['Everything', () => ed.selectAll(), { key: 'Ctrl+A' }], ['Nothing', () => ed.setMask(null), { key: 'Ctrl+D', off: !ed.mask }], ['The opposite', () => ed.invertMask(), { key: 'Ctrl+Shift+I' }], ['What is on this layer', () => ed.maskFromLayer(), { off: !ed.layer }], null, ['Grow', () => ed.growMask(K.w / 128), { off: !ed.mask }], ['Shrink', () => ed.growMask(-K.w / 128), { off: !ed.mask }], ['Soften', () => ed.featherMask(K.w / 100), { off: !ed.mask }]],
    View: () => [['Fit to screen', () => ed.fit(), { key: 'Ctrl+0' }], ['Real size', () => ed.zoomTo(1), { key: 'Ctrl+1' }], ['Zoom in', () => ed.zoomTo(ed.zoom * 1.3), { key: '+' }], ['Zoom out', () => ed.zoomTo(ed.zoom / 1.3), { key: '−' }], null, ['Snap to edges and centres', () => { ed.snap = !ed.snap; }, { on: ed.snap }], null, ...[['Grey behind', '#3a3f47'], ['Dark behind', '#101113'], ['Light behind', '#c9ccd1'], ['Checkers behind', 'checker']].map(([n, c]) => [n, () => { ed.backdrop = c; ed.paint(); }, { on: ed.backdrop === c }]), null, ['Keyboard shortcuts', shortcuts]],
  };
  const shortcuts = () => dialog('Keyboard shortcuts', () => h('div.keys', [...Object.values(TOOLS).map((t) => [t[1], t[0]]), ['[ ]', 'Move layer back or forward'], ['− +', 'Zoom'], ['Space', 'Hold to pan'], ['Arrows', 'Nudge, with Shift ten times as far'], ['Ctrl+Z', 'Undo'], ['Ctrl+Y', 'Redo'], ['Ctrl+J', 'Duplicate, or lift the selection'], ['Ctrl+D', 'Drop the selection'], ['Ctrl+E', 'Merge down'], ['X', 'Swap main and accent as the drawing colour'], ['1–9', 'Brush opacity']].map(([k, what]) => h('div', h('kbd', k), what))));

  // Keys and saving.

  const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox';
  function onkey(e) {
    if (document.querySelector('dialog[open]')) return;
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (typing(e) && !(ctrl && k === 's')) { if (e.key === 'Escape') e.target.blur(); return; }
    const go = (f) => { e.preventDefault(); f(); };
    if (ctrl) {
      const act = { z: () => (e.shiftKey ? ed.redo() : ed.undo()), y: () => ed.redo(), j: () => (ed.mask ? ed.lift(e.shiftKey) : ed.duplicate()), c: () => ed.copy(), x: () => { if (ed.copy()) ed.remove(); }, d: () => ed.setMask(null), a: () => ed.selectAll(), e: () => ed.merge(false), s: () => saveNow().then(() => toast('Saved in this browser.')), 0: () => ed.fit(), 1: () => ed.zoomTo(1), i: e.shiftKey ? () => ed.invertMask() : null }[k];
      if (act) go(act);
      return;
    }
    if (e.code === 'Space' && !e.target.closest('button')) { e.preventDefault(); ed.space = true; ed.canvas.classList.add('grab'); return; }
    if (k === 'delete' || k === 'backspace') return go(() => (e.altKey ? ed.fillWith(ed.o.colour) : ed.remove()));
    if (k.startsWith('arrow') && !e.target.closest('[role=menu],input')) { const d = (e.shiftKey ? 10 : 1) * Math.max(1, K.w / 1024); if (ed.nudge(...{ arrowleft: [-d, 0], arrowright: [d, 0], arrowup: [0, -d], arrowdown: [0, d] }[k])) e.preventDefault(); return; }
    if (e.altKey) return;
    const tool = Object.entries(TOOLS).find(([, t]) => t[1].toLowerCase() === k);
    if (tool) return go(() => ed.setTool(tool[0]));
    if (k === ']') go(() => (['brush', 'eraser', 'swap'].includes(ed.tool) ? (ed.o.size = Math.round(ed.o.size * 1.2 + 1), ed.paint(), drawOptions()) : ed.shift(1)));
    if (k === '[') go(() => (['brush', 'eraser', 'swap'].includes(ed.tool) ? (ed.o.size = Math.max(1, Math.round(ed.o.size / 1.2)), ed.paint(), drawOptions()) : ed.shift(-1)));
    if (k === '+' || k === '=') go(() => ed.zoomTo(ed.zoom * 1.3));
    if (k === '-') go(() => ed.zoomTo(ed.zoom / 1.3));
    if (k === 'x') go(() => { [ed.o.colour, ed.o.second] = [ed.o.second, ed.o.colour]; drawOptions(); });
    if (k === 'escape') ed.mask ? ed.setMask(null) : ed.select([]);
    if (/^[1-9]$/.test(k) && ed.tool === 'brush') go(() => { ed.o.opacity = k * 10; drawOptions(); });
    if (k === 'enter' && ed.layer?.type === 'text') go(focusText);
  }
  const onpaste = (e) => { if (typing(e) || document.querySelector('dialog[open]')) return; const f = [...(e.clipboardData?.files ?? [])].filter((x) => x.type.startsWith('image/')); if (f.length) { e.preventDefault(); takeFiles(f); } else if (ed.clip?.length) { e.preventDefault(); ed.paste(); } else { const t = e.clipboardData?.getData('text/plain').trim(); if (t) { e.preventDefault(); ed.addText(t.slice(0, 120)); } } };
  let saving = Promise.resolve();
  const saveNow = () => { clearTimeout(saveTimer); saveTimer = null; return saving = saving.then(async () => { const t = thumb(doc); await saveDesign(doc, t.toDataURL('image/webp', 0.85)); saved = true; stateNote.textContent = 'Saved here'; }).catch(() => { stateNote.textContent = 'Not saved'; stateNote.title = 'This browser would not keep the design. Use File, Save design file.'; }); };
  const later = () => { saved = false; stateNote.textContent = 'Saving…'; clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 900); };
  function retint() { ed.dirty = true; ed.paint(); drawLayerList(); tintButton?.style.setProperty('--a', settings.tint.primary); tintButton?.style.setProperty('--b', settings.tint.secondary); drawFrames(); clearTimeout(retint.t); retint.t = setTimeout(() => { drawTabs(); }, 200); }
  async function leave() { if (!saved || !doc.frames.every((f) => !f.layers.length)) await saveNow(); home(); }

  let panelTimer;
  ed.addEventListener('change', () => { later(); undo.disabled = !ed.past.length; redo.disabled = !ed.future.length; clearTimeout(panelTimer); panelTimer = setTimeout(() => { drawLayerList(); drawFrames(); if (tab === 'colours' && !document.querySelector('.pop')) drawColours(); }, 120); });
  ed.addEventListener('select', () => { drawLayerList(); drawOptions(); if (tab === 'edit' && !edit.contains(document.activeElement)) drawEdit(); else if (tab === 'edit') { document.activeElement.blur(); drawEdit(); } else if (reach.scope === 'layer') drawColours(); });
  ed.addEventListener('tool', () => { drawTools(); drawOptions(); });
  ed.addEventListener('colour', drawOptions);
  ed.addEventListener('frame', () => { drawFrames(); drawLayerList(); });
  ed.addEventListener('view', () => { zoomNote.textContent = Math.round(ed.zoom * 100) + '%'; });
  ed.addEventListener('edittext', focusText);
  addEventListener('keydown', onkey);
  addEventListener('paste', onpaste);
  const hide = () => { if (document.visibilityState === 'hidden' && !saved) saveNow(); };
  document.addEventListener('visibilitychange', hide);
  addEventListener('tint', retint);
  const offEcho = K.under && onEcho(repattern);
  undo.disabled = redo.disabled = true;
  drawTools(); drawOptions(); drawTabs(); drawLayerList(); drawFrames(); retint();
  if (K.under) repattern();

  return () => { offEcho && offEcho(); clearTimeout(retint.t); clearTimeout(panelTimer); removeEventListener('keydown', onkey); removeEventListener('paste', onpaste); removeEventListener('tint', retint); document.removeEventListener('visibilitychange', hide); if (!saved) saveNow(); ed.destroy(); };
}
