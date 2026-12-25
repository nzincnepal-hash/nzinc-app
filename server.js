import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync, readdirSync, createReadStream } from 'node:fs';
import { writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';

const DATA = process.env.DATA_DIR || path.join(import.meta.dirname, 'data');
const PHOTOS = path.join(DATA, 'photos');
mkdirSync(PHOTOS, { recursive: true });

const db = new DatabaseSync(path.join(DATA, 'nzinc.db'));
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS org (
  id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL, full_name TEXT, about TEXT, reg_no TEXT,
  address TEXT, phone TEXT, email TEXT, website TEXT, signatory TEXT, logo TEXT);
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, position TEXT, phone TEXT, email TEXT, address TEXT,
  blood TEXT, emergency TEXT, affiliation TEXT, education TEXT, interests TEXT, bio TEXT, joined TEXT, valid_until TEXT, photo TEXT,
  admin INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id), expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, details TEXT, location TEXT, status TEXT NOT NULL DEFAULT 'Planned',
  starts TEXT, ends TEXT, lead_id INTEGER REFERENCES members(id));
CREATE TABLE IF NOT EXISTS meetings (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, at TEXT NOT NULL, place TEXT, agenda TEXT, minutes TEXT,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, due TEXT, done INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS updates (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  text TEXT NOT NULL, progress INTEGER NOT NULL, author_id INTEGER NOT NULL REFERENCES members(id), created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY, project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE, file TEXT NOT NULL,
  caption TEXT, author_id INTEGER NOT NULL REFERENCES members(id), created TEXT NOT NULL);
`);

const all = (sql, ...a) => db.prepare(sql).all(...a);
const get = (sql, ...a) => db.prepare(sql).get(...a);
const run = (sql, ...a) => db.prepare(sql).run(...a);

class Fail extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------- passwords and sessions ----------
const kdf = promisify(scrypt);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const newPassword = () => randomBytes(8).toString('hex');
async function hashPassword(pw) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await kdf(pw, salt, 32)).toString('hex')}`;
}
async function checkPassword(pw, stored) {
  const [salt, key] = stored.split(':').map((h) => Buffer.from(h, 'hex'));
  return timingSafeEqual(await kdf(pw, salt, 32), key);
}

// shortcut: counted per member ID, so a stranger can lock an ID out for 15 minutes; add per-IP limits if that is ever abused.
const failures = new Map();
async function login({ id, password }) {
  const memberId = Number(/(\d+)\s*$/.exec(String(id ?? ''))?.[1]);
  const member = Number.isSafeInteger(memberId) && get('SELECT * FROM members WHERE id = ? AND active = 1', memberId);
  if (!member) throw new Fail(401, 'Wrong ID or password.');
  let f = failures.get(memberId);
  if (!f || f.until < Date.now()) failures.set(memberId, (f = { count: 0, until: Date.now() + 15 * 60e3 }));
  // Counted before the slow hash so parallel guesses cannot slip past the limit.
  if (++f.count > 10) throw new Fail(429, 'Too many tries. Wait 15 minutes, then try again.');
  if (!(await checkPassword(String(password ?? ''), member.hash))) throw new Fail(401, 'Wrong ID or password.');
  failures.delete(memberId);
  run('DELETE FROM sessions WHERE expires < ?', Date.now());
  const token = randomBytes(32).toString('hex');
  run('INSERT INTO sessions VALUES (?, ?, ?)', sha(token), memberId, Date.now() + SESSION_SECONDS * 1000);
  return token;
}
const SESSION_SECONDS = 30 * 86400;
const tokenOf = (req) => /(?:^|;\s*)sid=([0-9a-f]{64})/.exec(req.headers.cookie || '')?.[1] ?? '';
const memberOf = (req) => get(
  'SELECT m.* FROM sessions s JOIN members m ON m.id = s.member_id WHERE s.token = ? AND s.expires > ? AND m.active = 1',
  sha(tokenOf(req)), Date.now());
function setCookie(req, res, token) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sid=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? SESSION_SECONDS : 0}${secure}`);
}

// ---------- what can be written, and by whom ----------
const STATUSES = ['Planned', 'Active', 'On hold', 'Completed'];
const isDate = (v) => /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v));
const TYPES = {
  text: (v) => typeof v === 'string' && v.length <= 10000,
  date: (v) => typeof v === 'string' && isDate(v),
  datetime: (v) => typeof v === 'string' && /T([01]\d|2[0-3]):[0-5]\d$/.test(v) && isDate(v.slice(0, -6)),
  ref: (v) => Number.isSafeInteger(v) && v > 0,
  percent: (v) => Number.isInteger(v) && v >= 0 && v <= 100,
  flag: (v) => v === 0 || v === 1,
  status: (v) => STATUSES.includes(v),
};
// '!' marks a required field.
const FIELDS = {
  projects: { title: 'text!', details: 'text', location: 'text', status: 'status!', starts: 'date', ends: 'date', lead_id: 'ref' },
  meetings: { title: 'text!', at: 'datetime!', place: 'text', agenda: 'text', minutes: 'text', project_id: 'ref' },
  tasks: { project_id: 'ref!', title: 'text!', due: 'date', done: 'flag!' },
  updates: { project_id: 'ref!', text: 'text!', progress: 'percent!' },
  photos: { caption: 'text', project_id: 'ref' },
  org: { name: 'text!', full_name: 'text', about: 'text', reg_no: 'text', address: 'text', phone: 'text', email: 'text', website: 'text', signatory: 'text' },
};
const OWN_PROFILE = { phone: 'text', email: 'text', address: 'text', blood: 'text', emergency: 'text', affiliation: 'text', education: 'text', interests: 'text', bio: 'text' };
const FULL_PROFILE = { ...OWN_PROFILE, name: 'text!', position: 'text', joined: 'date', valid_until: 'date', admin: 'flag!', active: 'flag!' };
const MEMBER_CAN_ADD = ['updates', 'photos'];
const PRIVATE = ['address', 'blood', 'emergency', 'valid_until'];

function clean(spec, body, creating) {
  const out = {};
  for (const [name, type] of Object.entries(spec)) {
    const required = type.endsWith('!');
    let v = body[name];
    if (v === undefined && !(creating && required)) continue;
    if (typeof v === 'string') v = v.trim();
    if (v === '' || v === undefined) v = null;
    if (v === null ? required : !TYPES[type.replace('!', '')](v)) throw new Fail(400, `Check the "${name.replace('_id', '').replace('_', ' ')}" field.`);
    out[name] = v;
  }
  if (!Object.keys(out).length) throw new Fail(400, 'Nothing to save.');
  return out;
}
// Column names come from the FIELDS lists above, never from the request.
function insert(table, row) {
  const k = Object.keys(row);
  return Number(run(`INSERT INTO ${table} (${k}) VALUES (${k.map(() => '?')})`, ...Object.values(row)).lastInsertRowid);
}
function update(table, id, row) {
  run(`UPDATE ${table} SET ${Object.keys(row).map((k) => `${k} = ?`)} WHERE id = ?`, ...Object.values(row), id);
}
const adminOnly = (me) => { if (!me.admin) throw new Fail(403, 'Only an admin can do this.'); };

// ---------- request bodies ----------
async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) > limit) throw new Fail(413, 'That file is too large.');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
async function readJson(req) {
  let body;
  try { body = JSON.parse(await readBody(req, 200e3)); } catch (e) { if (e instanceof Fail) throw e; }
  if (!body || typeof body !== 'object') throw new Fail(400, 'Bad request.');
  return body;
}
async function saveJpeg(req) {
  const buf = await readBody(req, 8e6);
  if (buf.length < 4 || buf.readUIntBE(0, 3) !== 0xffd8ff) throw new Fail(400, 'The photo must be a JPEG.');
  const file = `${randomBytes(16).toString('hex')}.jpg`;
  await writeFile(path.join(PHOTOS, file), buf);
  return file;
}
const removeFile = (file) => file && unlink(path.join(PHOTOS, file)).catch((e) => console.error('Could not delete photo', e.message));

// ---------- API ----------
// shortcut: the app loads everything in one response; page it once there are several thousand photos or updates.
function state(me) {
  const members = all('SELECT * FROM members ORDER BY name COLLATE NOCASE').map(({ hash, ...m }) => {
    if (!me.admin && m.id !== me.id) for (const k of PRIVATE) delete m[k];
    return m;
  });
  return {
    me: me.id, org: get('SELECT * FROM org'), members,
    projects: all('SELECT * FROM projects ORDER BY id DESC'),
    meetings: all('SELECT * FROM meetings ORDER BY at'),
    tasks: all('SELECT * FROM tasks ORDER BY due IS NULL, due, id'),
    updates: all('SELECT * FROM updates ORDER BY id DESC'),
    photos: all('SELECT * FROM photos ORDER BY id DESC'),
  };
}

async function api(req, res, url) {
  const [, , table, rawId, action] = url.pathname.split('/');
  const route = `${req.method} ${table}`;

  if (route === 'POST login') return setCookie(req, res, await login(await readJson(req)));

  const me = memberOf(req);
  if (!me) throw new Fail(401, 'Please sign in.');
  if (route === 'POST logout') {
    run('DELETE FROM sessions WHERE token = ?', sha(tokenOf(req)));
    return setCookie(req, res, '');
  }
  if (route === 'GET state') return state(me);
  if (route === 'POST password') {
    const { current, next } = await readJson(req);
    if (!(await checkPassword(String(current ?? ''), me.hash))) throw new Fail(400, 'Your current password is wrong.');
    if (typeof next !== 'string' || next.length < 8 || next.length > 200) throw new Fail(400, 'Use at least 8 characters.');
    run('UPDATE members SET hash = ? WHERE id = ?', await hashPassword(next), me.id);
    run('DELETE FROM sessions WHERE member_id = ? AND token <> ?', me.id, sha(tokenOf(req)));
    return;
  }
  if (route === 'PATCH org') {
    adminOnly(me);
    return update('org', 1, clean(FIELDS.org, await readJson(req)));
  }
  if (route === 'POST org' && rawId === 'logo') {
    adminOnly(me);
    const file = await saveJpeg(req);
    const old = get('SELECT logo FROM org').logo;
    run('UPDATE org SET logo = ?', file);
    return removeFile(old);
  }
  if (route === 'POST members' && !rawId) {
    adminOnly(me);
    const row = clean(FULL_PROFILE, { admin: 0, active: 1, ...(await readJson(req)) }, true);
    const password = newPassword();
    return { id: insert('members', { ...row, hash: await hashPassword(password) }), password };
  }
  if (route === 'POST photos') {
    const row = clean(FIELDS.photos, { caption: url.searchParams.get('caption') ?? '', project_id: Number(url.searchParams.get('project')) || null }, true);
    if (row.project_id && !get('SELECT 1 FROM projects WHERE id = ?', row.project_id)) throw new Fail(400, 'That project no longer exists.');
    return { id: insert('photos', { ...row, file: await saveJpeg(req), author_id: me.id, created: new Date().toISOString() }) };
  }

  if (!['projects', 'meetings', 'tasks', 'updates', 'photos', 'members'].includes(table)) throw new Fail(404, 'Not found.');
  if (req.method === 'POST' && !rawId) {
    if (!MEMBER_CAN_ADD.includes(table)) adminOnly(me);
    const row = clean(FIELDS[table], await readJson(req), true);
    if (table === 'updates') Object.assign(row, { author_id: me.id, created: new Date().toISOString() });
    return { id: insert(table, row) };
  }

  const id = Number(rawId);
  const row = Number.isSafeInteger(id) && get(`SELECT * FROM ${table} WHERE id = ?`, id);
  if (!row) throw new Fail(404, 'Not found.');

  if (table === 'members') {
    if (id !== me.id) adminOnly(me);
    if (req.method === 'PATCH') {
      const change = clean(me.admin ? FULL_PROFILE : OWN_PROFILE, await readJson(req));
      if (id === me.id && (change.admin === 0 || change.active === 0)) throw new Fail(400, 'You cannot remove your own admin access.');
      update('members', id, change);
      if (change.active === 0) run('DELETE FROM sessions WHERE member_id = ?', id);
      return;
    }
    if (req.method === 'POST' && action === 'photo') {
      const file = await saveJpeg(req);
      run('UPDATE members SET photo = ? WHERE id = ?', file, id);
      return removeFile(row.photo);
    }
    if (req.method === 'POST' && action === 'password') {
      adminOnly(me);
      const password = newPassword();
      run('UPDATE members SET hash = ? WHERE id = ?', await hashPassword(password), id);
      run('DELETE FROM sessions WHERE member_id = ?', id);
      failures.delete(id);
      return { id, password };
    }
    throw new Fail(404, 'Not found.');
  }

  if (row.author_id !== me.id) adminOnly(me);
  if (req.method === 'PATCH') return update(table, id, clean(FIELDS[table], await readJson(req)));
  if (req.method === 'DELETE') {
    const files = table === 'photos' ? [row] : table === 'projects' ? all('SELECT file FROM photos WHERE project_id = ?', id) : [];
    run(`DELETE FROM ${table} WHERE id = ?`, id);
    await Promise.all(files.map((p) => removeFile(p.file)));
    return;
  }
  throw new Fail(404, 'Not found.');
}

// ---------- web server ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const PUBLIC = path.join(import.meta.dirname, 'public');
const files = new Map(readdirSync(PUBLIC).map((f) => [`/${f}`, { type: MIME[path.extname(f)], body: readFileSync(path.join(PUBLIC, f)) }]));
files.set('/', files.get('/index.html'));

export const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      const result = await api(req, res, url);
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      return res.end(JSON.stringify(result ?? {}));
    }
    const photo = /^\/photos\/([0-9a-f]{32}\.jpg)$/.exec(url.pathname)?.[1];
    if (photo) {
      if (!memberOf(req)) throw new Fail(401, 'Please sign in.');
      return createReadStream(path.join(PHOTOS, photo))
        .on('error', () => res.writeHead(404).end())
        .once('open', () => res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=604800' }))
        .pipe(res);
    }
    const file = files.get(url.pathname);
    if (!file) throw new Fail(404, 'Not found.');
    res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-cache' }).end(file.body);
  } catch (e) {
    let { status, message } = e;
    if (!status && /constraint failed/i.test(message)) [status, message] = [400, 'That links to something that no longer exists.'];
    if (!status) { console.error(e); [status, message] = [500, 'Something went wrong on the server.']; }
    // Close after an oversized upload instead of reading the rest of it.
    if (status === 413) res.setHeader('Connection', 'close');
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: message }));
  }
});

if (process.argv[2] === 'reset-password') {
  const password = newPassword();
  const id = Number(process.argv[3] || 1);
  const { changes } = run('UPDATE members SET hash = ? WHERE id = ?', await hashPassword(password), id);
  console.log(changes ? `New password for member ${id}: ${password}` : `No member ${id}.`);
} else {
  if (!get('SELECT 1 FROM members')) {
    const password = process.env.ADMIN_PASSWORD || newPassword();
    insert('org', {
      id: 1, name: 'NZINC', full_name: 'Nepal Zebrafish in Nature Center', reg_no: '6 (District Administration Office, Chitwan)',
      address: 'Bharatpur-7, Chitwan, Nepal', email: 'nzincnepal@gmail.com', website: 'https://nzinc.org.np',
      about: 'A non-profit, non-political, public-interest research organization dedicated to advancing scientific research, molecular and phenotypic diagnostics, biodiversity conservation, and sustainable agriculture in Nepal.',
    });
    // The priority initiatives published on nzinc.org.np; inserted in reverse because the app lists the newest first.
    for (const [title, details] of [
      ['Socio-Ecological Relationship Between Native Wild Zebrafish and Tharu Community', 'Dedicated hub for capacity building, scientific field research, and youth skills development.'],
      ['Empowering Rural Communities in Nepal (ERCN)', 'Implementing sustainable farming, cooperative strengthening, and climate-adaptive agriculture.'],
      ['Wild Zebrafish Population Studies and Mapping', "Research and mapping of native wild zebrafish populations across Nepal's streams, floodplains, and agricultural water systems."],
    ]) insert('projects', { title, details, status: 'Active' });
    insert('members', { name: 'Administrator', position: 'Administrator', admin: 1, hash: await hashPassword(password) });
    console.log(`First sign-in  ID: NZINC-0001  Password: ${process.env.ADMIN_PASSWORD ? '(from ADMIN_PASSWORD)' : password}`);
  }
  const port = process.env.PORT ?? 3000;
  server.listen(port, () => console.log(`NZINC app is running on port ${server.address().port}`));
}
