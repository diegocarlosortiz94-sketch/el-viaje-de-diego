// Une este dispositivo con Drive. Reglas:
//  - lo sellado siempre gana y nada se borra;
//  - si una página cambió en dos dispositivos, queda la más reciente y la otra va al baúl.
import { mergePage, editedAt } from './db.js';

const canon = v => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x);
const content = p => canon({ orient: p.orient, bg: p.bg, items: p.items });
const mergeSection = (a, b) => (b.updated || 0) > (a.updated || 0) ? b : a;

async function each(list, n, fn) {
  const it = list[Symbol.iterator]();
  await Promise.all(Array.from({ length: n }, async () => { for (const x of it) await fn(x); }));
}

// S: datos en memoria. base: cómo estaba cada cosa la última vez que coincidieron.
export async function syncOnce({ S, db, drive, base, isBusy }) {
  const changed = new Set(), remote = new Map(), media = new Map();
  let again = false;
  for (const f of await drive.list()) {
    const { kind, id } = f.appProperties;
    if (kind === 'media') media.set(id, f);
    else remote.set(kind + ':' + id, [...(remote.get(kind + ':' + id) || []), f]);
  }
  // Primero las fotos y videos, para que ninguna página llegue antes que su contenido
  for (const id of await db.keys('media')) {
    if (!media.has(id)) media.set(id, await drive.putMedia(await db.get('media', id)));
  }

  async function one(kind, map, store, id) {
    const key = kind + ':' + id, b = base[key], [file, ...extra] = remote.get(key) || [];
    const fromDrive = file && (file.md5Checksum !== b?.md5 || extra.length);
    const local = map.get(id);
    if (file && !fromDrive && local && local.updated === b.u) return;
    if (!file && !local.updated) return; // portada principal aún en blanco

    if (fromDrive || (file && !local)) {
      if (isBusy(id)) { again = true; return; }
      const versions = [];
      for (const f of [file, ...extra]) versions.push(await drive.getJSON(f));
      if (versions.some(v => v.id !== id)) throw new Error('Un archivo del cuaderno en Drive está dañado.');
      if (isBusy(id)) { again = true; return; }
      let out = map.get(id);
      const losers = [];
      for (const v of versions) {
        if (!out) { out = v; continue; }
        const m = kind === 'page' ? mergePage(out, v) : mergeSection(out, v);
        if (kind === 'page') for (const side of [out, v])
          if (side.items.length && editedAt(side) !== b?.e && content(side) !== content(m)) losers.push(structuredClone(side));
        out = m;
      }
      out = structuredClone(out);
      const cur = map.get(id);
      if (!cur || canon(cur) !== canon(out)) {
        // Se actualiza el mismo objeto, para que la pantalla abierta no se quede con uno viejo
        if (cur) { for (const k of Object.keys(cur)) if (!(k in out)) delete cur[k]; Object.assign(cur, out); }
        else map.set(id, out);
        await db.put(store, structuredClone(out));
        changed.add(id);
      }
      for (const l of losers) {
        const now = Date.now();
        const copy = { ...l, id: crypto.randomUUID(), cover: false, sealedAt: null, notes: [], removed: [], trashedAt: now, updated: now, edited: now };
        map.set(copy.id, copy);
        await db.put(store, structuredClone(copy));
        changed.add(copy.id);
        again = true;
      }
      if (!extra.length && canon(out) === canon(versions[0])) {
        base[key] = { md5: file.md5Checksum, u: out.updated, e: out.edited };
        return;
      }
    }
    const snap = structuredClone(map.get(id));
    base[key] = { md5: await drive.putJSON(file, kind, snap), u: snap.updated, e: snap.edited };
    for (const f of extra) await drive.trash(f);
  }

  try {
    for (const [kind, map, store] of [['section', S.sections, 'sections'], ['page', S.pages, 'pages']]) {
      const ids = new Set(map.keys());
      for (const k of remote.keys()) if (k.startsWith(kind + ':')) ids.add(k.slice(kind.length + 1));
      await each([...ids], 4, id => one(kind, map, store, id));
    }
  } finally {
    await db.put('meta', { id: 'syncBase', base });
  }
  return { changed, media, again };
}
