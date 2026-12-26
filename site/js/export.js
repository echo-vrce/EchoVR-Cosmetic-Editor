// Taking a design out: as a picture, a GIF, a design file, or into the app.

import { KINDS, bake, isArt, hexToRgb } from './tint.js';
import { flatten, pack } from './doc.js';
import { pixelsOf } from './editor.js';
import { writeGif } from './gif.js';
import { h, button, dialog, toast, icon } from './ui.js';

export const APP = 'http://127.0.0.1:47615';
export const RELEASES = 'https://github.com/echo-vrce/EchoVR-Cosmetic-Editor/releases/latest';

const crcs = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = (u8) => { let c = ~0; for (const b of u8) c = crcs[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };
/** A PNG with exactly these pixels: a canvas would lose colour where alpha is low. */
export async function png(img) {
  const { width: w, height: hh, data } = img, raw = new Uint8Array((w * 4 + 1) * hh);
  for (let y = 0; y < hh; y++) {
    const o = y * (w * 4 + 1), row = data.subarray(y * w * 4, (y + 1) * w * 4);
    raw[o] = y ? 2 : 0; // each row less the one above: flat art packs far smaller
    if (!y) raw.set(row, o + 1);
    else { const over = data.subarray((y - 1) * w * 4, y * w * 4); for (let i = 0; i < row.length; i++) raw[o + 1 + i] = row[i] - over[i]; }
  }
  const zip = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const chunk = (type, body) => { const u = new Uint8Array(12 + body.length), v = new DataView(u.buffer); v.setUint32(0, body.length); for (let i = 0; i < 4; i++) u[4 + i] = type.charCodeAt(i); u.set(body, 8); v.setUint32(8 + body.length, crc(u.subarray(4, 8 + body.length))); return u; };
  const head = new Uint8Array(13), v = new DataView(head.buffer);
  v.setUint32(0, w); v.setUint32(4, hh); head[8] = 8; head[9] = 6;
  return new Blob([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10), chunk('IHDR', head), chunk('IDAT', zip), chunk('IEND', new Uint8Array(0))], { type: 'image/png' });
}

export const gamePixels = (doc, frame = doc.frame) => bake(pixelsOf(flatten(doc, { frame, bg: doc.bg ?? null })), doc.kind, doc.clean);
export const gamePng = (doc, frame) => png(gamePixels(doc, frame));
export const gameGif = (doc) => new Blob([writeGif(doc.frames.map((_, i) => gamePixels(doc, i)), doc.fps)], { type: 'image/gif' });

const base64 = (blob) => new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result.split(',')[1]); r.readAsDataURL(blob); });
const floats = (hex) => hexToRgb(hex).map((v) => +(v / 255).toFixed(4));

/** What the app is given: finished pictures and numbers, and nothing else. */
export async function forApp(doc) {
  const out = { format: 'echocosmetic', version: 1, category: KINDS[doc.kind].app, name: doc.name };
  if (doc.kind === 'emote') Object.assign(out, { gif: await base64(gameGif(doc)), fps: doc.fps });
  else if (isArt(doc.kind)) out.png = await base64(await gamePng(doc));
  if (doc.kind === 'tint') Object.assign(out, { primary: floats(doc.primary), secondary: floats(doc.secondary) });
  if (doc.kind === 'emissive') Object.assign(out, { colors: doc.colors.map(floats), rate: doc.rate });
  if (doc.kind === 'title') Object.assign(out, { text: doc.text, description: doc.description });
  return out;
}

export function download(blob, name) { const a = h('a', { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); }
export const fileName = (doc) => (doc.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-') || doc.kind).slice(0, 60);
export async function saveProject(doc) { download(new Blob([JSON.stringify({ format: 'echostudio', version: 1, design: await pack(doc) })], { type: 'application/json' }), fileName(doc) + '.echostudio'); }
export async function savePicture(doc) {
  if (doc.kind === 'emote') { download(gameGif(doc), fileName(doc) + '.gif'); return toast('GIF saved.'); }
  download(await gamePng(doc), fileName(doc) + '.png');
  toast(`PNG saved at the game's own size, ${KINDS[doc.kind].w} × ${KINDS[doc.kind].h}.`);
}

// Newer browsers ask before a page may talk to a program on the same computer: leave time to answer.
const asking = async () => { for (const name of ['loopback-network', 'local-network-access']) { try { if ((await navigator.permissions.query({ name })).state === 'prompt') return true; } catch { /* not known here */ } } return false; };
const hello = async (wait = 1500) => { try { const r = await fetch(APP + '/hello', { signal: AbortSignal.timeout(wait), cache: 'no-store' }); return r.ok ? await r.json() : null; } catch { return null; } };

/** Hands the design to the Cosmetics Editor app, starting it if need be. */
export function sendToApp(doc) {
  let gone = false;
  return dialog('Export to the app', (close, box) => {
    box.addEventListener('close', () => { gone = true; });
    const status = h('div.sending', h('i.spin'), h('p', 'Looking for the Cosmetics Editor on this computer…')), more = h('div');
    const say = (ico, text) => status.replaceChildren(ico ? icon(ico, 28) : h('i.spin'), h('p', text));
    const payload = forApp(doc);
    const save = async () => { download(new Blob([JSON.stringify(await payload)], { type: 'application/json' }), fileName(doc) + '.echocosmetic'); say('file', 'Design file saved. In the app choose Open web design and pick it, or drop it on the app\'s window.'); };
    const send = async () => {
      const r = await fetch(APP + '/design', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(await payload) });
      if (!r.ok) throw new Error((await r.text()) || 'The app did not take the design.');
      say('check', 'Sent. Look at the app: pick which cosmetic it should replace, then apply it.');
      more.replaceChildren(h('div.row.end', button('Done', () => close(), { kind: 'main' })));
    };
    const start = async () => {
      say(null, 'Starting the app. If the browser asks, allow it to open the Cosmetics Editor.');
      more.replaceChildren();
      const f = h('iframe', { hidden: true, src: 'echocosmetics://open' });
      box.append(f);
      for (let i = 0; i < 14 && !gone; i++) { await new Promise((r) => setTimeout(r, 1200)); if (await hello()) { f.remove(); return send().catch(fail); } }
      if (!gone) offer('The app did not answer.');
    };
    const fail = (e) => { say('close', e.message); offer(); };
    const offer = (text) => {
      if (text) say('help', text);
      more.replaceChildren(
        h('p.quiet', 'Have the app? Open it, or let the browser start it. New to it? Get it first, open it once, then come back here.'),
        h('div.row.wrap', button('Start the app', start, { kind: 'main', ico: 'send' }), h('a.btn', { href: RELEASES, target: '_blank', rel: 'noopener' }, icon('save', 18), 'Get the app'), button('Save a design file', save, { ico: 'file' })));
    };
    asking().then((q) => { if (q) say(null, 'Your browser may ask to let this page reach programs on this computer. Allow it, so it can find the app.'); return hello(q ? 60000 : 1500); }).then((a) => { if (gone) return; a ? send().catch(fail) : offer('The app is not open right now.'); });
    return [status, more];
  });
}
