// Guardado local (IndexedDB). Aquí vive la regla más importante:
// una página sellada no se puede modificar, venga de donde venga el cambio.
const STORES = ['sections', 'pages', 'media', 'meta'];

const opened = new Promise((ok, no) => {
  const r = indexedDB.open('el-viaje-de-diego', 1);
  r.onupgradeneeded = () => STORES.forEach(s => r.result.createObjectStore(s, { keyPath: 'id' }));
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});

async function run(store, mode, fn) {
  const db = await opened;
  return new Promise((ok, no) => {
    const tx = db.transaction(store, mode);
    let out;
    fn(tx.objectStore(store), v => { out = v; });
    tx.oncomplete = () => ok(out);
    tx.onerror = tx.onabort = () => no(tx.error);
  });
}

export const all = s => run(s, 'readonly', (o, set) => { o.getAll().onsuccess = e => set(e.target.result); });
export const keys = s => run(s, 'readonly', (o, set) => { o.getAllKeys().onsuccess = e => set(e.target.result); });
export const get = (s, id) => run(s, 'readonly', (o, set) => { o.get(id).onsuccess = e => set(e.target.result); });
export const put = (s, v) => run(s, 'readwrite', o => { o.put(v); });
export const del = (s, id) => run(s, 'readwrite', o => { o.delete(id); });

const unionNotes = (a = [], b = []) =>
  [...new Map([...a, ...b].map(n => [n.id, n])).values()].sort((x, y) => x.at - y.at);

export const editedAt = p => p.edited ?? p.updated ?? 0;

// Une dos versiones de la misma página. Lo sellado siempre gana (y entre dos sellos, el primero).
// El contenido sale de la última que se escribió; el lugar, de la última que se movió.
export function mergePage(local, inc) {
  if (!local) return inc;
  let c = editedAt(inc) > editedAt(local) ? inc : local;
  if (local.sealedAt && inc.sealedAt) c = inc.sealedAt < local.sealedAt ? inc : local;
  else if (local.sealedAt) c = local;
  else if (inc.sealedAt) c = inc;
  const pos = (inc.updated || 0) > (local.updated || 0) ? inc : local;
  return {
    ...c, edited: editedAt(c),
    sectionId: pos.sectionId, order: pos.order, updated: pos.updated,
    trashedAt: c.sealedAt ? null : pos.trashedAt,
    notes: unionNotes(local.notes, inc.notes),
  };
}
export const savePage = page => run('pages', 'readwrite', o => {
  o.get(page.id).onsuccess = e => {
    const old = e.target.result;
    o.put(old?.sealedAt ? mergePage(old, page) : page);
  };
});
