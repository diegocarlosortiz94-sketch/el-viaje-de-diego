import * as db from './db.js';
import { zip, unzip } from './zip.js';
import * as drive from './drive.js';
import { syncOnce } from './sync.js';
import { FULL, reframe, cover, closest } from './geo.js';

/* ───────── Utilidades ───────── */
const $ = s => document.querySelector(s);
const uid = () => crypto.randomUUID();
const clone = v => structuredClone(v);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const date = t => new Date(t).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(k => k != null && k !== false));
  return el;
}

const ICONS = {
  plus: 'M12 5v14M5 12h14', back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7',
  dots: 'M5 12h.01M12 12h.01M19 12h.01', text: 'M5 6V4h14v2M12 4v16M9 20h6',
  photo: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9h.01', undo: 'M4 9h10a6 6 0 0 1 0 12h-3M8 5L4 9l4 4',
  seal: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3', paint: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.500 6-11 6-11z',
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4', chest: 'M4 10h16v9H4zM4 10l2-5h12l2 5M10 13h4',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4', up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6',
  left: 'M4 6h16M4 12h10M4 18h13', center: 'M4 6h16M7 12h10M5 18h14', right: 'M4 6h16M10 12h10M7 18h13',
  crop: 'M7 3v14h14M3 7h14v14', fill: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  cloud: 'M7 18a4 4 0 0 1-.5-8A6 6 0 0 1 18 9.500a4.200 4.200 0 0 1-.5 8.500z',
  play: 'M8 5l11 7-11 7z', zoomin: 'M12 7v10M7 12h10', zoomout: 'M7 12h10',
};
function icon(name) {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
  return t.content.firstChild;
}
// Botón: con texto visible, o solo ícono con etiqueta accesible
const btn = (ic, label, onclick, o = {}) => h('button', {
  type: 'button', class: o.class, onclick, disabled: o.disabled,
  title: o.iconOnly ? label : null, 'aria-label': o.iconOnly || o.short ? label : null, 'aria-pressed': o.pressed,
}, ic && icon(ic), o.iconOnly ? null : o.short ? h('span', { class: 'hide-s' }, label) : label);

let toastTimer;
function toast(msg) {
  $('#toast').textContent = msg;
  $('#toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 3500);
}
function fail(e) {
  console.error(e);
  toast(e?.name === 'QuotaExceededError' ? 'No queda espacio en este dispositivo. No se guardó lo último.' : e?.message || 'Algo no salió bien.');
}
addEventListener('unhandledrejection', e => fail(e.reason));

// Ventana con formulario. Devuelve true/false, o el valor pasado a close().
function modal(title, body, { ok = 'Aceptar', cancel = 'Cancelar', wide = false } = {}) {
  return new Promise(done => {
    let result = false;
    const d = h('dialog', { 'aria-label': title, class: wide && 'wide', onclose: () => { d.remove(); done(result); } });
    const close = v => { result = v; d.close(); };
    d.append(h('form', { onsubmit: e => { e.preventDefault(); close(true); } },
      h('h2', {}, title), ...[typeof body === 'function' ? body(close) : body].flat(),
      h('div', { class: 'ends' },
        cancel && h('button', { type: 'button', onclick: () => close(false) }, cancel),
        ok && h('button', { class: 'go' }, ok))));
    document.body.append(d);
    d.showModal();
  });
}
const menu = (title, options) => modal(title, close => h('div', { class: 'list' },
  options.filter(Boolean).map(([label, fn, ic]) => btn(ic, label, () => { close(false); fn(); }))), { ok: null, cancel: 'Cerrar' });

async function askText(title, label, value = '', ok = 'Guardar') {
  const input = h('input', { value, required: true, maxLength: 80, autocomplete: 'off' });
  return await modal(title, h('label', {}, label, input), { ok }) && input.value.trim();
}

/* ───────── Datos ───────── */
const A4 = [794, 1123];
const S = { sections: new Map(), pages: new Map(), last: null };
const byOrder = (a, b) => a.order - b.order || a.created - b.created;
const sections = () => [...S.sections.values()].filter(s => !s.trashedAt && coverOf(s.id)).sort(byOrder);
const pagesOf = id => [...S.pages.values()].filter(p => p.sectionId === id && !p.cover && !p.trashedAt).sort(byOrder);
const coverOf = id => [...S.pages.values()].find(p => p.sectionId === id && p.cover);
// La portada principal es una sola y tiene un id fijo, igual en todos los dispositivos
const MAIN = { id: 'main', name: 'El viaje de Diego' };
const sectionOf = p => p.sectionId === MAIN.id ? MAIN : S.sections.get(p.sectionId);
const sizeOf = p => p.orient === 'h' ? [A4[1], A4[0]] : A4;

// savePage: cambios de lugar. saveContent: cambios en lo escrito o puesto en la hoja.
async function savePage(p) { p.updated = Date.now(); await db.savePage(clone(p)); scheduleSync(); }
async function saveContent(p) { p.edited = Date.now(); await savePage(p); }
async function saveSection(s) { s.updated = Date.now(); await db.put('sections', clone(s)); scheduleSync(); }

const blankPage = (sectionId, orient, cover) => ({
    id: uid(), sectionId, cover, orient, bg: { color: '#ffffff', media: null }, items: [], removed: [], notes: [],
    order: Math.max(-1, ...pagesOf(sectionId).map(x => x.order)) + 1, created: Date.now(), sealedAt: null, trashedAt: null,
});
async function newPage(sectionId, orient, cover = false) {
  const p = blankPage(sectionId, orient, cover);
  S.pages.set(p.id, p);
  await saveContent(p);
  return p;
}
async function newSection(name) {
  const s = { id: uid(), name, order: Math.max(-1, ...sections().map(x => x.order)) + 1, created: Date.now(), trashedAt: null };
  S.sections.set(s.id, s);
  await saveSection(s);
  await newPage(s.id, 'v', true);
  return s;
}

// Fotos y videos: se guarda el original y, en fotos grandes, una versión ligera para mostrar.
const urls = new Map();
function mediaURL(id) {
  if (!urls.has(id)) urls.set(id, ensureMedia(id).then(m => {
    if (!m) { urls.delete(id); return null; }
    return { url: URL.createObjectURL(m.view || m.blob), video: m.type.startsWith('video/') };
  }));
  return urls.get(id);
}
async function lightView(blob, bmp) {
  const k = 1600 / Math.max(bmp.width, bmp.height);
  if (k >= 1 || blob.type === 'image/gif') return null;
  const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.convertToBlob({ type: 'image/webp', quality: .88 });
}
async function addMedia(file) {
  const rec = { id: uid(), blob: file, type: file.type, name: file.name || '', created: Date.now() };
  let w, hh;
  if (file.type.startsWith('video/')) {
    const url = URL.createObjectURL(file);
    const v = h('video', { preload: 'metadata', muted: true, src: url });
    await new Promise((ok, no) => {
      v.onloadedmetadata = ok;
      v.onerror = () => no(new Error('Este dispositivo no puede leer ese video. Prueba con un MP4.'));
    }).finally(() => URL.revokeObjectURL(url));
    [w, hh] = [v.videoWidth, v.videoHeight];
    if (!w) throw new Error('Ese archivo no tiene imagen de video.');
  } else {
    const bmp = await createImageBitmap(file).catch(() => { throw new Error('No se pudo leer esa imagen. Prueba con JPG, PNG o GIF.'); });
    [w, hh] = [bmp.width, bmp.height];
    rec.view = await lightView(file, bmp);
    bmp.close();
  }
  await db.put('media', rec);
  return { ...rec, w, h: hh };
}
function pickFiles(accept, multiple = false) {
  return new Promise(ok => {
    const f = $('#file');
    f.value = ''; f.accept = accept; f.multiple = multiple;
    f.onchange = () => ok([...f.files]);
    f.oncancel = () => ok([]);
    f.click();
  });
}

/* ───────── Dibujar una hoja ───────── */
const FONTS = ['Nunito', 'Lora', 'Playfair Display', 'Bebas Neue', 'Special Elite', 'Caveat', 'Patrick Hand', 'Shadows Into Light', 'Pacifico'];

function place(el, it) {
  el.style.left = it.x + 'px';
  el.style.top = it.y + 'px';
  el.style.width = it.w + 'px';
  if (it.type !== 'text') el.style.height = it.h + 'px';
  el.style.transform = it.rot ? `rotate(${it.rot}deg)` : '';
  const m = el.querySelector('.clip > *');
  if (m) {
    const c = it.crop || FULL;
    Object.assign(m.style, { width: 100 / c.w + '%', height: 100 / c.h + '%', left: -100 * c.x / c.w + '%', top: -100 * c.y / c.h + '%' });
  }
}
function styleText(t, it) {
  Object.assign(t.style, {
    fontFamily: `"${it.font}", sans-serif`, fontSize: it.size + 'px', color: it.color, textAlign: it.align,
    fontWeight: it.bold ? 700 : 400, fontStyle: it.italic ? 'italic' : 'normal',
  });
}
function drawItem(it, live) {
  const el = h('div', { class: 'item' });
  el.dataset.id = it.id;
  place(el, it);
  if (it.type === 'text') {
    const t = h('div', { class: 'txt' });
    t.textContent = it.text;
    styleText(t, it);
    el.append(t);
    return el;
  }
  mediaURL(it.media).then(m => {
    if (!m) return el.append(h('div', { class: 'missing' }, 'Falta descargarlo de Drive'));
    if (!m.video) { el.append(h('div', { class: 'clip' }, h('img', { src: m.url, alt: '', draggable: false }))); return place(el, it); }
    const loop = live && it.loop;
    const v = h('video', { src: m.url + (loop ? '' : '#t=0.1'), playsInline: true, preload: 'metadata', muted: !live || loop, loop });
    el.append(h('div', { class: 'clip' }, v));
    place(el, it);
    if (loop) v.play().catch(() => {});
    else if (live) {
      const b = btn('play', 'Reproducir o pausar', () => v.paused ? v.play() : v.pause(), { iconOnly: true, class: 'play' });
      v.onplay = () => el.classList.add('playing');
      v.onpause = v.onended = () => el.classList.remove('playing');
      el.append(b);
    }
  });
  return el;
}
function drawSheet(page, live = false) {
  const [w, hh] = sizeOf(page);
  const el = h('div', { class: 'sheet' });
  el.style.width = w + 'px';
  el.style.height = hh + 'px';
  el.style.backgroundColor = page.bg.color;
  if (page.bg.media) mediaURL(page.bg.media).then(m => { if (m) el.style.backgroundImage = `url("${m.url}")`; });
  el.append(...page.items.map(it => drawItem(it, live)));
  return el;
}

// Miniaturas: solo se dibujan cuando están por verse
const seen = new IntersectionObserver(es => es.forEach(e => {
  if (!e.isIntersecting) return;
  seen.unobserve(e.target);
  const page = S.pages.get(e.target.dataset.page);
  if (page) { e.target.append(drawSheet(page)); sized.observe(e.target); }
}), { rootMargin: '400px' });
const sized = new ResizeObserver(es => es.forEach(({ target: t }) => {
  if (t.firstChild) t.firstChild.style.transform = `scale(${t.clientWidth / t.firstChild.offsetWidth})`;
}));
function thumb(page) {
  const t = h('div', { class: 'thumb' });
  t.dataset.page = page.id;
  t.style.aspectRatio = sizeOf(page).join('/');
  seen.observe(t);
  return t;
}

/* ───────── Reordenar arrastrando (en celular: mantener pulsado) ───────── */
function sortable(grid, done) {
  let on = false, justDropped = false;
  grid.addEventListener('touchmove', e => on && e.preventDefault(), { passive: false });
  grid.addEventListener('contextmenu', e => e.target.closest('.card a') && e.pointerType !== 'mouse' && e.preventDefault());
  grid.addEventListener('click', e => { if (justDropped) { e.preventDefault(); e.stopPropagation(); } }, true);
  grid.addEventListener('pointerdown', e => {
    const card = e.target.closest('.card[data-id]');
    if (!card || e.button || e.target.closest('button')) return;
    const touch = e.pointerType !== 'mouse', x = e.clientX, y = e.clientY;
    let last = null;
    const start = () => { on = true; card.classList.add('drag'); if (touch) navigator.vibrate?.(15); };
    const timer = touch && setTimeout(start, 380);
    const move = ev => {
      const far = Math.hypot(ev.clientX - x, ev.clientY - y);
      if (!on) {
        if (touch) { if (far > 10) end(); return; }
        if (far < 7) return;
        start();
      }
      if (ev.clientY < 70) scrollBy(0, -14);
      else if (ev.clientY > innerHeight - 70) scrollBy(0, 14);
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.card[data-id]');
      if (over === last) return;
      last = over;
      if (!over || over === card || over.parentNode !== grid) return;
      const after = card.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING;
      after ? over.after(card) : over.before(card);
    };
    const end = () => {
      clearTimeout(timer);
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      if (!on) return;
      on = false;
      card.classList.remove('drag');
      justDropped = true;
      setTimeout(() => { justDropped = false; }, 60);
      done([...grid.querySelectorAll('.card[data-id]')].map(c => c.dataset.id)).catch(fail);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  });
}
async function reorder(map, save, ids) {
  for (const [i, id] of ids.entries()) {
    const x = map.get(id);
    if (x.order !== i) { x.order = i; await save(x); }
  }
}
async function shift(map, save, list, x, by) {
  const ids = list.map(i => i.id), i = ids.indexOf(x.id);
  ids.splice(i, 1);
  ids.splice(clamp(i + by, 0, ids.length), 0, x.id);
  await reorder(map, save, ids);
  render();
}

/* ───────── Pantallas: inicio y sección ───────── */
const go = hash => { if (location.hash === hash) render(); else location.hash = hash; };

async function addSection() {
  const name = await askText('Añadir sección', 'Nombre de la sección', '', 'Añadir');
  if (name) go('#/s/' + (await newSection(name)).id);
}
async function addPage(sectionId) {
  const list = sections();
  if (!list.length) return addSection();
  const def = sectionId || (list.some(s => s.id === S.last) ? S.last : list[0].id);
  const pick = h('select', {}, list.map(s => h('option', { value: s.id, selected: s.id === def }, s.name)));
  const opt = (v, label) => h('label', { class: v }, h('input', { type: 'radio', name: 'o', value: v, checked: v === 'v' }), h('i'), label);
  const box = h('div', { class: 'orient' }, opt('v', 'Vertical'), opt('h', 'Horizontal'));
  if (!await modal('Añadir página A4', [box, h('label', {}, 'Sección', pick)], { ok: 'Añadir' })) return;
  go('#/p/' + (await newPage(pick.value, box.querySelector(':checked').value)).id);
}
const fab = id => btn('plus', 'Añadir página', () => addPage(id), { class: 'go fab' });

function home() {
  const list = sections();
  const grid = h('div', { class: 'grid' }, list.map(s => {
    const n = pagesOf(s.id).length;
    const c = h('div', { class: 'card' },
      h('a', { href: '#/s/' + s.id, draggable: false, 'aria-label': 'Abrir ' + s.name }, thumb(coverOf(s.id))),
      h('div', { class: 'label' }, h('span', {}, h('b', {}, s.name), h('br'), h('span', { class: 'soft small' }, n === 1 ? '1 página' : n + ' páginas')),
        btn('dots', 'Opciones de ' + s.name, () => sectionMenu(s), { iconOnly: true })));
    c.dataset.id = s.id;
    return c;
  }));
  sortable(grid, async ids => { await reorder(S.sections, saveSection, ids); });
  const main = S.pages.get('main-cover');
  const mainCard = h('div', { class: 'card main' }, h('a', { href: '#/p/main-cover', draggable: false, 'aria-label': 'Abrir la portada principal' }, thumb(main)),
    h('div', { class: 'label' }, main.sealedAt && icon('seal'), h('span', { class: 'soft small' }, main.sealedAt ? 'Portada principal' : 'Portada principal: toca para editarla')));
  return h('div', { class: 'wrap' },
    h('header', { class: 'top' }, h('h1', { class: 'grow' }, 'El viaje de Diego'),
      syncBtn(), list.length > 0 && btn('plus', 'Añadir sección', addSection, { class: 'line', short: true }),
      btn('chest', 'Baúl', () => go('#/baul'), { iconOnly: true }),
      btn('gear', 'Ajustes', settings, { iconOnly: true })),
    h('div', { class: 'home' }, mainCard, list.length ? grid : h('div', { class: 'empty' },
      h('h2', {}, 'Tu cuaderno está vacío'),
      h('p', { class: 'soft' }, 'Empieza con una sección. Trae su portada en blanco.'),
      btn('plus', 'Añadir sección', addSection, { class: 'go' }))),
    list.length > 0 && fab());
}

function sectionMenu(s) {
  const list = sections(), i = list.indexOf(s);
  menu(s.name, [
    ['Cambiar nombre', async () => {
      const name = await askText('Cambiar nombre', 'Nombre de la sección', s.name);
      if (name) { s.name = name; await saveSection(s); render(); }
    }, 'text'],
    i > 0 && ['Mover antes', () => shift(S.sections, saveSection, list, s, -1), 'back'],
    i < list.length - 1 && ['Mover después', () => shift(S.sections, saveSection, list, s, 1), 'next'],
    ['Guardar en el baúl', async () => {
      if ([...S.pages.values()].some(p => p.sectionId === s.id && p.sealedAt)) return toast('Esta sección tiene páginas selladas, así que se queda en el cuaderno.');
      s.trashedAt = Date.now();
      await saveSection(s);
      toast('La sección está en el baúl.');
      go('#/');
    }, 'chest'],
  ]);
}

const pageName = p => p.sectionId === MAIN.id ? 'Portada principal' : p.cover ? 'Portada' : 'Página ' + (pagesOf(p.sectionId).indexOf(p) + 1);

function pageMenu(p) {
  const list = pagesOf(p.sectionId), i = list.indexOf(p), others = sections().filter(s => s.id !== p.sectionId);
  menu(pageName(p), [
    !p.sealedAt && [p.orient === 'v' ? 'Cambiar a horizontal' : 'Cambiar a vertical', async () => {
      p.orient = p.orient === 'v' ? 'h' : 'v';
      const [w, hh] = sizeOf(p);
      p.items.forEach(it => { it.x = clamp(it.x, 40 - it.w, w - 60); it.y = clamp(it.y, 0, hh - 60); });
      await saveContent(p);
      render();
    }, 'copy'],
    i > 0 && ['Mover antes', () => shift(S.pages, savePage, list, p, -1), 'back'],
    i >= 0 && i < list.length - 1 && ['Mover después', () => shift(S.pages, savePage, list, p, 1), 'next'],
    !p.cover && others.length > 0 && ['Mover a otra sección', () => menu('Mover a…', others.map(s => [s.name, async () => {
      p.order = Math.max(-1, ...pagesOf(s.id).map(x => x.order)) + 1;
      p.sectionId = s.id;
      await savePage(p);
      toast('Página movida a ' + s.name + '.');
      render();
    }])), 'next'],
    !p.cover && !p.sealedAt && ['Guardar en el baúl', async () => {
      p.trashedAt = Date.now();
      await savePage(p);
      toast('La página está en el baúl.');
      go('#/s/' + p.sectionId);
    }, 'chest'],
  ]);
}

function sectionView(s) {
  S.last = s.id;
  const card = p => {
    const c = h('div', { class: 'card' },
      h('a', { href: '#/p/' + p.id, draggable: false, 'aria-label': 'Abrir ' + pageName(p) }, thumb(p)),
      h('div', { class: 'label' }, p.sealedAt && icon('seal'), h('span', {}, pageName(p), p.sealedAt && h('span', { class: 'soft small' }, ' · sellada')),
        btn('dots', 'Opciones de ' + pageName(p), () => pageMenu(p), { iconOnly: true })));
    if (!p.cover) c.dataset.id = p.id;
    return c;
  };
  const grid = h('div', { class: 'grid' }, card(coverOf(s.id)), pagesOf(s.id).map(card));
  sortable(grid, async ids => { await reorder(S.pages, savePage, ids); render(); });
  return h('div', { class: 'wrap' },
    h('header', { class: 'top' }, btn('back', 'Volver a las secciones', () => go('#/'), { iconOnly: true }),
      h('h1', { class: 'grow' }, s.name), syncBtn(), btn('dots', 'Opciones de la sección', () => sectionMenu(s), { iconOnly: true })),
    grid, fab(s.id));
}

/* ───────── Baúl ───────── */
function chest() {
  const cards = [];
  const back = (el, name, when, fn) => cards.push({ when, el: h('div', { class: 'card' }, el,
    h('div', { class: 'label' }, h('span', {}, name, h('br'), h('span', { class: 'soft small' }, date(when)))),
    btn(null, 'Devolver', async () => { await fn(); toast('Devuelto al cuaderno.'); render(); }, { class: 'line' })) });

  for (const s of S.sections.values()) if (s.trashedAt && coverOf(s.id))
    back(thumb(coverOf(s.id)), 'Sección: ' + s.name, s.trashedAt, async () => { s.trashedAt = null; await saveSection(s); });

  for (const p of S.pages.values()) {
    const s = sectionOf(p);
    if (!s || s.trashedAt) continue;
    if (p.trashedAt) back(thumb(p), s === MAIN ? 'Portada principal anterior' : 'Página de ' + s.name, p.trashedAt, async () => {
      if (s === MAIN) p.sectionId = (sections()[0] || await newSection('Recuperado')).id;
      p.order = Math.max(-1, ...pagesOf(p.sectionId).map(x => x.order)) + 1;
      p.trashedAt = null;
      await savePage(p);
    });
    for (const r of p.removed) {
      const label = r.item.type === 'text' ? 'Texto' : 'Foto o video';
      const box = h('div', { class: 'thumb' });
      const [w, hh] = [r.item.w, r.item.h || 200];
      box.style.aspectRatio = w + '/' + clamp(hh, w / 3, w * 1.5);
      const inner = h('div', { class: 'sheet' });
      inner.style.width = w + 'px';
      inner.style.height = Math.max(hh, w * 1.5) + 'px';
      inner.append(drawItem({ ...r.item, x: 0, y: 0, rot: 0 }));
      box.append(inner);
      sized.observe(box);
      // Si su página ya está sellada o en el baúl, vuelve en una página nueva
      back(box, label + ' de ' + s.name, r.at, async () => {
        let target = p;
        if (p.sealedAt || p.trashedAt) {
          const to = s === MAIN ? sections()[0] || await newSection('Recuperado') : s;
          target = await newPage(to.id, p.orient);
        }
        target.items.push(r.item);
        if (p.sealedAt) {
          // La página sellada no se toca: se recuerda aparte que esto ya se devolvió
          S.returned.push(r.item.id);
          await db.put('meta', { id: 'returned', list: S.returned });
        } else { p.removed = p.removed.filter(x => x !== r); await saveContent(p); }
        await saveContent(target);
      });
      if (S.returned.includes(r.item.id)) cards.pop();
    }
  }
  cards.sort((a, b) => b.when - a.when);
  return h('div', { class: 'wrap' },
    h('header', { class: 'top' }, btn('back', 'Volver', () => go('#/'), { iconOnly: true }), h('h1', {}, 'Baúl')),
    cards.length ? h('div', { class: 'grid' }, cards.map(c => c.el))
      : h('div', { class: 'empty' }, h('p', { class: 'soft' }, 'Lo que quites del cuaderno se guarda aquí y lo puedes devolver.')));
}

/* ───────── Página: ver y editar ───────── */
let leave = null; // guarda y cierra la página abierta

function pageView(page) {
  if (page.sectionId !== MAIN.id) S.last = page.sectionId;
  const section = sectionOf(page);
  const can = !page.sealedAt;
  const [W, H] = sizeOf(page);
  const order = [coverOf(section.id), ...pagesOf(section.id)];
  const at = order.indexOf(page);

  let sel = null, typing = null, scale = 1, fit = 1, undo = [], lastMark = '', lastMarkAt = 0;
  let sheet = drawSheet(page, true);
  const over = h('div', { class: 'over' });
  const holder = h('div', { class: 'holder' }, sheet, over);
  const stage = h('div', { class: 'stage' + (can ? ' edit' : '') }, holder);
  const foot = h('div', { class: 'bar foot', role: 'toolbar', 'aria-label': 'Herramientas' });
  const status = h('span', {}, can ? 'Guardado' : 'Sellada el ' + date(page.sealedAt));
  const elOf = it => sheet.querySelector(`[data-id="${it.id}"]`);

  /* Guardado automático */
  let timer = null;
  const flush = async () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    try { await saveContent(page); if (!timer) status.textContent = 'Guardado'; }
    catch (e) { status.textContent = 'Sin guardar'; fail(e); }
  };
  const changed = () => {
    status.textContent = 'Guardando…';
    clearTimeout(timer);
    timer = setTimeout(flush, 400);
  };
  // Marca un punto al que se puede volver con Deshacer
  const mark = key => {
    if (key && key === lastMark && Date.now() - lastMarkAt < 900) { lastMarkAt = Date.now(); return; }
    lastMark = key; lastMarkAt = Date.now();
    undo.push(clone({ items: page.items, bg: page.bg, removed: page.removed }));
    if (undo.length > 60) undo.shift();
  };
  const redraw = () => { const s = drawSheet(page, true); sheet.replaceWith(s); sheet = s; zoom(scale); select(sel && page.items.find(i => i.id === sel.id) || null); };
  const doUndo = () => {
    stopTyping();
    if (!undo.length) return;
    Object.assign(page, undo.pop());
    lastMark = '';
    sel = null;
    redraw();
    changed();
  };

  /* Tamaño en pantalla */
  function zoom(k) {
    scale = clamp(k, fit * .6, 4);
    for (const x of [sheet, over]) x.style.transform = `scale(${scale})`;
    over.style.setProperty('--inv', 1 / scale);
    holder.style.width = W * scale + 'px';
    holder.style.height = H * scale + 'px';
  }
  function zoomAt(k, cx, cy) {
    const r = holder.getBoundingClientRect(), x = (cx - r.left) / scale, y = (cy - r.top) / scale;
    zoom(k);
    const n = holder.getBoundingClientRect();
    stage.scrollBy(n.left + x * scale - cx, n.top + y * scale - cy);
  }
  const zoomBy = f => { const r = stage.getBoundingClientRect(); zoomAt(scale * f, r.left + r.width / 2, r.top + r.height / 2); };
  let lastW = 0;
  const refit = () => {
    if (!stage.clientWidth || stage.clientWidth === lastW) return; // el teclado del celular solo cambia el alto
    lastW = stage.clientWidth;
    const cs = getComputedStyle(stage), pad = parseFloat(cs.paddingLeft) * 2;
    fit = (lastW - pad) / W;
    if (lastW > 640) fit = Math.min(fit, Math.max((stage.clientHeight - 96) / H, .62), 1.3);
    zoom(fit);
  };
  const ro = new ResizeObserver(refit);
  ro.observe(stage);

  let pinch = null;
  const spread = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  stage.addEventListener('touchstart', e => { if (e.touches.length === 2) pinch = { d: spread(e.touches), k: scale }; }, { passive: true });
  stage.addEventListener('touchmove', e => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const [a, b] = e.touches;
    zoomAt(pinch.k * spread(e.touches) / pinch.d, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
  }, { passive: false });
  stage.addEventListener('touchend', () => { pinch = null; });
  stage.addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); zoomAt(scale * Math.exp(-e.deltaY / 300), e.clientX, e.clientY); } }, { passive: false });

  /* Selección */
  const point = e => { const r = holder.getBoundingClientRect(); return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale]; };
  const heightOf = it => it.type === 'text' ? elOf(it).offsetHeight : it.h;

  const cursor = (hx, hy) => !hy ? 'ew-resize' : !hx ? 'ns-resize' : hx === hy ? 'nwse-resize' : 'nesw-resize';
  function frame() {
    over.replaceChildren();
    if (!sel) return;
    const f = h('div', { class: 'frame' }), hh = heightOf(sel), text = sel.type === 'text';
    place(f, sel);
    f.style.height = hh + 'px';
    const dot = (hx, hy, title) => f.append(h('div', {
      class: 'hand' + (hx && hy ? '' : ' side') + (text && hy ? ' out' : ''), title,
      style: `left:${(hx + 1) * 50}%;top:${(hy + 1) * 50}%;cursor:${cursor(hx, hy)}`, onpointerdown: e => handle(e, hx, hy),
    }));
    if (!typing) {
      f.append(h('div', { class: 'hand turn', title: 'Girar', onpointerdown: e => handle(e, 0, 0) }));
      // Los puntos de los lados solo aparecen si caben sin estorbar
      if (text || hh * scale > 76) for (const x of [-1, 1]) dot(x, 0, text ? 'Ancho' : 'Encuadrar (con Shift, estirar)');
      if (!text && sel.w * scale > 76) for (const y of [-1, 1]) dot(0, y, 'Encuadrar (con Shift, estirar)');
      for (const [x, y] of text ? [[1, 1]] : [[-1, -1], [1, -1], [-1, 1], [1, 1]]) dot(x, y, 'Tamaño');
    }
    over.append(f);
  }
  function select(it) {
    if (typing && typing !== it) stopTyping();
    sheet.querySelectorAll('.sel').forEach(x => x.classList.remove('sel'));
    sel = it;
    if (it) elOf(it).classList.add('sel');
    frame();
    tools();
  }

  // Sigue el dedo o el mouse hasta que se suelta
  function track(e, onmove, onend) {
    const id = e.pointerId;
    const mv = ev => ev.pointerId === id && !pinch && onmove(ev);
    const end = ev => {
      if (ev.pointerId !== id) return;
      removeEventListener('pointermove', mv);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      onend?.();
    };
    addEventListener('pointermove', mv);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  }

  // Líneas a las que se pegan las cosas: bordes y centro de la hoja, y lo que ya está puesto
  const upright = it => (it.rot || 0) % 180 === 0;
  function magnets(it) {
    const x = [0, W / 2, W], y = [0, H / 2, H];
    for (const o of page.items) {
      if (o === it) continue;
      const oh = heightOf(o);
      x.push(o.x + o.w / 2); y.push(o.y + oh / 2);
      if (upright(o)) { x.push(o.x, o.x + o.w); y.push(o.y, o.y + oh); }
    }
    return { x, y };
  }
  function guides(x, y) {
    over.querySelectorAll('.guide').forEach(g => g.remove());
    if (x != null) over.append(h('div', { class: 'guide', style: `left:${x}px;top:0;height:${H}px;width:calc(1.5px * var(--inv))` }));
    if (y != null) over.append(h('div', { class: 'guide', style: `top:${y}px;left:0;width:${W}px;height:calc(1.5px * var(--inv))` }));
  }
  function reframeBox(it) {
    place(elOf(it), it);
    place(over.firstChild, it);
    over.firstChild.style.height = heightOf(it) + 'px';
  }

  // hx, hy: hacia dónde mira el punto que se arrastra (-1, 0, 1). 0, 0 es girar.
  function handle(e, hx, hy) {
    e.preventDefault();
    e.stopPropagation();
    const it = sel, el = elOf(it), s = clone(it), sh = heightOf(it), a = (it.rot || 0) * Math.PI / 180;
    const cos = Math.cos(a), sin = Math.sin(a), cx = s.x + s.w / 2, cy = s.y + sh / 2;
    const text = it.type === 'text', corner = hx && hy, lines = magnets(it), reach = 7 / scale;
    const local = ([px, py]) => [cos * (px - cx) + sin * (py - cy), -sin * (px - cx) + cos * (py - cy)];
    // Distancia entre el dedo y el borde, para que nada salte al empezar
    const [gx, gy] = local(point(e)), dx = gx - hx * s.w / 2, dy = gy - hy * sh / 2;
    mark();
    track(e, ev => {
      if (!hx && !hy) {
        const [px, py] = point(ev);
        let d = Math.atan2(py - cy, px - cx) * 180 / Math.PI + 90;
        const near = Math.round(d / 45) * 45;
        if (Math.abs(d - near) < 4) d = near;
        it.rot = Math.round(d * 10) / 10 % 360;
        return reframeBox(it);
      }
      const [lx, ly] = local(point(ev));
      let nw = hx ? Math.max(24, hx * (lx - dx) + s.w / 2) : s.w;
      let nh = hy ? Math.max(24, hy * (ly - dy) + sh / 2) : sh;
      // En las esquinas se mantiene la proporción; con Shift se estira libre
      let k = corner && (text || !ev.shiftKey) ? Math.max(text ? 8 / s.size : 24 / Math.min(s.w, sh), (nw * s.w + nh * sh) / (s.w * s.w + sh * sh)) : 0;
      if (k) { nw = s.w * k; nh = sh * k; }
      let mx = null, my = null;
      if (!s.rot && !ev.altKey) {
        const fx = cx - hx * s.w / 2, fy = cy - hy * sh / 2;
        mx = hx ? closest(lines.x, fx + hx * nw, reach) : null;
        if (mx !== null && (mx - fx) * hx < 24) mx = null;
        if (mx !== null) { nw = (mx - fx) * hx; if (k) { k = nw / s.w; nh = sh * k; } }
        my = hy && !text && !(k && mx !== null) ? closest(lines.y, fy + hy * nh, reach) : null;
        if (my !== null && (my - fy) * hy < 24) my = null;
        if (my !== null) { nh = (my - fy) * hy; if (k) { k = nh / sh; nw = s.w * k; } }
      }
      it.w = nw;
      if (!text) { it.h = nh; it.crop = k || ev.shiftKey ? s.crop : reframe(s, nw, nh, hx, hy); }
      else if (k) { it.size = Math.round(s.size * k * 10) / 10; styleText(el.firstChild, it); }
      place(el, it);
      const rh = heightOf(it), ox = hx * (nw - s.w) / 2, oy = (text && !hy ? 1 : hy) * (rh - sh) / 2;
      it.x = cx + cos * ox - sin * oy - nw / 2;
      it.y = cy + sin * ox + cos * oy - rh / 2;
      reframeBox(it);
      guides(mx, my);
    }, () => { guides(); frame(); tools(); changed(); });
  }

  let was = null, moved = false;
  if (can) {
    stage.addEventListener('pointerdown', e => {
      const el = e.target.closest('.item'), grow = e.shiftKey && (e.button === 0 || e.button === 2);
      moved = false;
      was = sel;
      if (!el || (e.button && !grow) || e.target.closest('.play')) return;
      const it = page.items.find(i => i.id === el.dataset.id);
      if (typing === it) return;
      // Con el dedo, primero se toca para elegir; así deslizar no mueve nada por accidente
      if (e.pointerType !== 'mouse' && sel !== it) return;
      if (sel !== it) select(it);
      const [x0, y0] = point(e), s = clone(it), sh = heightOf(it), lines = magnets(it);
      track(e, ev => {
        const [x, y] = point(ev);
        if (!moved && Math.hypot(x - x0, y - y0) * scale < 5) return;
        if (!moved) { moved = true; mark(); }
        if (grow) {
          // Shift + arrastrar (cualquier botón): crece hacia la derecha, se achica hacia la izquierda
          const k = Math.max(it.type === 'text' ? 8 / s.size : 24 / Math.min(s.w, sh), Math.exp((x - x0) * scale / 250));
          it.w = s.w * k;
          if (it.type === 'text') { it.size = Math.round(s.size * k * 10) / 10; styleText(el.firstChild, it); } else it.h = s.h * k;
          place(el, it);
          it.x = s.x + (s.w - it.w) / 2;
          it.y = s.y + (sh - heightOf(it)) / 2;
          return reframeBox(it);
        }
        it.x = clamp(s.x + x - x0, 30 - it.w, W - 30);
        it.y = clamp(s.y + y - y0, 30 - sh, H - 30);
        let mx = null, my = null;
        if (!ev.altKey) {
          const parts = upright(it) ? [0, .5, 1] : [.5], reach = 7 / scale;
          for (const p of parts) if (mx === null && (mx = closest(lines.x, it.x + it.w * p, reach)) !== null) it.x = mx - it.w * p;
          for (const p of parts) if (my === null && (my = closest(lines.y, it.y + sh * p, reach)) !== null) it.y = my - sh * p;
        }
        reframeBox(it);
        guides(mx, my);
      }, () => { guides(); if (moved) { tools(); changed(); } });
    });
    stage.addEventListener('contextmenu', e => { if (e.target.closest('.item') && (e.shiftKey || moved)) e.preventDefault(); });
    stage.addEventListener('click', e => {
      if (moved || e.target.closest('.hand, .play')) return;
      const el = e.target.closest('.item');
      const it = el && page.items.find(i => i.id === el.dataset.id);
      if (it && it === typing) return;
      if (it && it.type === 'text' && was === it) return startTyping(it);
      if (it !== sel) select(it || null);
    });
  }

  /* Recortar y llenar la hoja */
  function fillPage() {
    mark();
    sel.crop = cover(sel, W, H);
    Object.assign(sel, { x: 0, y: 0, w: W, h: H, rot: 0 });
    reframeBox(sel);
    changed();
  }
  async function cropSel() {
    const it = sel, m = await mediaURL(it.media);
    if (!m) return toast('Archivo no disponible.');
    const c = it.crop || FULL, fw = it.w / c.w, fh = it.h / c.h;
    const k = Math.min(Math.min(innerWidth - 84, 700) / fw, Math.max(160, innerHeight * .86 - 260) / fh), CW = fw * k, CH = fh * k;
    let r = { x: c.x * CW, y: c.y * CH, w: c.w * CW, h: c.h * CH }, ratio = 0;
    const box = h('div', { class: 'cropbox' });
    const area = h('div', { class: 'cropper', style: `width:${CW}px;height:${CH}px` },
      m.video ? h('video', { src: m.url + '#t=0.1', muted: true, playsInline: true }) : h('img', { src: m.url, alt: '', draggable: false }), box);
    const show = () => { for (const [p, v] of [['left', r.x], ['top', r.y], ['width', r.w], ['height', r.h]]) box.style[p] = v + 'px'; };
    const drag = (e, fn) => {
      e.preventDefault(); e.stopPropagation();
      const s = { ...r };
      track(e, ev => { fn(s, ev.clientX - e.clientX, ev.clientY - e.clientY); show(); });
    };
    box.onpointerdown = e => drag(e, (s, dx, dy) => { r.x = clamp(s.x + dx, 0, CW - s.w); r.y = clamp(s.y + dy, 0, CH - s.h); });
    for (const hx of [-1, 0, 1]) for (const hy of [-1, 0, 1]) if (hx || hy) box.append(h('div', {
      class: 'hand', style: `left:${(hx + 1) * 50}%;top:${(hy + 1) * 50}%;cursor:${cursor(hx, hy)}`,
      onpointerdown: e => drag(e, (s, dx, dy) => {
        // Punto que queda quieto y espacio disponible desde él
        const axis = (p, size, dir, max) => dir > 0 ? [p, max - p] : dir < 0 ? [p + size, p + size] : [p + size / 2, 2 * Math.min(p + size / 2, max - p - size / 2)];
        const [ax, maxW] = axis(s.x, s.w, hx, CW), [ay, maxH] = axis(s.y, s.h, hy, CH);
        let w = Math.max(24, s.w + hx * dx), hh = Math.max(24, s.h + hy * dy);
        if (ratio) {
          if (hx && hy) w = Math.max(w, hh * ratio); else if (!hx) w = hh * ratio;
          w = Math.min(w, maxW, maxH * ratio);
          hh = w / ratio;
        } else { w = Math.min(w, maxW); hh = Math.min(hh, maxH); }
        r = { w, h: hh, x: ax - w * (1 - hx) / 2, y: ay - hh * (1 - hy) / 2 };
      }),
    }));
    show();
    const setRatio = v => {
      ratio = v;
      if (!v) return;
      const w = Math.min(CW, CH * v), hh = w / v;
      r = { w, h: hh, x: clamp(r.x + (r.w - w) / 2, 0, CW - w), y: clamp(r.y + (r.h - hh) / 2, 0, CH - hh) };
      show();
    };
    const shapes = h('select', { 'aria-label': 'Forma del recorte', onchange: e => setRatio(+e.target.value) },
      [['Forma libre', 0], ['Cuadrada', 1], ['A4 vertical', 210 / 297], ['A4 horizontal', 297 / 210]].map(([t, v]) => h('option', { value: v }, t)));
    const whole = btn('undo', 'Ver entera', () => { ratio = 0; shapes.value = 0; r = { x: 0, y: 0, w: CW, h: CH }; show(); }, { class: 'line' });
    if (!await modal('Recortar', [area, h('div', { class: 'croptools' }, shapes, whole)], { ok: 'Recortar', wide: true })) return;
    mark();
    const n = { x: r.x / CW, y: r.y / CH, w: r.w / CW, h: r.h / CH }, a = (it.rot || 0) * Math.PI / 180;
    // Lo que queda visible no se mueve de su sitio en la hoja
    const ox = (n.x + n.w / 2 - c.x - c.w / 2) * fw, oy = (n.y + n.h / 2 - c.y - c.h / 2) * fh;
    const cx = it.x + it.w / 2 + Math.cos(a) * ox - Math.sin(a) * oy, cy = it.y + it.h / 2 + Math.sin(a) * ox + Math.cos(a) * oy;
    Object.assign(it, { crop: n, w: n.w * fw, h: n.h * fh, x: cx - n.w * fw / 2, y: cy - n.h * fh / 2 });
    redraw(); changed();
  }

  /* Escribir */
  let zoomBack = 0; // en celular se acerca para escribir y luego vuelve
  function startTyping(it, isNew) {
    select(it);
    if (!isNew) mark();
    typing = it;
    const t = elOf(it).firstChild;
    elOf(it).classList.add('typing');
    t.contentEditable = 'plaintext-only';
    t.oninput = () => { it.text = t.innerText.replace(/\n$/, ''); frame(); changed(); };
    t.onblur = () => stopTyping();
    if (it.size * scale < 15) { zoomBack = scale; zoom(16 / it.size); }
    frame();
    t.focus({ preventScroll: true });
    getSelection().selectAllChildren(t);
    getSelection().collapseToEnd();
    t.scrollIntoView({ block: 'center', inline: 'nearest' });
  }
  function stopTyping() {
    if (!typing) return;
    const it = typing, el = elOf(it);
    typing = null;
    if (el) {
      const t = el.firstChild;
      t.onblur = t.oninput = null;
      t.contentEditable = 'false';
      el.classList.remove('typing');
    }
    if (!it.text.trim()) {
      page.items = page.items.filter(i => i !== it);
      el?.remove();
      if (sel === it) sel = null;
      changed();
    }
    if (zoomBack) { zoom(zoomBack); zoomBack = 0; }
    frame();
    tools();
  }

  /* Añadir cosas */
  const visibleCenter = () => {
    const r = stage.getBoundingClientRect(), b = holder.getBoundingClientRect();
    const mid = (a1, a2, b1, b2) => (Math.max(a1, b1) + Math.min(a2, b2)) / 2;
    return [(mid(r.left, r.right, b.left, b.right) - b.left) / scale, (mid(r.top, r.bottom, b.top, b.bottom) - b.top) / scale];
  };
  function insert(it) {
    page.items.push(it);
    sheet.append(drawItem(it, true));
    select(it);
    changed();
  }
  function addText(text = '') {
    stopTyping();
    const [cx, cy] = visibleCenter(), w = Math.min(460, W * .7);
    const prev = page.items.findLast(i => i.type === 'text');
    const look = prev || { font: 'Nunito', size: 32, color: '#17272f', align: 'left', bold: false, italic: false };
    const it = { id: uid(), type: 'text', text, x: cx - w / 2, y: cy - 30, w, rot: 0, font: look.font, size: look.size, color: look.color, align: look.align, bold: look.bold, italic: look.italic };
    mark();
    insert(it);
    if (!text) startTyping(it, true);
  }
  async function addFiles(files) {
    files = files.filter(f => /^(image|video)\//.test(f.type));
    if (files.length) toast('Añadiendo…');
    for (const [i, f] of files.entries()) {
      try {
        const m = await addMedia(f);
        if (leave !== close) return; // ya se salió de esta página
        const k = Math.min(1, W * .7 / m.w, H * .6 / m.h), [cx, cy] = visibleCenter();
        mark();
        insert({ id: uid(), type: 'media', media: m.id, w: m.w * k, h: m.h * k, x: cx - m.w * k / 2 + i * 24, y: cy - m.h * k / 2 + i * 24, rot: 0, loop: false });
        if (i === files.length - 1) toast('Listo.');
      } catch (e) { fail(e); }
    }
  }
  function background() {
    const color = h('input', { type: 'color', value: page.bg.color });
    modal('Fondo de la página', close => [
      h('label', {}, 'Color', color),
      h('div', { class: 'list' },
        btn('photo', 'Usar una imagen', async () => {
          close(false);
          const [f] = await pickFiles('image/*');
          if (!f) return;
          const m = await addMedia(f);
          mark();
          page.bg = { ...page.bg, media: m.id };
          redraw(); changed();
        }),
        page.bg.media && btn('undo', 'Quitar la imagen de fondo', () => { close(false); mark(); page.bg = { ...page.bg, media: null }; redraw(); changed(); })),
    ], { ok: 'Usar color' }).then(ok => { if (ok) { mark(); page.bg = { ...page.bg, color: color.value }; redraw(); changed(); } });
  }
  function removeSel() {
    if (!sel) return;
    const it = sel;
    select(null);
    mark();
    page.items = page.items.filter(i => i !== it);
    page.removed = [...page.removed, { item: { ...it, h: it.h || heightOf(it) }, at: Date.now() }];
    elOf(it)?.remove();
    changed();
    toast('Guardado en el baúl.');
  }
  function duplicate() {
    const it = { ...clone(sel), id: uid() };
    it.x += 24; it.y += 24;
    mark();
    insert(it);
  }
  function layer(top) {
    const it = sel;
    mark();
    page.items = page.items.filter(i => i !== it);
    top ? page.items.push(it) : page.items.unshift(it);
    redraw(); changed();
  }

  /* Barra de abajo */
  function tools() {
    if (!can) {
      foot.replaceChildren(btn('text', 'Añadir nota', addNote), h('div', { class: 'sep' }), ...zoomTools());
      return;
    }
    if (!sel) {
      foot.replaceChildren(
        btn('text', 'Texto', () => addText()),
        btn('photo', 'Foto o video', async () => addFiles(await pickFiles('image/*,video/*', true))),
        btn('paint', 'Fondo', background),
        btn('undo', 'Deshacer', doUndo, { iconOnly: true }), ...zoomTools());
      return;
    }
    const it = sel;
    const set = (key, patch) => { mark(key); Object.assign(it, patch); styleText(elOf(it).firstChild, it); frame(); changed(); };
    const parts = [];
    if (it.type === 'text') {
      const font = h('select', { 'aria-label': 'Tipo de letra', onchange: e => { set('font', { font: e.target.value }); document.fonts.ready.then(frame); } },
        FONTS.map(f => h('option', { value: f, selected: f === it.font, style: `font-family:"${f}"` }, f)));
      const num = h('span', { class: 'num' }, String(Math.round(it.size)));
      const size = d => { set('size', { size: clamp(Math.round(it.size) + d, 8, 400) }); num.textContent = it.size; };
      const flag = (label, key, st) => {
        const b = h('button', { type: 'button', class: it[key] ? 'on' : '', 'aria-label': label, title: label, 'aria-pressed': String(!!it[key]), style: st,
          onclick: () => { set(key, { [key]: !it[key] }); b.classList.toggle('on', it[key]); b.setAttribute('aria-pressed', it[key]); } }, label[0]);
        return b;
      };
      const next = { left: 'center', center: 'right', right: 'left' };
      const al = btn(it.align, 'Alineación', () => { set('align', { align: next[it.align] }); al.replaceChildren(icon(it.align)); }, { iconOnly: true });
      parts.push(font, btn('zoomout', 'Letra más pequeña', () => size(-2), { iconOnly: true }), num, btn('zoomin', 'Letra más grande', () => size(2), { iconOnly: true }),
        h('label', { class: 'color', title: 'Color de letra' }, h('input', { type: 'color', value: it.color, 'aria-label': 'Color de letra', oninput: e => set('color', { color: e.target.value }) })),
        flag('Negrita', 'bold'), flag('Cursiva', 'italic', 'font-style:italic'), al);
    } else {
      mediaURL(it.media).then(m => {
        if (!m?.video || sel !== it) return;
        foot.prepend(btn('play', 'Repetir como GIF', () => { mark(); it.loop = !it.loop; redraw(); changed(); }, { class: it.loop ? 'on' : '', pressed: String(!!it.loop) }));
      });
    }
    if (it.type !== 'text') parts.push(btn('crop', 'Recortar', cropSel), btn('fill', 'Llenar hoja', fillPage));
    foot.replaceChildren(...parts, parts.length ? h('div', { class: 'sep' }) : '',
      btn('up', 'Traer al frente', () => layer(true), { iconOnly: true }),
      btn('down', 'Enviar al fondo', () => layer(false), { iconOnly: true }),
      btn('copy', 'Duplicar', duplicate, { iconOnly: true }),
      btn('undo', 'Deshacer', doUndo, { iconOnly: true }),
      btn('chest', 'Quitar', removeSel));
    foot.scrollLeft = 0;
  }
  const zoomTools = () => [h('div', { class: 'sep hide-s' }),
    btn('zoomout', 'Alejar', () => zoomBy(1 / 1.25), { iconOnly: true, class: 'hide-s' }), btn('zoomin', 'Acercar', () => zoomBy(1.25), { iconOnly: true, class: 'hide-s' })];

  /* Sello y notas */
  async function seal() {
    select(null);
    stopTyping();
    const ok = await modal('¿Sellar esta ' + (page.cover ? 'portada' : 'página') + '?',
      h('p', {}, 'Quedará como está hoy. Después no podrás editarla ni borrarla, solo cambiarla de lugar y añadirle notas con fecha.'), { ok: 'Sellar', cancel: 'Todavía no' });
    if (!ok) return;
    await flush();
    page.sealedAt = Date.now();
    try { await saveContent(page); } catch (e) { page.sealedAt = null; throw e; }
    toast('Página sellada.');
    render();
  }
  async function addNote() {
    const t = h('textarea', { rows: 6, required: true });
    if (!await modal('Añadir nota', [h('label', {}, 'Tu nota', t), h('p', { class: 'soft small' }, 'Se guarda con la fecha de hoy y tampoco se puede cambiar.')], { ok: 'Guardar nota' }) || !t.value.trim()) return;
    page.notes = [...page.notes, { id: uid(), text: t.value.trim(), at: Date.now() }];
    await savePage(page);
    render();
  }
  if (page.notes.length) stage.append(h('div', { class: 'notes' }, page.notes.map(n => h('div', { class: 'note' }, h('time', {}, date(n.at)), n.text))));

  /* Teclado, pegar y soltar archivos */
  const step = d => { const p = order[at + d]; if (p) go('#/p/' + p.id); };
  const keys = e => {
    if ($('dialog[open]') || !$('#lock').hidden || e.target.closest?.('input, select, textarea')) return;
    if (e.key === 'Escape') { typing ? stopTyping() : select(null); return; }
    if (typing) return;
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!sel) {
      if (arrow?.[0]) step(arrow[0]);
      if (can && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); }
      return;
    }
    if (arrow) {
      e.preventDefault();
      mark('mover');
      const d = e.shiftKey ? 20 : 2;
      sel.x += arrow[0] * d; sel.y += arrow[1] * d;
      place(elOf(sel), sel); frame(); changed();
    } else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSel(); }
    else if (e.key === 'Enter' && sel.type === 'text' && !e.target.closest('button')) { e.preventDefault(); startTyping(sel); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate(); }
  };
  const paste = e => {
    if (!can || typing || $('dialog[open]') || e.target.closest?.('input, textarea')) return;
    const files = [...e.clipboardData.files], text = e.clipboardData.getData('text/plain').trim();
    if (files.length) addFiles(files); else if (text) addText(text);
  };
  addEventListener('keydown', keys);
  addEventListener('paste', paste);
  stage.addEventListener('dragover', e => e.preventDefault());
  stage.addEventListener('drop', e => { e.preventDefault(); if (can) addFiles([...e.dataTransfer.files]); });

  const close = async () => {
    stopTyping();
    ro.disconnect();
    removeEventListener('keydown', keys);
    removeEventListener('paste', paste);
    await flush();
  };
  leave = close;
  close.flush = flush;
  close.id = page.id;
  close.busy = () => !!(timer || typing || sel || $('dialog[open]'));
  close.refit = refit;
  tools();

  return h('div', { class: 'editor' },
    h('header', { class: 'bar head' },
      btn('back', 'Volver a la sección', () => go(section === MAIN ? '#/' : '#/s/' + section.id), { iconOnly: true }),
      h('div', { class: 'title' }, h('b', {}, pageName(page)), h('span', { class: 'hide-s' }, section.name + ' · '), status),
      btn('back', 'Página anterior', () => step(-1), { iconOnly: true, disabled: at <= 0 }),
      btn('next', 'Página siguiente', () => step(1), { iconOnly: true, disabled: at >= order.length - 1 }),
      can && btn('seal', 'Sellar', seal, { short: true }),
      btn('plus', 'Añadir página', () => addPage(section === MAIN ? null : section.id), { short: true, class: 'go' }),
      btn('dots', 'Más opciones', async () => { stopTyping(); await flush(); pageMenu(page); }, { iconOnly: true })),
    stage, foot);
}

/* ───────── PIN ───────── */
async function hashPin(pin, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 300000 }, key, 256);
  return [...new Uint8Array(bits)].join();
}
const pinInput = () => h('input', { type: 'password', inputMode: 'numeric', pattern: '[0-9]{4,8}', required: true, autocomplete: 'off', maxLength: 8, title: 'De 4 a 8 números' });
let pinRec = null;

async function lock() {
  if (!pinRec || !$('#lock').hidden) return;
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  document.querySelectorAll('video').forEach(v => v.pause());
  $('#app').hidden = true;
  $('#lock').hidden = false;
  await new Promise(ok => {
    const input = pinInput(), msg = h('p', { class: 'soft', role: 'alert' });
    input.setAttribute('aria-label', 'PIN');
    $('#lock').replaceChildren(h('form', {
      onsubmit: async e => {
        e.preventDefault();
        const f = await db.get('meta', 'fails') || { id: 'fails', n: 0, until: 0 };
        const wait = Math.ceil((f.until - Date.now()) / 1000);
        if (wait > 0) { msg.textContent = `Espera ${wait} segundos.`; return; }
        if (await hashPin(input.value, pinRec.salt) === pinRec.hash) {
          await db.put('meta', { id: 'fails', n: 0, until: 0 });
          $('#lock').hidden = true;
          $('#app').hidden = false;
          return ok();
        }
        f.n++;
        if (f.n % 5 === 0) f.until = Date.now() + 30000 * (f.n / 5);
        await db.put('meta', f);
        input.value = '';
        msg.textContent = 'Ese no es el PIN.';
      },
    }, h('h1', {}, 'El viaje de Diego'), input, h('button', { class: 'go' }, 'Abrir'), msg));
    input.focus();
  });
}
async function changePin() {
  if (pinRec) {
    const old = pinInput();
    if (!await modal('PIN actual', h('label', {}, 'Escribe tu PIN actual', old), { ok: 'Seguir' })) return;
    if (await hashPin(old.value, pinRec.salt) !== pinRec.hash) return toast('Ese no es el PIN.');
  }
  const a = pinInput(), b = pinInput();
  if (!await modal('Nuevo PIN', [h('label', {}, 'De 4 a 8 números', a), h('label', {}, 'Repítelo', b),
    h('p', { class: 'soft small' }, 'Guárdalo bien: si lo olvidas, este dispositivo no podrá abrir el cuaderno.')], { ok: 'Guardar PIN' })) return;
  if (a.value !== b.value) return toast('Los dos PIN no coinciden. No se cambió nada.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  pinRec = { id: 'pin', salt, hash: await hashPin(a.value, salt) };
  await db.put('meta', pinRec);
  toast('PIN guardado.');
}

/* ───────── Copias ───────── */
async function exportAll() {
  toast('Preparando la copia…');
  let missing = 0;
  for (const f of remoteMedia.values()) if (!await ensureMedia(f.appProperties.id)) missing++;
  const media = await db.all('media');
  const file = m => `fotos y videos/${m.id}.${(m.type.split('/')[1] || 'bin').replace(/[^a-z0-9].*/i, '')}`;
  const data = { app: 'el-viaje-de-diego', version: 1, sections: await db.all('sections'), pages: await db.all('pages'),
    media: media.map(m => ({ id: m.id, type: m.type, name: m.name, created: m.created, file: file(m) })) };
  const blob = await zip([{ name: 'cuaderno.json', blob: new Blob([JSON.stringify(data, null, 1)]) }, ...media.map(m => ({ name: file(m), blob: m.blob }))]);
  const url = URL.createObjectURL(blob);
  h('a', { href: url, download: `El viaje de Diego ${new Date().toLocaleDateString('sv')}.zip` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  toast(missing ? `Copia lista, pero faltan ${missing} archivos que solo están en Drive.` : 'Copia lista en tus descargas.');
}
// Recuperar une la copia con lo que ya hay; nunca borra.
async function importFile(f) {
  const files = await unzip(f);
  const data = JSON.parse(await files.get('cuaderno.json')?.text() || '{}');
  if (data.app !== 'el-viaje-de-diego') throw new Error('Ese archivo no es una copia del cuaderno.');
  toast('Recuperando…');
  for (const m of data.media) {
    if (await db.get('media', m.id)) continue;
    const src = files.get(m.file);
    if (!src) continue;
    const blob = new Blob([await src.arrayBuffer()], { type: m.type });
    let view = null;
    if (m.type.startsWith('image/')) {
      const bmp = await createImageBitmap(blob).catch(() => null);
      if (bmp) { view = await lightView(blob, bmp); bmp.close(); }
    }
    await db.put('media', { id: m.id, type: m.type, name: m.name, created: m.created, blob, view });
    urls.delete(m.id);
  }
  for (const s of data.sections) {
    const old = await db.get('sections', s.id);
    if (!old || (s.updated || 0) > (old.updated || 0)) await db.put('sections', s);
  }
  for (const p of data.pages) await db.put('pages', db.mergePage(await db.get('pages', p.id), p));
  await load();
  toast('Copia recuperada.');
  go('#/');
}
async function settings() {
  const est = await navigator.storage?.estimate?.();
  menu('Ajustes', [
    [pinRec ? 'Cambiar PIN' : 'Poner PIN', changePin, 'seal'],
    pinRec && ['Bloquear ahora', lock, 'seal'],
    drive.isOn() && ['Desconectar Drive', disconnectDrive, 'cloud'],
    ['Guardar una copia completa', () => exportAll().catch(fail), 'down'],
    ['Recuperar desde una copia', async () => { const [f] = await pickFiles('.zip,application/zip'); if (f) importFile(f).catch(fail); }, 'up'],
  ]).then(() => {});
  if (est) $('dialog[open] .list')?.after(h('p', { class: 'soft small' }, `Ocupa ${(est.usage / 1048576).toFixed(est.usage < 1e7 ? 1 : 0)} MB en este dispositivo.`));
}

/* ───────── Sincronizar con Drive ───────── */
const SYNC = {
  off: ['Conectar Drive', 'line'], login: ['Sincronizar', 'go'], busy: ['Sincronizando…', ''], ok: ['Sincronizado', ''],
  offline: ['Sin internet', ''], error: ['Reintentar', 'line'],
};
let syncState = 'off', syncing = false, syncTimer = 0, frozen = false, remoteMedia = new Map();
function syncBtn() {
  const [label, cls] = SYNC[syncState];
  const b = btn('cloud', label, syncTap, { short: true, class: cls + ' sync' });
  b.title = label;
  return b;
}
function setSync(s) {
  syncState = s;
  document.querySelectorAll('button.sync').forEach(b => b.replaceWith(syncBtn()));
}
async function syncTap() {
  if (syncState === 'off') {
    if (!await modal('Conectar Google Drive', [
      h('p', {}, 'Tu cuaderno se guardará en una carpeta de tu Drive y se verá igual en todos tus dispositivos.'),
      h('p', { class: 'soft small' }, 'La app solo puede ver los archivos que ella misma crea. Los videos ocupan espacio de tu Drive.')], { ok: 'Conectar' })) return;
    return drive.login(false);
  }
  if (syncState === 'login') { await leave?.flush(); return drive.login(false); }
  sync();
}
function scheduleSync(ms = 6000) {
  if (!drive.isOn() || frozen) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, ms);
}
async function sync() {
  if (!drive.isOn() || frozen) return;
  if (syncing) return scheduleSync();
  if (!navigator.onLine) return setSync('offline');
  if (!drive.ready()) return setSync('login');
  syncing = true;
  setSync('busy');
  try {
    await drive.rememberAccount();
    const base = (await db.get('meta', 'syncBase'))?.base || {};
    const r = await syncOnce({ S, db, drive, base, isBusy: id => leave?.id === id && leave.busy() });
    remoteMedia = r.media;
    const showing = leave ? r.changed.has(leave.id) : r.changed.size > 0;
    if (showing && !$('dialog[open]') && !$('.card.drag')) render();
    setSync('ok');
    if (r.again) scheduleSync(15000);
    // Las fotos se bajan de una vez para verlas sin internet; los videos, al abrir su página
    for (const f of r.media.values()) if (!f.mimeType.startsWith('video/') && !frozen) await ensureMedia(f.appProperties.id);
  } catch (e) {
    console.error(e);
    if (e instanceof drive.NeedLogin) setSync('login');
    else if (e instanceof TypeError || !navigator.onLine) setSync('offline');
    else { setSync('error'); toast(e.message); }
  } finally { syncing = false; }
}
// Busca un archivo aquí y, si falta, en Drive
const fetching = new Map();
async function ensureMedia(id) {
  const here = await db.get('media', id);
  if (here || !drive.ready()) return here;
  if (!fetching.has(id)) fetching.set(id, (async () => {
    const f = remoteMedia.get(id);
    if (!f) return null;
    const blob = new Blob([await drive.getBlob(f)], { type: f.mimeType });
    let view = null;
    if (f.mimeType.startsWith('image/')) {
      const bmp = await createImageBitmap(blob).catch(() => null);
      if (bmp) { view = await lightView(blob, bmp); bmp.close(); }
    }
    const rec = { id, blob, view, type: f.mimeType, name: f.name, created: Date.now() };
    await db.put('media', rec);
    return rec;
  })().catch(e => { console.error(e); return null; }).finally(() => fetching.delete(id)));
  return fetching.get(id);
}
async function disconnectDrive() {
  if (!await modal('¿Desconectar Drive?', h('p', {}, 'Tus páginas se quedan en este dispositivo y en tu Drive, pero dejarán de sincronizarse aquí.'), { ok: 'Desconectar' })) return;
  drive.disconnect();
  await db.del('meta', 'syncBase');
  setSync('off');
}
// Una sola ventana a la vez, para que dos abiertas no se pisen los cambios
const windows = new BroadcastChannel('el-viaje-de-diego');
windows.onmessage = async () => {
  if (frozen) return;
  await leave?.flush();
  frozen = true;
  clearTimeout(syncTimer);
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  document.querySelectorAll('video').forEach(v => v.pause());
  $('#app').hidden = true;
  $('#lock').hidden = false;
  $('#lock').replaceChildren(h('form', { onsubmit: e => { e.preventDefault(); location.reload(); } },
    h('h1', {}, 'El viaje de Diego'), h('p', { class: 'soft' }, 'El cuaderno está abierto en otra ventana.'), h('button', { class: 'go' }, 'Usarlo aquí')));
};
addEventListener('online', () => scheduleSync(500));
addEventListener('offline', () => drive.isOn() && setSync('offline'));
setInterval(() => { if (!document.hidden && syncState === 'ok') sync(); }, 90000);

/* ───────── Arranque ───────── */
async function load() {
  S.sections = new Map((await db.all('sections')).map(s => [s.id, s]));
  S.pages = new Map((await db.all('pages')).map(p => [p.id, p]));
  if (!S.pages.has('main-cover')) {
    // updated: 0 para que una portada vacia nunca reemplace a la tuya al sincronizar
    const p = { ...blankPage('main', 'v', true), id: 'main-cover', order: 0, created: 0, updated: 0 };
    S.pages.set(p.id, p);
    await db.put('pages', p);
  }
  S.returned = (await db.get('meta', 'returned'))?.list || [];
}
let lastHash = null;
let rendering = Promise.resolve();
function render() {
  rendering = rendering.then(async () => {
    const l = leave, y = scrollY;
    leave = null;
    await l?.();
    seen.disconnect();
    sized.disconnect();
    const [, kind, id] = location.hash.split('/');
    const page = kind === 'p' && S.pages.get(id), section = page ? sectionOf(page) : S.sections.get(id);
    let view;
    if (page && !page.trashedAt && section && !section.trashedAt) view = pageView(page);
    else if (kind === 's' && section && !section.trashedAt && coverOf(section.id)) view = sectionView(section);
    else if (kind === 'baul') view = chest();
    else view = home();
    $('#app').replaceChildren(view);
    leave?.refit();
    scrollTo(0, lastHash === location.hash ? y : 0);
    lastHash = location.hash;
  }).catch(fail);
  return rendering;
}
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); Promise.resolve(leave?.flush()).then(() => scheduleSync(0)); }
  else { if (Date.now() - hiddenAt > 3 * 60000 && !frozen) lock(); scheduleSync(300); }
});
addEventListener('pagehide', () => leave?.flush());

(async () => {
  const back = drive.finishLogin();
  if (!back && await drive.canRenew()) return drive.login(true); // sale a Google y vuelve solo
  windows.postMessage('abierto');
  await load();
  if (drive.isOn()) syncState = drive.ready() ? 'busy' : navigator.onLine ? 'login' : 'offline';
  if (back === 'scope') toast('Faltó marcar el permiso de Drive. Vuelve a conectar.');
  else if (back === 'access_denied') toast('No se conectó Drive.');
  pinRec = await db.get('meta', 'pin');
  await lock();
  addEventListener('hashchange', render);
  await render();
  scheduleSync(0);
  navigator.storage?.persist?.();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
})().catch(fail);
