import { KINDS, isArt } from './tint.js';
import { home, kindPage, minePage, maker, fittingRoom, fresh, openFile, takePending } from './pages.js';
import { studio } from './studio.js';
import { loadDesign } from './store.js';
import { closePopover, toast } from './ui.js';

const root = document.getElementById('app');
const word = (s) => { try { return decodeURIComponent(s ?? ''); } catch { return ''; } };
let close = null, turn = 0;

async function show() {
  const mine = ++turn, [where, id] = location.hash.slice(1).split('/');
  let doc = null;
  if (where === 'edit') {
    doc = fresh?.id === id ? fresh : await loadDesign(id).catch(() => null);
    if (mine !== turn) return;
    if (!doc) { toast('That design is not in this browser.', { bad: true }); location.replace('#'); return; }
  }
  closePopover();
  close?.();
  document.querySelectorAll('dialog').forEach((d) => d.close());
  root.querySelectorAll('.btn').forEach((b) => b.dispatchEvent(new Event('gone')));
  root.replaceChildren();
  scrollTo(0, 0);
  document.title = doc ? `${doc.name} · Echo Cosmetics Studio` : KINDS[where] ? `${KINDS[where].plural} · Echo Cosmetics Studio` : 'Echo Cosmetics Studio';
  if (doc) {
    close = isArt(doc.kind) ? studio(root, doc, { home: () => { location.hash = doc.kind; } }) : maker(root, doc);
    const f = isArt(doc.kind) && takePending();
    if (f) window.editor.take?.([f]);
  } else close = where === 'chassis' ? fittingRoom(root) : where === 'mine' ? minePage(root) : KINDS[where] ? kindPage(root, where, word(id)) : home(root);
}
addEventListener('hashchange', show);
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && /\.(echostudio|json)$/i.test(f.name)) openFile(f); });
addEventListener('unhandledrejection', (e) => { if (e.reason?.name !== 'AbortError') toast(e.reason?.message || 'Something went wrong.', { bad: true }); });
show();
