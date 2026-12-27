// Conexión con Google Drive. El permiso drive.file solo deja ver los archivos que crea esta app.
// El identificador es público por diseño: solo funciona desde las direcciones autorizadas.
const CLIENT_ID = '356389739419-a5dnih6h5mv2d1m693jk2d3vd865gudr.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3/files', UP = 'https://www.googleapis.com/upload/drive/v3/files';
const FIELDS = 'id,name,mimeType,md5Checksum,createdTime,appProperties';

const read = () => JSON.parse(localStorage.getItem('drive') || '{}');
const save = patch => localStorage.setItem('drive', JSON.stringify({ ...read(), ...patch }));
export class NeedLogin extends Error {}

export const isOn = () => !!read().on;
export const ready = () => { const d = read(); return !!d.token && d.exp > Date.now() + 60000; };
export const disconnect = () => localStorage.removeItem('drive');

/* ── Entrar ── */
export function login(silent) {
  const d = read(), state = crypto.randomUUID();
  save({ state, back: location.hash, tried: silent ? Date.now() : d.tried });
  const q = new URLSearchParams({
    client_id: CLIENT_ID, redirect_uri: new URL('./', location.href.split('#')[0]).href,
    response_type: 'token', scope: SCOPE, state,
  });
  if (silent) q.set('prompt', 'none');
  if (d.hint) q.set('login_hint', d.hint);
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + q);
}
// Al volver de Google. Devuelve 'ok', un error, o null si no veníamos de allí.
export function finishLogin() {
  const q = new URLSearchParams(location.hash.slice(1)), d = read();
  if (!q.has('state') || !(q.has('access_token') || q.has('error'))) return null;
  history.replaceState(null, '', location.pathname + (d.back || '#/'));
  if (q.get('state') !== d.state) return 'state';
  save({ state: null });
  if (q.has('error')) return q.get('error');
  if (!(q.get('scope') || '').split(' ').includes(SCOPE)) return 'scope';
  save({ on: true, token: q.get('access_token'), exp: Date.now() + Number(q.get('expires_in')) * 1000, tried: 0 });
  return 'ok';
}
// Renovar el permiso al abrir, sin preguntar. Solo si hay internet de verdad y no se intentó hace poco:
// un fallo de Google nunca debe impedir abrir el cuaderno.
export async function canRenew() {
  if (!isOn() || ready() || !navigator.onLine || Date.now() - (read().tried || 0) < 600000) return false;
  try {
    await fetch('https://www.googleapis.com/generate_204', { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(3000) });
    return true;
  } catch { return false; }
}

/* ── Archivos ── */
async function req(url, opt = {}, tries = 4) {
  for (let i = 0; ; i++) {
    if (!ready()) throw new NeedLogin();
    const r = await fetch(url, { ...opt, headers: { ...opt.headers, Authorization: 'Bearer ' + read().token } });
    if (r.ok) return r;
    if (r.status === 401) { save({ token: null }); throw new NeedLogin(); }
    const body = await r.text();
    if (/storageQuotaExceeded/.test(body)) throw new Error('Tu Google Drive está lleno.');
    const again = r.status === 429 || r.status >= 500 || /rateLimitExceeded/i.test(body);
    if (!again || i >= tries - 1) throw new Error('Google Drive respondió con un error (' + r.status + ').');
    await new Promise(ok => setTimeout(ok, 600 * 2 ** i + Math.random() * 400));
  }
}
const find = async q => {
  const out = [];
  let pageToken;
  do {
    const p = new URLSearchParams({ q: q + ' and trashed=false', pageSize: 1000, orderBy: 'createdTime', fields: `nextPageToken,files(${FIELDS})` });
    if (pageToken) p.set('pageToken', pageToken);
    const r = await (await req(API + '?' + p)).json();
    out.push(...r.files);
    pageToken = r.nextPageToken;
  } while (pageToken);
  return out;
};
const has = (k, v) => `appProperties has { key='${k}' and value='${v}' }`;
export const list = () => find(has('app', 'viaje'));

let folder = null;
async function getFolder() {
  if (folder) return folder;
  const [f] = await find(has('viaje', 'carpeta'));
  folder = f?.id || (await (await req(API + '?fields=id', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'El viaje de Diego', mimeType: 'application/vnd.google-apps.folder', appProperties: { viaje: 'carpeta' } }),
  })).json()).id;
  return folder;
}
export async function putJSON(file, kind, obj) {
  const meta = file ? {} : {
    name: `${kind}-${obj.id}.json`, mimeType: 'application/json', parents: [await getFolder()], appProperties: { app: 'viaje', kind, id: obj.id },
  };
  const b = 'viaje' + crypto.randomUUID();
  const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(obj)}\r\n--${b}--`]);
  const r = await req(`${UP}${file ? '/' + file.id : ''}?uploadType=multipart&fields=id,md5Checksum`, {
    method: file ? 'PATCH' : 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body,
  });
  return (await r.json()).md5Checksum;
}
export async function putMedia(rec) {
  const type = rec.type || 'application/octet-stream';
  const start = await req(`${UP}?uploadType=resumable&fields=${FIELDS}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Type': type },
    body: JSON.stringify({ name: rec.name || rec.id, mimeType: type, parents: [await getFolder()], appProperties: { app: 'viaje', kind: 'media', id: rec.id } }),
  });
  return (await req(start.headers.get('Location'), { method: 'PUT', body: rec.blob }, 1)).json();
}
export const getJSON = async f => (await req(`${API}/${f.id}?alt=media`)).json();
export const getBlob = async f => (await req(`${API}/${f.id}?alt=media`)).blob();
export const trash = f => req(`${API}/${f.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"trashed":true}' });
export async function rememberAccount() {
  if (read().hint) return;
  const r = await (await req('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)')).json();
  save({ hint: r.user.emailAddress });
}
