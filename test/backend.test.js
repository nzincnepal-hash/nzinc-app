// Tests the files in supabase/ on a local Supabase. See README.md for how to start one.
import test from 'node:test';
import assert from 'node:assert/strict';

const { SUPABASE_URL: base = 'http://127.0.0.1:54321', SUPABASE_KEY: key, ADMIN_PASSWORD } = process.env;
const jpeg = new Blob([Buffer.from('ffd8ffe000104a464946', 'hex')], { type: 'image/jpeg' });

async function call(token, method, path, body) {
  const res = await fetch(base + path, {
    method, body: body instanceof Blob || !body ? body : JSON.stringify(body),
    headers: { apikey: key, Prefer: 'return=representation', 'Content-Type': body instanceof Blob ? body.type : 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const login = async (id, password) => (await call('', 'POST', '/auth/v1/token?grant_type=password', { email: `member-${id}@nzinc.invalid`, password })).data.access_token;
const rpc = (t, name, args = {}) => call(t, 'POST', `/rest/v1/rpc/${name}`, args);
const add = (t, table, row) => call(t, 'POST', `/rest/v1/${table}?select=id`, row);
const edit = (t, table, id, row) => call(t, 'PATCH', `/rest/v1/${table}?id=eq.${id}&select=id`, row);
const del = (t, table, id) => call(t, 'DELETE', `/rest/v1/${table}?id=eq.${id}&select=id`);
const refused = (r) => assert.ok(r.status >= 400 || r.data?.length === 0, JSON.stringify(r));
const ok = (r) => { assert.ok(r.status < 300 && r.data?.length !== 0, JSON.stringify(r)); return r.data; };

test('roles, privacy, validation, photos and passwords', async () => {
  const admin = await login(1, ADMIN_PASSWORD);
  assert.ok(admin);
  const last = Math.max(...ok(await rpc(admin, 'state')).members.map((m) => m.id));

  // A stranger who signs up, even with the next member's address, sees nothing and does not block that member.
  const stranger = (await call('', 'POST', '/auth/v1/signup', { email: `member-${last + 1}@nzinc.invalid`, password: 'stranger-pass' })).data?.access_token;
  if (stranger) {
    assert.equal((await rpc(stranger, 'state')).status, 401);
    refused(await add(stranger, 'photos', { file: `${crypto.randomUUID()}.jpg` }));
    refused(await call(stranger, 'POST', `/storage/v1/object/photos/${crypto.randomUUID()}.jpg`, jpeg));
    assert.deepEqual((await call(stranger, 'GET', '/rest/v1/members?select=id')).data, []);
  }
  refused(await rpc('', 'state'));
  refused(await call('', 'GET', '/rest/v1/members?select=id'));

  const a = ok(await rpc(admin, 'create_member', { data: { name: 'Asha', blood: 'O+' } }));
  const b = ok(await rpc(admin, 'create_member', { data: { name: 'Bina', blood: 'B+' } }));
  const [asha, bina] = [await login(a.id, a.password), await login(b.id, b.password)];
  assert.ok(asha && bina);

  // Private details stay private, through state() and through the tables.
  const seen = ok(await rpc(asha, 'state')).members;
  assert.equal(seen.find((m) => m.id === a.id).blood, 'O+');
  assert.ok(!('blood' in seen.find((m) => m.id === b.id)));
  refused(await call(asha, 'GET', '/rest/v1/members?select=blood'));
  refused(await call(asha, 'GET', '/rest/v1/members?select=id&blood=eq.B%2B'));

  // Members cannot promote themselves, edit others or do admin work.
  refused(await edit(asha, 'members', a.id, { admin: true }));
  refused(await edit(asha, 'members', a.id, { name: 'Other' }));
  refused(await edit(asha, 'members', a.id, { user_id: null }));
  refused(await edit(asha, 'members', b.id, { phone: '1' }));
  refused(await edit(asha, 'org', 1, { name: 'x' }));
  refused(await add(asha, 'projects', { title: 'x' }));
  refused(await rpc(asha, 'create_member', { data: { name: 'x' } }));
  refused(await rpc(asha, 'reset_password', { member_id: b.id }));
  refused(await call(asha, 'POST', '/rest/v1/rpc/create_login', { member_id: 1 }));
  refused(await edit(admin, 'members', 1, { admin: false }));
  ok(await edit(asha, 'members', a.id, { phone: '555' }));

  const [{ id: project }] = ok(await add(admin, 'projects', { title: 'School', starts: '2027-01-02' }));
  refused(await add(admin, 'projects', { title: ' ' }));
  refused(await add(admin, 'meetings', { title: 'm', at: '2027-13-01T10:00' }));
  refused(await add(asha, 'updates', { project_id: project, text: 'Roof', progress: 101 }));
  refused(await add(asha, 'updates', { project_id: 99999, text: 'Roof', progress: 10 }));
  refused(await add(asha, 'updates', { project_id: project, text: 'Roof', progress: 10, author_id: b.id }));
  const [{ id: update }] = ok(await add(asha, 'updates', { project_id: project, text: 'Roof', progress: 60 }));
  refused(await edit(bina, 'updates', update, { text: 'x' }));
  refused(await del(bina, 'updates', update));

  // Notices: only admins write them, every active member reads them.
  const notice = { title: 'Office closed', text: 'On Friday', date: '2027-01-08' };
  refused(await add(asha, 'notices', notice));
  refused(await add(admin, 'notices', { ...notice, text: ' ' }));
  refused(await add(admin, 'notices', { ...notice, author_id: a.id }));
  refused(await add(admin, 'notices', { ...notice, file: '../x.jpg' }));
  const [{ id: posted }] = ok(await add(admin, 'notices', notice));
  assert.equal(ok(await rpc(asha, 'state')).notices.find((n) => n.id === posted).author_id, 1);
  refused(await edit(asha, 'notices', posted, { text: 'x' }));
  refused(await del(asha, 'notices', posted));
  refused(await call('', 'GET', '/rest/v1/notices?select=id'));
  ok(await edit(admin, 'notices', posted, { text: 'On Sunday' }));
  ok(await del(admin, 'notices', posted));

  // ID card check: open to everyone, shows only what the card's front shows, and codes cannot be listed or changed.
  const { card } = ok(await rpc(asha, 'state')).members.find((m) => m.id === a.id);
  const checked = ok(await rpc('', 'check_card', { code: card }));
  assert.deepEqual(Object.keys(checked).sort(), ['active', 'full_name', 'id', 'name', 'org', 'position', 'valid_until']);
  assert.equal(checked.name, 'Asha');
  assert.equal((await rpc('', 'check_card', { code: crypto.randomUUID() })).data, null);
  refused(await edit(asha, 'members', a.id, { card: crypto.randomUUID() }));
  refused(await call('', 'GET', '/rest/v1/members?select=card'));
  refused(await edit(asha, 'org', 1, { signature: 'x' }));

  // Phone alerts: members manage only their own devices, only real push services are accepted, and sending is closed to everyone.
  const device = { endpoint: `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`, p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
  const alertsOf = async (t) => ok(await rpc(t, 'state')).alerts;
  refused(await rpc('', 'save_device', device));
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://evil.example/fcm.googleapis.com/', 'https://googleapis.com.evil.example/x', 'https://169.254.169.254/']) refused(await rpc(asha, 'save_device', { ...device, endpoint }));
  assert.equal((await rpc(asha, 'save_device', device)).status, 204);
  assert.equal(await alertsOf(asha), 1);
  await rpc(bina, 'forget_device', { endpoint: device.endpoint });
  assert.equal(await alertsOf(asha), 1);
  assert.equal((await rpc(bina, 'save_device', device)).status, 204); // another member signs in on the same phone
  assert.deepEqual([await alertsOf(asha), await alertsOf(bina)], [0, 1]);
  await rpc(bina, 'forget_device', { endpoint: device.endpoint });
  assert.equal(await alertsOf(bina), 0);
  for (const t of ['', admin]) for (const [name, args] of [['take_alert', { alert: crypto.randomUUID() }], ['drop_devices', { endpoints: [] }], ['alert_setup', { url: 'x', public_key: 'x', private_key: 'x' }]]) assert.ok((await rpc(t, name, args)).status >= 400, name);

  // Meeting replies: each member answers only for themselves, and only before the meeting is over.
  const day = (n) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 16);
  const [soon, over] = [ok(await add(admin, 'meetings', { title: 'Soon', at: day(3) }))[0].id, ok(await add(admin, 'meetings', { title: 'Over', at: day(-3) }))[0].id];
  const replies = async () => ok(await rpc(bina, 'state')).replies.filter((r) => r.meeting_id === soon);
  assert.equal((await rpc(asha, 'reply', { meeting: soon, coming: true })).status, 204);
  assert.deepEqual(await replies(), [{ meeting_id: soon, member_id: a.id, coming: true }]);
  assert.equal((await rpc(asha, 'reply', { meeting: soon, coming: false })).status, 204);
  assert.deepEqual(await replies(), [{ meeting_id: soon, member_id: a.id, coming: false }]);
  refused(await rpc('', 'reply', { meeting: soon, coming: true }));
  for (const args of [{ meeting: over, coming: true }, { meeting: 999999, coming: true }, { meeting: soon, coming: null }]) refused(await rpc(asha, 'reply', args));
  ok(await del(admin, 'meetings', soon));
  assert.deepEqual(await replies(), []);

  // Photo files: JPEG only, private, and only the owner or an admin can delete them.
  const file = `${crypto.randomUUID()}.jpg`;
  refused(await call(asha, 'POST', `/storage/v1/object/photos/${crypto.randomUUID()}.jpg`, new Blob(['<svg>'], { type: 'image/svg+xml' })));
  ok(await call(asha, 'POST', `/storage/v1/object/photos/${file}`, jpeg));
  ok(await add(asha, 'photos', { file, project_id: project }));
  assert.ok((await call('', 'GET', `/storage/v1/object/public/photos/${file}`)).status >= 400);
  assert.ok((await call('', 'GET', `/storage/v1/object/photos/${file}`)).status >= 400);
  const wipe = async (t) => (await call(t, 'DELETE', '/storage/v1/object/photos', { prefixes: [file] })).data;
  assert.deepEqual(await wipe(bina), []);
  ok(await del(admin, 'projects', project));
  assert.ok(!ok(await rpc(admin, 'state')).photos.some((p) => p.file === file));
  assert.equal((await wipe(admin)).length, 1);

  // Passwords and deactivation.
  refused(await rpc(asha, 'change_password', { current: 'wrong', next: 'new-password' }));
  refused(await rpc(asha, 'change_password', { current: a.password, next: 'short' }));
  assert.ok((await rpc(asha, 'change_password', { current: a.password, next: 'new-password' })).status < 300);
  assert.equal(await login(a.id, a.password), undefined);
  assert.ok(await login(a.id, 'new-password'));
  const reset = ok(await rpc(admin, 'reset_password', { member_id: b.id }));
  assert.ok(await login(b.id, reset.password));
  ok(await edit(admin, 'members', a.id, { active: false }));
  assert.equal((await rpc(asha, 'state')).status, 401);
  assert.equal(ok(await rpc('', 'check_card', { code: card })).active, false);
  refused(await add(asha, 'photos', { file }));

  // Deleting an account removes the sign-in and every personal detail, but not what the member added for NZINC.
  const memberB = await login(b.id, reset.password);
  const kept = ok(await add(memberB, 'updates', { project_id: ok(await add(admin, 'projects', { title: 'Kept' }))[0].id, text: 'Kept', progress: 5 }))[0].id;
  ok(await edit(admin, 'members', b.id, { phone: '555', blood: 'O+' }));
  refused(await rpc(memberB, 'delete_account', { member_id: a.id }));
  refused(await rpc('', 'delete_account', { member_id: a.id }));
  refused(await rpc(admin, 'delete_account', { member_id: 1 }));
  assert.ok((await rpc(admin, 'delete_account', { member_id: b.id })).status < 300);
  assert.equal(await login(b.id, reset.password), undefined);
  assert.equal((await rpc(memberB, 'state')).status, 401);
  const after = ok(await rpc(admin, 'state'));
  const { id, card: newCard, ...left } = after.members.find((m) => m.id === b.id);
  assert.deepEqual(Object.values(left).filter(Boolean), ['Former member']);
  assert.ok(after.updates.some((u) => u.id === kept));
});
