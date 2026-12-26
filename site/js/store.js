// Designs are kept in this browser, on this computer. There is no server.

import { pack, unpack } from './doc.js';

const db = new Promise((done, fail) => {
  const o = indexedDB.open('echo-studio', 1);
  o.onupgradeneeded = () => { o.result.createObjectStore('designs', { keyPath: 'id' }); };
  o.onsuccess = () => done(o.result); o.onerror = () => fail(o.error);
});
db.catch(() => {});
const run = async (mode, f) => { const s = (await db).transaction('designs', mode).objectStore('designs'), q = f(s); return new Promise((done, fail) => { q.onsuccess = () => done(q.result); q.onerror = () => fail(q.error); }); };

export async function saveDesign(doc, thumb) {
  doc.changed = Date.now();
  const { id, kind, name, changed } = doc, data = await pack(doc);
  await run('readwrite', (s) => s.put({ id, kind, name, changed, thumb, data }));
}
export const listDesigns = async () => { try { return (await run('readonly', (s) => s.getAll())).sort((a, b) => b.changed - a.changed); } catch { return []; } };
export const loadDesign = async (id) => { const d = await run('readonly', (s) => s.get(id)); return d?.data ? unpack(d.data) : null; };
export const deleteDesign = (id) => run('readwrite', (s) => s.delete(id));

const KEY = 'echo-studio';
const defaults = { tint: { primary: '#32769a', secondary: '#f0a35e' }, pro: false, name: 'Your name', team: null, emoteOnce: false, wear: {}, outfit: {} };
export const settings = { ...defaults, ...(() => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } })() };
export const keepSettings = () => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private window */ } };
