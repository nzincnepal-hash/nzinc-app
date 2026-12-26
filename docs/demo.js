// Made-up information for the sample sign-in (ID "DEMO"), used by app store reviewers. It never touches the real database,
// and everything goes back to the start when the app is reopened.
const day = (n) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
const made = (n) => `${day(n)}T06:00:00Z`;
const db = {
  me: 1,
  org: { id: 1, name: 'NZINC (sample)', full_name: 'Sample information, not real members', about: 'This is a sample of the NZINC app. Nothing you change here is kept.', address: 'Bharatpur, Chitwan, Nepal', website: 'https://nzinc.org.np', signatory: 'Sample Signer', logo: null, signature: null },
  members: [
    { id: 1, name: 'Sample Admin', position: 'Coordinator', email: 'admin@example.org', joined: day(-300), valid_until: day(300), admin: true, active: true },
    { id: 2, name: 'Sample Researcher', position: 'Research officer', affiliation: 'Example University', interests: 'River ecology', joined: day(-200), valid_until: day(300), admin: false, active: true },
    { id: 3, name: 'Sample Volunteer', position: 'Field volunteer', joined: day(-90), valid_until: day(300), admin: false, active: true },
  ],
  projects: [
    { id: 1, title: 'Wild zebrafish survey', details: 'Counting native zebrafish in rivers and wetlands.', location: 'Chitwan', status: 'Active', starts: day(-60), ends: day(120), lead_id: 2 },
    { id: 2, title: 'River health training', details: 'Teaching young people to test river water.', location: 'Bharatpur', status: 'Active', starts: day(-20), ends: day(60), lead_id: 1 },
  ],
  meetings: [{ id: 1, title: 'Monthly team meeting', at: `${day(6)}T11:00:00`, place: 'NZINC office', agenda: 'Survey results\nNext field visit', project_id: 1 }],
  tasks: [{ id: 1, project_id: 1, title: 'Choose the river sites', due: day(-30), done: true }, { id: 2, project_id: 1, title: 'Second field visit', due: day(14), done: false }],
  updates: [{ id: 1, project_id: 1, text: 'First field visit finished at three sites.', progress: 45, author_id: 2, created: made(-4) }],
  photos: [
    { id: 1, project_id: 1, file: 'website/river.jpg', caption: 'River site', author_id: 2, created: made(-4) },
    { id: 2, project_id: null, file: 'fish.webp', caption: 'Native zebrafish', author_id: 1, created: made(-9) },
  ],
  notices: [{ id: 1, title: 'Field visit next week', text: 'Please bring boots and a water bottle.', date: day(-1), file: null, author_id: 1, created: made(-1) }],
  replies: [{ meeting_id: 1, member_id: 2, coming: true }],
};
let last = 100;
const rpcs = {
  state: () => structuredClone(db),
  reply({ meeting, coming }) { db.replies = [...db.replies.filter((r) => r.member_id !== 1 || r.meeting_id !== meeting), { meeting_id: meeting, member_id: 1, coming }]; },
  create_member({ data }) { db.members.push({ ...data, id: ++last }); return { id: last, password: 'sample-only' }; },
  reset_password: ({ member_id }) => ({ id: member_id, password: 'sample-only' }),
  delete_account({ member_id }) { Object.assign(db.members.find((m) => m.id === member_id), { name: 'Former member', position: null, email: null, active: false }); },
};

export function call(method, path, body) {
  const [, rpc] = /\/rpc\/(\w+)/.exec(path) ?? [];
  if (rpc) return rpcs[rpc]?.(body) ?? null;
  const [, table, id] = /\/rest\/v1\/(\w+)\?(?:id=eq\.(\d+))?/.exec(path) ?? [];
  if (!table) return null; // photo files and signing out
  if (method === 'POST') { db[table].unshift({ author_id: 1, created: new Date().toISOString(), ...body, id: ++last }); return [{ id: last }]; }
  const row = [db[table]].flat().find((r) => r.id === Number(id));
  if (!row) return [];
  if (method === 'PATCH') Object.assign(row, body);
  else {
    db[table] = db[table].filter((r) => r !== row);
    if (table === 'projects') for (const t of ['tasks', 'updates', 'photos']) db[t] = db[t].filter((r) => r.project_id !== row.id);
  }
  return [{ id: row.id }];
}
