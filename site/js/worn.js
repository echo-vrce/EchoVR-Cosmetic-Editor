// The pattern a player wears also shows on their tag and banner: the game lays
// a grey copy of it, times the accent colour, over the red parts. Here is that
// grey copy, for the game's patterns, for the player's own and for a sample.

import { bake } from './tint.js';
import { canvasOf, flatten } from './doc.js';
import { listDesigns, loadDesign, settings, keepSettings } from './store.js';
import { echo, items, stockFace, stockPicture, askEcho } from './game.js';
import { h, fill, icon, button } from './ui.js';

/** How dark the game's own grey copies are where the pattern is red. Its blue parts are white. */
const DARK = 178;

function painted(size, grey) {
  const c = canvasOf(size, size), g = c.getContext('2d'), img = g.createImageData(size, size), d = img.data;
  for (let i = 0; i < d.length; i += 4) { d[i] = d[i + 1] = d[i + 2] = grey(i, i / 4 % size, Math.floor(i / 4 / size)); d[i + 3] = 255; }
  g.putImageData(img, 0, 0);
  return c;
}
let stripes;
const sample = () => (stripes ??= painted(256, (_, x, y) => ((x + y) % 64 < 32 ? 255 : DARK)));

/** The grey copy of a design, made the way the game's own look. */
export function greyOf(doc) {
  const c = flatten(doc, { scale: 0.5 }), d = bake(c.getContext('2d').getImageData(0, 0, c.width, c.height), doc.kind, doc.clean).data;
  return painted(c.width, (i) => Math.min(255, d[i] / 255 * DARK + d[i + 2]));
}
/** The grey copy of one of the game's patterns, or null if it has none. */
export const greyOfStock = (item) => (item?.grey ? stockPicture(item, 512, item.grey) : Promise.resolve(null));

/** What tags and banners are previewed with: {name, pattern}. No pattern means a plain accent. */
export async function previewPattern() {
  const ref = settings.under ?? 'sample';
  if (ref.startsWith('g:')) { const item = echo() && (await items()).pattern?.find((x) => 'g:' + x.id === ref); if (item) return { name: item.name, pattern: await greyOfStock(item) }; }
  else if (ref === '') return { name: 'None', pattern: null };
  else if (ref !== 'sample') { const doc = await loadDesign(ref).catch(() => null); if (doc) return { name: doc.name, pattern: greyOf(doc) }; }
  return { name: 'Sample', pattern: sample() };
}

/** Choosing it: none, the sample, a design of the player's or one of the game's. */
export function patternPicker(onchange) {
  const grid = h('div.pickgrid.steady'), now = () => settings.under ?? 'sample';
  const seen = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { seen.unobserve(e.target); e.target.show(); } }, { rootMargin: '200px' });
  const cell = (ref, name, pic) => {
    const box = h('span.pic'), b = h('button' + (now() === ref ? '.on' : ''), { type: 'button', title: name, onclick: () => { settings.under = ref; keepSettings(); grid.querySelector('.on')?.classList.remove('on'); b.classList.add('on'); onchange(); } }, box, h('span', name));
    b.show = async () => fill(box, await pic());
    seen.observe(b);
    return b;
  };
  const draw = async () => {
    const mine = (await listDesigns()).filter((d) => d.kind === 'pattern'), stock = echo() ? (await items()).pattern ?? [] : [], copy = (c) => { const o = canvasOf(96, 96); o.getContext('2d').drawImage(c, 0, 0, 96, 96); return o; };
    fill(grid, h('div', cell('', 'None', () => icon('close', 18)), cell('sample', 'Sample', () => copy(sample()))),
      mine.length > 0 && [h('h4', 'Your designs'), h('p.quiet', 'As the game would show them. The app does not put your own patterns on tags and banners yet: there, the one you replaced stays.'), h('div', mine.map((d) => cell(d.id, d.name, () => (d.thumb ? h('img', { src: d.thumb, alt: '' }) : icon('file', 18)))))],
      stock.length ? [h('h4', 'In the game'), h('div', stock.map((x) => cell('g:' + x.id, x.name, () => stockFace(x, settings.tint, 128).catch(() => null))))]
        : h('div.row', button('Choose Echo folder for the game\'s patterns', async () => { if (await askEcho()) draw(); }, { ico: 'folder' })));
  };
  draw();
  return h('div.picker-pop', h('p.quiet', 'The game shows the pattern a player wears on the Accent parts of their tag and banner.'), grid);
}
