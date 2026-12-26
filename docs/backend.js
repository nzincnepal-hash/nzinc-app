import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const configured = Boolean(SUPABASE_URL && SUPABASE_KEY);
const store = {
  get: (k) => JSON.parse(localStorage.getItem(k) || 'null'),
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
// The sample sign-in for app store reviewers works on made-up information inside the phone. See demo.js.
const demo = () => store.get('session')?.demo;
export const signedIn = () => Boolean(store.get('session'));
export function forget() {
  localStorage.removeItem('session');
  localStorage.removeItem('links');
}

export class SignedOut extends Error {}

const MESSAGES = {
  invalid_credentials: 'Wrong ID or password.',
  over_request_rate_limit: 'Too many tries. Wait a few minutes, then try again.',
  23502: 'Fill in all the required fields.',
  23503: 'That links to something that no longer exists.',
  23514: 'One of the fields is empty, too long or not allowed.',
  42501: 'You do not have access to do this.',
};
async function send(method, path, body, headers = {}) {
  let res;
  try {
    res = await fetch(SUPABASE_URL + path, {
      method, headers: { apikey: SUPABASE_KEY, ...(body instanceof Blob ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body instanceof Blob || body === undefined ? body : JSON.stringify(body),
    });
  } catch {
    throw new Error('No connection. Check your internet and try again.');
  }
  const data = await res.json().catch(() => null);
  if (res.ok) return data;
  const error = new (res.status === 401 ? SignedOut : Error)(MESSAGES[data?.error_code ?? data?.code] || data?.message || data?.msg || 'The server did not answer properly.');
  error.status = res.status;
  throw error;
}

async function token(grant, body) {
  const s = await send('POST', `/auth/v1/token?grant_type=${grant}`, body);
  store.set('session', { access: s.access_token, refresh: s.refresh_token, expires: Date.now() + s.expires_in * 1000 });
}
export function signIn(id, password) {
  if (id.trim().toUpperCase() === 'DEMO' && password === 'nzinc-sample') return store.set('session', { demo: true });
  const number = /(\d+)\s*$/.exec(id)?.[1];
  if (!number) throw new Error('Wrong ID or password.');
  return token('password', { email: `member-${Number(number)}@nzinc.invalid`, password });
}

let renewing;
async function call(method, path, body, headers) {
  if (!signedIn()) throw new SignedOut('Please sign in.');
  if (demo()) return (await import('./demo.js')).call(method, path, body);
  if (store.get('session').expires < Date.now() + 60e3) {
    renewing ??= token('refresh_token', { refresh_token: store.get('session').refresh }).finally(() => { renewing = null; });
    try { await renewing; } catch (e) {
      // Being offline or a server fault must not sign anyone out.
      if (e.status >= 400 && e.status < 500 && e.status !== 429) throw new SignedOut('Please sign in again.');
      throw e;
    }
  }
  return send(method, path, body, { Authorization: `Bearer ${store.get('session').access}`, ...headers });
}
export async function signOut() {
  await call('POST', '/auth/v1/logout?scope=local').catch(() => {});
  forget();
}

// Open to anyone who scans an ID card, so it needs no sign-in.
export const checkCard = (code) => send('POST', '/rest/v1/rpc/check_card', { code });
export const rpc = (name, args = {}) => call('POST', `/rest/v1/rpc/${name}`, args);
const returning = { Prefer: 'return=representation' };
export async function insert(table, row) {
  return (await call('POST', `/rest/v1/${table}?select=id`, row, returning))[0].id;
}
// The database silently skips rows a member may not touch, so an empty answer means "not allowed".
async function changeOne(method, table, id, row) {
  const changed = await call(method, `/rest/v1/${table}?id=eq.${id}&select=id`, row, returning);
  if (!changed.length) throw new Error('This no longer exists, or you do not have access to change it.');
}
export const update = (table, id, row) => changeOne('PATCH', table, id, row);
export const remove = (table, id) => changeOne('DELETE', table, id);

export async function upload(jpeg) {
  if (demo()) return URL.createObjectURL(jpeg);
  const file = `${crypto.randomUUID()}.jpg`;
  await call('POST', `/storage/v1/object/photos/${file}`, jpeg, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=31536000' });
  return file;
}
// The record is already gone by now, so a leftover file is only wasted space.
export const removeFiles = (files) => files.length && call('DELETE', '/storage/v1/object/photos', { prefixes: files }).catch((e) => console.warn('Photo files not deleted:', e.message));

// Photos are private, so each needs a signed link. Links are kept for a week: a new link would make the phone download the photo again.
const WEEK = 7 * 86400;
let links = store.get('links') || {};
export const photoUrl = (file) => links[file]?.url ?? '';
export async function signPhotos(files) {
  if (demo()) { links = Object.fromEntries(files.map((f) => [f, { url: f }])); return; }
  const soon = Date.now() + 86400e3;
  const kept = signedIn() ? store.get('links') || {} : {};
  links = Object.fromEntries(files.filter((f) => kept[f]?.expires > soon).map((f) => [f, kept[f]]));
  const missing = files.filter((f) => !links[f]);
  for (let i = 0; i < missing.length; i += 500) {
    const signed = await call('POST', '/storage/v1/object/sign/photos', { expiresIn: WEEK, paths: missing.slice(i, i + 500) });
    for (const s of signed) if (s.signedURL) links[s.path] = { url: `${SUPABASE_URL}/storage/v1${s.signedURL}`, expires: Date.now() + WEEK * 1000 };
  }
  store.set('links', links);
}
