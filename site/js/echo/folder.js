// Choosing the player's Echo VR folder. The site only ever reads from it, on
// this computer: nothing is uploaded and nothing is written.

import { GamePackage, PACKAGE, SECOND } from './package.js';

// The packages, and their indexes: also the copies mods put beside them.
const WANTED = new RegExp(`^(${PACKAGE}|${SECOND})(_\\d+|(\\.\\w+)*)$`);
export const canRemember = 'showDirectoryPicker' in window;
const HELP = 'Pick the folder that holds Echo VR, usually called ready-at-dawn-echo-arena. Any folder above or inside it works too.';

/** files: [folder name ("manifests" or "packages"), file name, File], all from one copy of the game. */
function open(files) {
  const of = (pack) => {
    const manifests = files.filter(([d, n]) => d === 'manifests' && (n === pack || n.startsWith(pack + '.'))).sort((a, b) => a[1].length - b[1].length).map(([, , f]) => f);
    const chunks = new Map(files.filter(([d, n]) => d === 'packages' && n.startsWith(pack + '_')).map(([, n, f]) => [+n.slice(pack.length + 1), f]));
    return manifests.length && chunks.size ? { manifests, chunks } : null;
  };
  const main = of(PACKAGE);
  return main && GamePackage.open(main, of(SECOND));
}

/** Opens the first copy that is whole. Mods keep parts of other copies elsewhere in the game's folder. */
async function build(copies) {
  let wrong = null;
  for await (const files of copies) { try { const p = await open(files); if (p) return p; } catch (e) { wrong ??= e; } }
  throw wrong ?? new Error('Echo VR was not found in that folder. ' + HELP);
}

/** Finds the folders with "manifests" and "packages" in them, likely places first. */
async function* search(dir) {
  if (dir.name === 'manifests' || dir.name === 'packages') throw new Error('That is one folder too deep: pick the one above it, called win10.');
  const skip = /^(\.|\$|node_modules$|Windows$|System Volume|sourcedb$|plugins$)/i;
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
      yield files;
      continue;
    }
    if (depth < 12) for (const k of kids) { const r = rank(k.name); queue.push([k, r ? r * 6 : -99, depth + 1]); }
  }
}

/** The same from a plain list of [path, File]: each copy by itself, the game's own ("_data") first. */
function sorted(list) {
  const copies = new Map();
  for (const [path, f] of list) {
    const p = path.split('/'), name = p.pop(), folder = p.pop(), home = p.join('/');
    if ((folder !== 'manifests' && folder !== 'packages') || !WANTED.test(name)) continue;
    if (!copies.has(home)) copies.set(home, []);
    copies.get(home).push([folder, name, f]);
  }
  const later = (home) => (/(^|\/)plugins(\/|$)/i.test(home) ? 2 : /(^|\/)_data(\/|$)/i.test(home) ? 0 : 1);
  return [...copies].sort(([a], [b]) => later(a) - later(b)).map(([, files]) => files);
}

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
  return build(search(dir));
}

/**
 * Asks for the folder. Must be called from a click. Null if the player changed their mind.
 * Throws an AbortError if the new picker gave nothing: the browser says the same whether the player cancelled
 * or it refused the folder ("contains system files", as for all of Program Files). The `old` picker has no such rule.
 */
export async function choose(old = false) {
  if (canRemember && !old) {
    const dir = await window.showDirectoryPicker({ id: 'echo', mode: 'read' });
    const pkg = await build(search(dir));
    await store('readwrite', (s) => s.put(dir, 'folder')).catch(() => {});
    return pkg;
  }
  const input = Object.assign(document.createElement('input'), { type: 'file', webkitdirectory: true, multiple: true });
  const files = await new Promise((done) => { input.onchange = () => done(input.files); input.oncancel = () => done(null); input.click(); });
  return files?.length ? build(sorted([...files].map((f) => [f.webkitRelativePath || f.name, f]))) : null;
}

/** Opens a folder dropped on the page. */
export async function dropped(event) {
  const item = [...event.dataTransfer.items].find((i) => i.kind === 'file');
  const entry = item?.webkitGetAsEntry?.(); // now: the item is empty after the first await
  const h = await item?.getAsFileSystemHandle?.().catch(() => null); // refused in Program Files: read the entry instead
  if (h) {
    if (h.kind !== 'directory') return null;
    const pkg = await build(search(h));
    await store('readwrite', (s) => s.put(h, 'folder')).catch(() => {});
    return pkg;
  }
  if (!entry?.isDirectory) return null;
  const files = [];
  const list = async (d) => { const r = d.createReader(), all = []; for (;;) { const some = await new Promise((a, b) => r.readEntries(a, b)); if (!some.length) return all; all.push(...some); } };
  const walk = async (d, depth, path) => {
    for (const e of await list(d)) {
      if (e.isDirectory && depth < 10) await walk(e, depth + 1, `${path}/${e.name}`);
      else if (e.isFile && (d.name === 'manifests' || d.name === 'packages') && WANTED.test(e.name)) files.push([`${path}/${e.name}`, await new Promise((a, b) => e.file(a, b))]);
    }
  };
  await walk(entry, 0, entry.name);
  return build(sorted(files));
}
