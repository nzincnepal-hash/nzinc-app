import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'nzinc-'));
Object.assign(process.env, { DATA_DIR: dir, PORT: '0', ADMIN_PASSWORD: 'admin-pass' });
const { server } = await import('./server.js');
if (!server.listening) await new Promise((r) => server.once('listening', r));
const base = `http://localhost:${server.address().port}`;
test.after(() => { server.close(); server.closeAllConnections(); });

async function call(cookie, method, url, body) {
  const raw = Buffer.isBuffer(body);
  const r = await fetch(base + url, { method, headers: { cookie: cookie || '' }, body: raw || !body ? body : JSON.stringify(body) });
  const type = r.headers.get('content-type') || '';
  return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], data: type.includes('json') ? await r.json() : null };
}
const signIn = async (id, password) => (await call('', 'POST', '/api/login', { id, password })).cookie;
const jpeg = Buffer.from('ffd8ffe000104a464946', 'hex');

test('roles, privacy, validation, photos and lockout', async () => {
  assert.equal((await call('', 'GET', '/api/state')).status, 401);
  const admin = await signIn('NZINC-0001', 'admin-pass');
  assert.ok(admin);

  const a = (await call(admin, 'POST', '/api/members', { name: 'Asha', blood: 'O+' })).data;
  const b = (await call(admin, 'POST', '/api/members', { name: 'Bina', blood: 'B+' })).data;
  const asha = await signIn(`NZINC-000${a.id}`, a.password);
  const bina = await signIn(String(b.id), b.password);

  // A member sees their own private details, not other people's, and never a password hash.
  const { members } = (await call(asha, 'GET', '/api/state')).data;
  assert.equal(members.find((m) => m.id === a.id).blood, 'O+');
  assert.equal(members.find((m) => m.id === b.id).blood, undefined);
  assert.ok(members.every((m) => !('hash' in m)));

  // Members cannot promote themselves, edit others or do admin work.
  assert.equal((await call(asha, 'PATCH', `/api/members/${a.id}`, { admin: 1 })).status, 400);
  assert.equal((await call(asha, 'PATCH', `/api/members/${b.id}`, { phone: '1' })).status, 403);
  assert.equal((await call(asha, 'POST', `/api/members/${b.id}/password`)).status, 403);
  assert.equal((await call(asha, 'POST', '/api/projects', { title: 'x', status: 'Active' })).status, 403);
  assert.equal((await call(asha, 'PATCH', '/api/org', { name: 'x' })).status, 403);
  assert.equal((await call(admin, 'PATCH', '/api/members/1', { admin: 0 })).status, 400);

  const project = (await call(admin, 'POST', '/api/projects', { title: 'School', status: 'Active', starts: '2027-01-02' })).data.id;
  assert.equal((await call(admin, 'POST', '/api/projects', { title: ' ', status: 'Active' })).status, 400);
  assert.equal((await call(admin, 'POST', '/api/meetings', { title: 'm', at: '2027-13-01T10:00' })).status, 400);
  assert.equal((await call(asha, 'POST', '/api/updates', { project_id: project, text: 'Roof', progress: 101 })).status, 400);
  assert.equal((await call(asha, 'POST', '/api/updates', { project_id: 999, text: 'Roof', progress: 10 })).status, 400);
  const upd = (await call(asha, 'POST', '/api/updates', { project_id: project, text: 'Roof', progress: 60 })).data.id;
  assert.equal((await call(bina, 'DELETE', `/api/updates/${upd}`)).status, 403);

  // Photos: JPEG only, sign-in needed, files go when the project goes.
  assert.equal((await call(asha, 'POST', '/api/photos', Buffer.from('<svg>'))).status, 400);
  assert.equal((await call(asha, 'POST', `/api/photos?project=${project}&caption=Site`, jpeg)).status, 200);
  const { file } = (await call(asha, 'GET', '/api/state')).data.photos[0];
  assert.equal((await call('', 'GET', `/photos/${file}`)).status, 401);
  assert.equal((await call(bina, 'GET', `/photos/${file}`)).status, 200);
  assert.equal((await call(bina, 'GET', `/photos/${'0'.repeat(32)}.jpg`)).status, 404);
  assert.equal((await call(admin, 'DELETE', `/api/projects/${project}`)).status, 200);
  assert.deepEqual(readdirSync(path.join(dir, 'photos')), []);

  // Password change, deactivation and lockout.
  assert.equal((await call(asha, 'POST', '/api/password', { current: a.password, next: 'new-password' })).status, 200);
  assert.ok(await signIn(String(a.id), 'new-password'));
  await call(admin, 'PATCH', `/api/members/${a.id}`, { active: 0 });
  assert.equal((await call(asha, 'GET', '/api/state')).status, 401);
  assert.equal(await signIn(String(a.id), 'new-password'), undefined);
  for (let i = 0; i < 10; i++) await signIn(String(b.id), 'wrong');
  assert.equal((await call('', 'POST', '/api/login', { id: String(b.id), password: b.password })).status, 429);
});
