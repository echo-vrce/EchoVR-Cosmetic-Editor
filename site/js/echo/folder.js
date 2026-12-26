// Choosing the player's Echo VR folder. The site only ever reads from it, on
// this computer: nothing is uploaded and nothing is written.

import { GamePackage, PACKAGE, SECOND } from './package.js';

const WANTED = new RegExp(`^(${PACKAGE}|${SECOND})(_\\d+)?$`);
export const canRemember = 'showDirectoryPicker' in window;
const HELP = 'Pick the folder that holds Echo VR, usually called ready-at-dawn-echo-arena. Any folder above or inside it works too.';

async function build(files) {
  // files: [folder name ("manifests" or "packages"), file name, File]
  const of = (pack) => {
    const manifest = files.find(([d, n]) => d === 'manifests' && n === pack)?.[2];
    const chunks = new Map(files.filter(([d, n]) => d === 'packages' && n.startsWith(pack + '_')).map(([, n, f]) => [+n.slice(pack.length + 1), f]));
    return manifest && chunks.size ? { manifest, chunks } : null;
  };
  const main = of(PACKAGE);
  if (!main) throw new Error('Echo VR was not found in that folder. ' + HELP);
  return GamePackage.open({ ...main, more: of(SECOND) });
}

/** Looks for a folder with "manifests" and "packages" in it, likely places first. */
async function search(dir) {
  const skip = /^(\.|\$|node_modules$|Windows$|System Volume|sourcedb$)/i;
  const rank = (n) => (/^(_data|5932408047|rad15|win10|ready-at-dawn-echo-arena)$/i.test(n) ? 0 : /echo|oculus|meta|horizon|^games$|^software$/i.test(n) ? 1 : 2);
  const queue = [[dir, 0, 0]];
  for (let looked = 0; queue.length && looked < 4000; looked++) {
    let best = 0;
    queue.forEach((q, i) => { if (q[1] + q[2] < queue[best][1] + queue[best][2]) best = i; });
    const [d, , depth] = queue.splice(best, 1)[0], kids = [];
    try { for await (const e of d.values()) if (e.kind === 'directory' && !skip.test(e.name)) kids.push(e); } catch { continue; /* may not be read */ }
    const both = ['manifests', 'packages'].map((n) => kids.find((k) => k.name === n));
    if (both[0] && both[1]) {
      const files = [];
      for (const b of both) for await (const e of b.values()) if (e.kind === 'file' && WANTED.test(e.name)) files.push([b.name, e.name, await e.getFile()]);
      if (files.some(([f, n]) => f === 'manifests' && n === PACKAGE)) return files;
    }
    if (depth < 12) for (const k of kids) { const r = rank(k.name); queue.push([k, r ? r * 6 : -99, depth + 1]); }
  }
  if (dir.name === 'manifests' || dir.name === 'packages') throw new Error('That is one folder too deep: pick the one above it, called win10.');
  return [];
}

const fromList = (list) => [...list].map((f) => { const p = (f.webkitRelativePath || f.name).split('/'); return [p.at(-2), f.name, f]; }).filter(([d, n]) => (d === 'manifests' || d === 'packages') && WANTED.test(n));

// The chosen folder is remembered by the browser, on this computer.
const store = (mode, run) => new Promise((done, fail) => {
  const open = indexedDB.open('echo-folder', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('kept');
  open.onerror = () => fail(open.error);
  open.onsuccess = () => { try { const q = run(open.result.transaction('kept', mode).objectStore('kept')); q.onsuccess = () => done(q.result); q.onerror = () => fail(q.error); } catch (e) { fail(e); } };
});
export const remembered = () => (canRemember ? store('readonly', (s) => s.get('folder')).catch(() => null) : Promise.resolve(null));
export const forget = () => store('readwrite', (s) => s.delete('folder')).catch(() => {});

/** Opens the remembered folder; `ask` when called from a click. Null if it needs a click first. */
export async function reopen(ask = false) {
  const dir = await remembered();
  if (!dir) return null;
  const state = await dir.queryPermission({ mode: 'read' });
  if (state !== 'granted' && (!ask || await dir.requestPermission({ mode: 'read' }) !== 'granted')) return null;
  return build(await search(dir));
}

/** Asks for the folder. Must be called from a click. Null if the player changed their mind. */
export async function choose(old = false) {
  if (canRemember && !old) {
    let dir;
    try { dir = await window.showDirectoryPicker({ id: 'echo', mode: 'read' }); } catch (e) { if (e.name === 'AbortError') return null; throw e; }
    const pkg = await build(await search(dir));
    await store('readwrite', (s) => s.put(dir, 'folder')).catch(() => {});
    return pkg;
  }
  const input = Object.assign(document.createElement('input'), { type: 'file', webkitdirectory: true, multiple: true });
  const files = await new Promise((done) => { input.onchange = () => done(input.files); input.oncancel = () => done(null); input.click(); });
  return files?.length ? build(fromList(files)) : null;
}

/** Opens a folder dropped on the page. */
export async function dropped(event) {
  const item = [...event.dataTransfer.items].find((i) => i.kind === 'file');
  if (item?.getAsFileSystemHandle) {
    const h = await item.getAsFileSystemHandle();
    if (h?.kind !== 'directory') return null;
    const pkg = await build(await search(h));
    await store('readwrite', (s) => s.put(h, 'folder')).catch(() => {});
    return pkg;
  }
  const entry = item?.webkitGetAsEntry?.();
  if (!entry?.isDirectory) return null;
  const files = [];
  const list = async (d) => { const r = d.createReader(), all = []; for (;;) { const some = await new Promise((a, b) => r.readEntries(a, b)); if (!some.length) return all; all.push(...some); } };
  const walk = async (d, depth) => {
    for (const e of await list(d)) {
      if (e.isDirectory && depth < 10) await walk(e, depth + 1);
      else if (e.isFile && (d.name === 'manifests' || d.name === 'packages') && WANTED.test(e.name)) files.push([d.name, e.name, await new Promise((a, b) => e.file(a, b))]);
    }
  };
  await walk(entry, 0);
  return build(files);
}
