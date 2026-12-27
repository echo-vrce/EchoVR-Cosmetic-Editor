// The player's own copy of Echo VR, once they have chosen it, and its items.

import * as folder from './echo/folder.js';
import { readItems, picture } from './echo/items.js';
import { isSlotted, KINDS, tinted } from './tint.js';
import { makeDoc, makePixels, canvasOf } from './doc.js';
import { toast, confirmBox } from './ui.js';

let game = null, list = null;
const heard = new Set();
export const echo = () => game;
/** Calls back when a folder is chosen; returns a function that stops it. */
export const onEcho = (f) => { heard.add(f); return () => heard.delete(f); };
export function setEcho(pkg) { game = pkg; list = null; heard.forEach((f) => f(pkg)); return pkg; }
export const items = () => (list ??= readItems(game));
export const { canRemember, dropped, forget } = folder;

/** Asks for the Echo folder, from a click. */
export async function askEcho(old) {
  try {
    const pkg = (!game && !old && await folder.reopen(true).catch(() => null)) || await folder.choose(old);
    if (pkg) { setEcho(pkg); toast('Echo VR found. Everything stays on your computer.'); }
    return pkg;
  } catch (e) {
    if (e.name === 'AbortError') {
      const again = !old && await confirmBox('No folder opened', 'Did the browser say the folder "contains system files"? It says that about everything in Program Files, where Echo VR is often installed. Pick the same folder the other way instead. The browser may then ask to "upload" the files: that only lets this page read them, and they stay on your computer.', 'Pick it the other way', 'main');
      return again ? askEcho(true) : null;
    }
    toast(e.message, { bad: true, action: !old && folder.canRemember ? ['Try the other way', () => askEcho(true)] : null });
    return null;
  }
}
folder.reopen(false).then((p) => p && !game && setEcho(p)).catch(() => {});

const keeps = (kind) => isSlotted(kind) || !!KINDS[kind]?.glow;
/** The item's picture as the game stores it. */
export const stockPicture = (item, least = 4096, name = item.picture, read = null) => picture(game, name, least, keeps(item.kind), read);
/** The item's picture as the game shows it, small, on a canvas of its own. */
export async function stockFace(item, tint, least = 256, read = null) {
  const c = await stockPicture(item, least, item.picture, read);
  if (!KINDS[item.kind]) return c;
  const t = tinted(c, item.kind, tint, { clean: false, baked: true }), out = canvasOf(c.width, c.height);
  out.getContext('2d').drawImage(t, 0, 0);
  return out;
}

/** A design to edit that starts as one of the game's items. */
export async function stockDoc(item) {
  const { kind } = item, K = KINDS[kind], name = `${item.name} remix`;
  if (kind === 'tint') return makeDoc(kind, { name, primary: item.primary, secondary: item.secondary });
  if (kind === 'emissive') return makeDoc(kind, { name, colors: item.colors.slice(0, 3), rate: item.picture ? 100 : item.rate });
  if (kind === 'title') return makeDoc(kind, { name: item.text, text: item.text });
  const doc = makeDoc(kind, { name, clean: false }); // its in-between colours are its own: kept exactly
  doc.frames = await Promise.all((item.frames ?? [item.picture]).slice(0, 120).map(async (n) => {
    const c = await stockPicture(item, 4096, n);
    if (isSlotted(kind) && !K.cloth) unblack(c);
    return { layers: [makePixels(c, { name: item.name, x: K.w / 2, y: K.h / 2, w: K.w, h: K.h })] };
  }));
  return doc;
}
/** Black is see-through in the game: makes it so here, so the editor can treat it as a hole. */
function unblack(c) {
  const g = c.getContext('2d', { willReadFrequently: true }), img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) if (Math.max(d[i], d[i + 1], d[i + 2]) < 3) d[i + 3] = 0;
  g.putImageData(img, 0, 0);
}
