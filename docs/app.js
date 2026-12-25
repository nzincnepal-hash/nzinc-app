import * as db from './backend.js';

const $app = document.getElementById('app');
const $toast = document.getElementById('toast');
let S = null; // everything the server lets this member see

// ---------- helpers ----------
class Raw { constructor(s) { this.s = s; } }
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const show = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(show).join('') : v == null || v === false ? '' : esc(v));
// Every value put in html`` is escaped unless it is itself html``.
const html = (parts, ...values) => new Raw(parts.reduce((out, p, i) => out + show(values[i - 1]) + p));

let toastTimer;
function toast(message) {
  $toast.textContent = message;
  $toast.className = 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $toast.className = ''; }, 4000);
}

async function refresh() {
  const next = await db.rpc('state');
  await db.signPhotos([next.org.logo, ...next.members.map((m) => m.photo), ...next.photos.map((p) => p.file)].filter(Boolean));
  S = next;
}

const pad = (n) => String(n).padStart(4, '0');
const code = (m) => `NZINC-${pad(m.id)}`;
const me = () => S.members.find((m) => m.id === S.me);
const member = (id) => S.members.find((m) => m.id === id);
const project = (id) => S.projects.find((p) => p.id === id);
const inProject = (table, id) => S[table].filter((r) => r.project_id === id);
const progress = (id) => inProject('updates', id)[0]?.progress ?? 0;
const canEdit = (row) => me().admin || row.author_id === S.me;
const day = (s) => new Date(s.length === 10 ? `${s}T00:00` : s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const time = (s) => new Date(s).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const localNow = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16); };
const upcoming = (m) => m.at.slice(0, 10) >= localNow().slice(0, 10);
const initials = (name) => name.split(/\s+/).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();

// Re-encoding on the phone keeps uploads small, turns other formats into JPEG and drops the GPS location.
async function toJpeg(file, max = 1280) {
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try { await img.decode(); } catch { throw new Error(`"${file.name}" could not be opened as a photo.`); } finally { URL.revokeObjectURL(img.src); }
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, img.naturalWidth * scale), height: Math.max(1, img.naturalHeight * scale) });
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('The photo could not be prepared.'))), 'image/jpeg', 0.8));
}

// ---------- shared pieces ----------
const avatar = (m, big) => html`<span class="avatar ${big ? 'big' : ''}">${m.photo ? html`<img src="${db.photoUrl(m.photo)}" alt="">` : initials(m.name)}</span>`;
const logo = () => html`<img class="logo" src="${S?.org.logo ? db.photoUrl(S.org.logo) : 'icon-192.png'}" alt="">`;
const bar = (n) => html`<div class="bar"><progress max="100" value="${n}" aria-label="Progress"></progress><b>${n}%</b></div>`;
const empty = (text) => html`<p class="empty">${text}</p>`;
const fact = (label, value) => value && html`<div><dt>${label}</dt><dd>${value}</dd></div>`;
const editLink = (type, id) => me().admin && html`<a class="btn quiet" href="#/edit/${type}/${id}">Edit</a>`;
const add = (type, label, id = '') => html`<a class="btn quiet" href="#/new/${type}/${id}">${label}</a>`;

const projectRow = (p) => html`<a class="row" href="#/project/${p.id}">
  <span class="grow"><b>${p.title}</b><small>${[p.status, p.location].filter(Boolean).join(', ')}</small>${bar(progress(p.id))}</span></a>`;
const meetingRow = (m) => html`<a class="row" href="#/meeting/${m.id}">
  <time class="date" datetime="${m.at}"><b>${Number(m.at.slice(8, 10))}</b>${new Date(m.at).toLocaleDateString(undefined, { month: 'short' })}</time>
  <span class="grow"><b>${m.title}</b><small>${[time(m.at), m.place].filter(Boolean).join(', ')}</small>
  ${m.project_id && html`<small>${project(m.project_id).title}</small>`}</span></a>`;
const personRow = (m) => html`<a class="row" href="#/member/${m.id}">${avatar(m)}
  <span class="grow"><b>${m.name}</b><small>${[m.position, !m.active && 'Inactive'].filter(Boolean).join(', ')}</small></span><code>${code(m)}</code></a>`;
const photoGrid = (list) => html`<div class="photos">${list.map((p) => html`<a href="#/photo/${p.id}"><img loading="lazy" src="${db.photoUrl(p.file)}" alt="${p.caption || 'Photo'}"></a>`)}</div>`;

// ---------- screens ----------
const screens = {
  home() {
    const { org } = S;
    const next = S.meetings.filter(upcoming).slice(0, 3);
    const active = S.projects.filter((p) => p.status === 'Active');
    return ['', html`
      <section class="hero">${logo()}<div><h1>${org.name}</h1><p>${org.full_name}</p></div></section>
      <a class="btn wide" href="#/cards/${S.me}">My ID card</a>
      <section><header><h2>Next meetings</h2><a href="#/meetings">See all</a></header>${next.length ? next.map(meetingRow) : empty('No meetings are scheduled.')}</section>
      <section><header><h2>Active projects</h2><a href="#/projects">See all</a></header>${active.length ? active.map(projectRow) : empty('No projects are active right now.')}</section>
      <section><header><h2>Latest photos</h2><a href="#/photos">See all</a></header>${S.photos.length ? photoGrid(S.photos.slice(0, 6)) : empty('No photos yet. Tap Create to add the first one.')}</section>
      <section><header><h2>About us</h2><a href="#/org">Details</a></header><p class="prose">${org.about || 'An admin can add a description under Details.'}</p></section>`];
  },
  projects() {
    return ['Projects', html`${me().admin && add('project', 'New project')}
      ${S.projects.length ? S.projects.map(projectRow) : empty('No projects yet.')}`];
  },
  project(id) {
    const p = project(id);
    if (!p) return;
    const [tasks, updates, meetings, photos] = ['tasks', 'updates', 'meetings', 'photos'].map((t) => inProject(t, id));
    const { admin } = me();
    return [p.title, html`
      ${bar(progress(id))}
      <section><header><h2>Details</h2>${editLink('project', id)}</header>
        <dl>${fact('Status', p.status)}${fact('Location', p.location)}${fact('Starts', p.starts && day(p.starts))}${fact('Ends', p.ends && day(p.ends))}${fact('Project lead', p.lead_id && member(p.lead_id).name)}</dl>
        <p class="prose">${p.details}</p></section>
      <section><header><h2>Plan</h2>${admin && add('task', 'Add step', id)}</header>
        ${tasks.length ? html`<ul class="plan">${tasks.map((t) => html`<li><label><input type="checkbox" data-task="${t.id}" ${t.done ? 'checked' : ''} ${admin ? '' : 'disabled'}>
          <span>${t.title}${t.due && html`<small>Due ${day(t.due)}</small>`}</span></label>${editLink('task', t.id)}</li>`)}</ul>` : empty('No steps in the plan yet.')}</section>
      <section><header><h2>Meetings</h2>${admin && add('meeting', 'Add meeting', id)}</header>${meetings.length ? meetings.map(meetingRow) : empty('No meetings for this project.')}</section>
      <section><header><h2>Progress</h2>${add('update', 'Add update', id)}</header>
        ${updates.length ? updates.map((u) => html`<article class="update"><header><b>${u.progress}%</b><small>${member(u.author_id).name}, ${day(u.created)}</small>${canEdit(u) && html`<a href="#/edit/update/${u.id}">Edit</a>`}</header><p class="prose">${u.text}</p></article>`) : empty('No progress reported yet.')}</section>
      <section><header><h2>Photos</h2>${add('photo', 'Add photos', id)}</header>${photos.length ? photoGrid(photos) : empty('No photos yet.')}</section>`];
  },
  meetings() {
    const next = S.meetings.filter(upcoming);
    const past = S.meetings.filter((m) => !upcoming(m)).reverse();
    return ['Meetings', html`${me().admin && add('meeting', 'New meeting')}
      <section><h2>Coming up</h2>${next.length ? next.map(meetingRow) : empty('No meetings are scheduled.')}</section>
      ${past.length > 0 && html`<section><h2>Past</h2>${past.map(meetingRow)}</section>`}`];
  },
  meeting(id) {
    const m = S.meetings.find((x) => x.id === id);
    return m && [m.title, html`${editLink('meeting', id)}
      <dl>${fact('Date', day(m.at))}${fact('Time', time(m.at))}${fact('Place', m.place)}${fact('Project', m.project_id && html`<a href="#/project/${m.project_id}">${project(m.project_id).title}</a>`)}</dl>
      <section><h2>Agenda</h2><p class="prose">${m.agenda || 'No agenda yet.'}</p></section>
      <section><h2>Minutes</h2><p class="prose">${m.minutes || 'No minutes yet.'}</p></section>`];
  },
  people() {
    return ['People', html`<div class="actions">${me().admin && html`${add('member', 'New member')}<a class="btn quiet" href="#/cards">Print all ID cards</a>`}</div>
      <input id="search" type="search" placeholder="Search by name, position or ID" aria-label="Search people">
      <div id="list">${S.members.map(personRow)}</div>`];
  },
  member(id) {
    const m = member(id);
    if (!m) return;
    const self = id === S.me;
    const { admin } = me();
    return [m.name, html`<div class="profile">${avatar(m, true)}<div><b>${m.position}</b><code>${code(m)}</code></div></div>
      ${(self || admin) && html`<div class="actions"><label class="btn quiet">Change photo<input type="file" accept="image/*" data-upload="members" data-id="${id}"></label>
        <a class="btn quiet" href="#/edit/member/${id}">Edit profile</a><a class="btn quiet" href="#/cards/${id}">ID card</a></div>`}
      <p class="prose">${m.bio}</p>
      <dl>${fact('Phone', m.phone && html`<a href="tel:${m.phone}">${m.phone}</a>`)}${fact('Email', m.email && html`<a href="mailto:${m.email}">${m.email}</a>`)}${fact('Affiliation', m.affiliation)}${fact('Education', m.education)}${fact('Interests', m.interests)}${fact('Joined', m.joined && day(m.joined))}
        ${fact('Address', m.address)}${fact('Blood group', m.blood)}${fact('Emergency contact', m.emergency)}${fact('Card valid until', m.valid_until && day(m.valid_until))}</dl>
      ${self && html`<div class="actions"><a class="btn quiet" href="#/password">Change password</a><button class="btn quiet" data-do="logout">Sign out</button></div>`}
      ${admin && !self && html`<button class="btn quiet" data-do="reset" data-id="${id}">Reset password</button>`}`];
  },
  photos: () => ['Photos', html`${add('photo', 'Add photos')}${S.photos.length ? photoGrid(S.photos) : empty('No photos yet.')}`],
  photo(id) {
    const p = S.photos.find((x) => x.id === id);
    return p && [p.caption || 'Photo', html`<img class="full" src="${db.photoUrl(p.file)}" alt="${p.caption || 'Photo'}">
      <dl>${fact('Added by', member(p.author_id).name)}${fact('Date', day(p.created))}${fact('Project', p.project_id && html`<a href="#/project/${p.project_id}">${project(p.project_id).title}</a>`)}</dl>
      ${canEdit(p) && html`<a class="btn quiet" href="#/edit/photo/${id}">Edit or delete</a>`}`];
  },
  org() {
    const o = S.org;
    return ['Organization', html`<section class="hero">${logo()}<div><h1>${o.name}</h1><p>${o.full_name}</p></div></section>
      ${me().admin && html`<div class="actions"><a class="btn quiet" href="#/edit/org/1">Edit details</a><label class="btn quiet">Change logo<input type="file" accept="image/*" data-upload="org" data-id="1"></label><button class="btn quiet" data-do="backup">Download backup</button></div>`}
      <p class="prose">${o.about}</p>
      <dl>${fact('Registration no.', o.reg_no)}${fact('Address', o.address)}${fact('Phone', o.phone)}${fact('Email', o.email)}${fact('Website', /^https?:\/\//.test(o.website) ? html`<a href="${o.website}" rel="noopener" target="_blank">${o.website}</a>` : o.website)}${fact('ID cards signed by', o.signatory)}</dl>`];
  },
  create() {
    const item = (type, title, text) => html`<a class="row" href="#/new/${type}/"><span class="grow"><b>${title}</b><small>${text}</small></span></a>`;
    return ['Create', html`${item('photo', 'Photos', 'Add photos to a project or the gallery')}
      ${S.projects.length > 0 && item('update', 'Progress update', 'Report how far a project has come')}
      ${me().admin && html`${item('project', 'Project', 'Details, dates and project lead')}${item('meeting', 'Meeting', 'Date, place and agenda')}
      ${S.projects.length > 0 && item('task', 'Plan step', 'A step in a project plan, with a due date')}${item('member', 'Member', 'A profile, ID and password for a person')}`}`];
  },
  cards(id) {
    const { admin } = me();
    const list = id ? [member(id)] : S.members.filter((m) => m.active);
    if (!list[0] || (!admin && id !== S.me)) return;
    return [id ? 'ID card' : 'ID cards', html`<div class="actions"><button class="btn" data-do="print">Print or save as PDF</button></div>
      <p class="hint">Prints at bank card size (85.6 × 54 mm). In the print window, keep the scale at 100%.</p>
      <div class="cards">${list.map(idCard)}</div>`];
  },
  new: (type, id) => formScreen(type, null, Number(id) || null),
  edit: (type, id) => formScreen(type, Number(id)),
  password: () => ['Change password', html`<form data-form="password"><label>Current password<input name="current" type="password" autocomplete="current-password" required></label>
    <label>New password<input name="next" type="password" autocomplete="new-password" minlength="8" required><small>At least 8 characters.</small></label><button class="btn wide">Change password</button></form>`],
};

const idCard = (m) => {
  const o = S.org;
  const contact = [o.phone, o.email, o.website].filter(Boolean).join('  ');
  return html`<div class="pair">
    <div class="card"><header>${logo()}<div><b>${o.name}</b><small>${o.full_name}</small></div></header>
      <div class="face">${m.photo ? html`<img src="${db.photoUrl(m.photo)}" alt="">` : html`<span>${initials(m.name)}</span>`}
        <div><b class="who">${m.name}</b><span class="job">${m.position}</span><span class="no">${code(m)}</span>${m.valid_until && html`<small>Valid until ${day(m.valid_until)}</small>`}</div></div></div>
    <div class="card rear"><dl>${fact('Phone', m.phone)}${fact('Blood group', m.blood)}${fact('Address', m.address)}${fact('Emergency', m.emergency)}</dl>
      <div class="sign"><span>${o.signatory}</span><small>Authorised signature</small></div>
      <p>If found, please return to ${o.name}${o.address && `, ${o.address}`}. ${contact}${o.reg_no && ` Regd. No. ${o.reg_no}`}</p></div></div>`;
};

// ---------- forms ----------
const options = {
  projects: () => S.projects.map((p) => [p.id, p.title]),
  members: () => S.members.map((m) => [m.id, m.name]),
  status: () => ['Planned', 'Active', 'On hold', 'Completed'].map((s) => [s, s]),
  blood: () => ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((s) => [s, s]),
};
// [name, label, input type, extra]; '!' marks a required field, '#' a field only an admin may change.
const FORMS = {
  project: ['projects', 'project', [['title!', 'Project name'], ['details', 'Details', 'textarea'], ['location', 'Location'], ['status!', 'Status', 'select', 'status'], ['starts', 'Start date', 'date'], ['ends', 'End date', 'date'], ['lead_id', 'Project lead', 'select', 'members']]],
  meeting: ['meetings', 'meeting', [['title!', 'Meeting title'], ['at!', 'Date and time', 'datetime-local'], ['place', 'Place or online link'], ['project_id', 'Project', 'select', 'projects'], ['agenda', 'Agenda', 'textarea'], ['minutes', 'Minutes', 'textarea']]],
  task: ['tasks', 'plan step', [['project_id!', 'Project', 'select', 'projects'], ['title!', 'What needs to be done'], ['due', 'Due date', 'date']]],
  update: ['updates', 'progress update', [['project_id!', 'Project', 'select', 'projects'], ['progress!', 'Percent complete', 'number'], ['text!', 'What has been done', 'textarea']]],
  photo: ['photos', 'photos', [['caption', 'Caption'], ['project_id', 'Project', 'select', 'projects']]],
  member: ['members', 'member', [['name!#', 'Full name'], ['position#', 'Position'], ['phone', 'Phone', 'tel'], ['email', 'Email', 'email'], ['address', 'Address'], ['blood', 'Blood group', 'select', 'blood'], ['emergency', 'Emergency contact (name and phone)'], ['affiliation', 'Affiliation (university or organization)'], ['education', 'Highest qualification and subject'], ['interests', 'Research or work interests'], ['bio', 'Short biography', 'textarea'], ['joined#', 'Joined on', 'date'], ['valid_until#', 'ID card valid until', 'date'], ['admin#', 'Admin: can manage projects, meetings and people', 'checkbox'], ['active#', 'Active: can sign in', 'checkbox']]],
  org: ['org', 'organization', [['name!', 'Short name'], ['full_name', 'Full name'], ['about', 'About', 'textarea'], ['reg_no', 'Registration number'], ['address', 'Address'], ['phone', 'Phone', 'tel'], ['email', 'Email', 'email'], ['website', 'Website', 'text'], ['signatory', 'Name of the person who signs ID cards']]],
};

function field([spec, label, type = 'text', source], row) {
  const name = spec.replace(/[!#]/g, '');
  const required = spec.includes('!') ? 'required' : '';
  const value = row[name] ?? '';
  if (type === 'checkbox') return html`<label class="check"><input type="checkbox" name="${name}" ${value ? 'checked' : ''}>${label}</label>`;
  const input = type === 'textarea' ? html`<textarea name="${name}" rows="4" maxlength="10000" ${required}>${value}</textarea>`
    : type === 'select' ? html`<select name="${name}" ${required}><option value="">${required ? 'Choose' : 'None'}</option>${options[source]().map(([v, text]) => html`<option value="${v}" ${v === value ? 'selected' : ''}>${text}</option>`)}</select>`
      : html`<input name="${name}" type="${type}" value="${value}" ${type === 'number' ? new Raw('min="0" max="100" inputmode="numeric"') : ''} ${required}>`;
  return html`<label>${label}${input}</label>`;
}

function formScreen(type, id, projectId) {
  if (!FORMS[type]) return;
  const [table, noun, fields] = FORMS[type];
  const { admin } = me();
  const row = id ? (table === 'org' ? S.org : S[table].find((r) => r.id === id)) : { project_id: projectId, status: 'Planned', active: true, progress: projectId ? progress(projectId) : 0 };
  const allowed = admin || (id ? row?.author_id === S.me || (type === 'member' && id === S.me) : ['photo', 'update'].includes(type));
  if (!row || !allowed) return;
  return [`${id ? 'Edit' : 'New'} ${noun}`, html`<form data-form="${type}" data-id="${id}">
    ${type === 'photo' && !id && html`<label>Photos<input type="file" name="files" accept="image/*" multiple required></label>`}
    ${fields.filter(([spec]) => admin || !spec.includes('#')).map((f) => field(f, row))}
    <button class="btn wide">Save</button>
    ${id && !['member', 'org'].includes(type) && html`<button type="button" class="btn danger wide" data-do="delete" data-type="${type}" data-id="${id}">Delete</button>`}</form>`];
}

async function submit(form) {
  const { form: type, id } = form.dataset;
  const data = Object.fromEntries(new FormData(form));
  if (type === 'login') { await db.signIn(data.id, data.password); await refresh(); history.replaceState(null, '', '#/home'); return render(); }
  if (type === 'password') { await db.rpc('change_password', data); toast('Password changed.'); return go(`member/${S.me}`); }
  if (type === 'photo' && !id) {
    const { files } = form.elements;
    const list = [...files.files];
    let sent = 0;
    try {
      for (const f of list) {
        toast(`Uploading photo ${sent + 1} of ${list.length}`);
        await db.insert('photos', { file: await db.upload(await toJpeg(f)), caption: data.caption.trim() || null, project_id: Number(data.project_id) || null });
        sent++;
      }
    } catch (e) {
      // Leave only the unsent photos selected, so pressing Save again does not duplicate the others.
      const rest = new DataTransfer();
      list.slice(sent).forEach((f) => rest.items.add(f));
      files.files = rest.files;
      throw new Error(sent ? `${sent} of ${list.length} photos saved. ${e.message}` : e.message);
    }
    toast(sent === 1 ? 'Photo added.' : `${sent} photos added.`);
    await refresh();
    return go(data.project_id ? `project/${data.project_id}` : 'photos');
  }
  const body = {};
  for (const [spec, , kind, source] of FORMS[type][2]) {
    const name = spec.replace(/[!#]/g, '');
    const input = form.elements[name];
    if (!input) continue;
    const numeric = kind === 'number' || ['projects', 'members'].includes(source);
    const text = input.value.trim();
    body[name] = kind === 'checkbox' ? input.checked : text === '' ? null : numeric ? Number(text) : text;
  }
  const [table] = FORMS[type];
  if (type === 'member' && !id) {
    const created = await db.rpc('create_member', { data: body });
    await refresh();
    return passwordScreen(created);
  }
  const savedId = id ? await db.update(table, id, body) ?? id : await db.insert(table, body);
  await refresh();
  toast('Saved.');
  const target = { task: `project/${body.project_id}`, update: `project/${body.project_id}`, org: 'org' }[type];
  go(target ?? `${type}/${savedId}`);
}

const passwordScreen = ({ id, password }) => page('Sign-in details', html`<p>Give these to ${member(id).name}. The password is shown only once, so write it down now.</p>
  <dl class="secret">${fact('ID', html`<code>${code(member(id))}</code>`)}${fact('Password', html`<code>${password}</code>`)}</dl>
  <p class="hint">They can choose their own password after signing in.</p><a class="btn wide" href="#/member/${id}">Done</a>`);

const actions = {
  print: () => (window.NzincAndroid ?? window).print(), // NzincAndroid exists only inside the Android app
  retry: () => location.reload(),
  async logout() { await db.signOut(); S = null; signInScreen(); },
  async reset({ id }) {
    if (!confirm('Reset this password? The member will be signed out everywhere.')) return;
    passwordScreen(await db.rpc('reset_password', { member_id: Number(id) }));
  },
  async backup() {
    await refresh();
    const name = `nzinc-backup-${localNow().slice(0, 10)}.json`;
    const text = JSON.stringify(S, null, 2);
    if (window.NzincAndroid) return window.NzincAndroid.save(name, text);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60e3);
    toast('Backup saved. It holds private details, so keep it safe. Photos are not included.');
  },
  async delete({ type, id }) {
    if (!confirm(type === 'project' ? 'Delete this project with its plan, updates and photos? This cannot be undone.' : 'Delete this? This cannot be undone.')) return;
    const [table] = FORMS[type];
    const { project_id, file } = S[table].find((r) => r.id === Number(id));
    const files = type === 'project' ? inProject('photos', Number(id)).map((p) => p.file) : file ? [file] : [];
    await db.remove(table, id);
    await db.removeFiles(files);
    await refresh();
    toast('Deleted.');
    go(project_id ? `project/${project_id}` : `${type}s`);
  },
};

// ---------- page and events ----------
const TABS = [['home', 'Home'], ['projects', 'Projects'], ['create', 'Create'], ['meetings', 'Meetings'], ['people', 'People']];
const TAB_OF = { project: 'projects', meeting: 'meetings', member: 'people', cards: 'people', password: 'people', new: 'create' };
function page(title, body) {
  const at = location.hash.split('/')[1] || 'home';
  const top = TABS.some(([t]) => t === at);
  document.title = title ? `${title} | ${S.org.name}` : S.org.name;
  $app.innerHTML = html`<header class="top">${top ? html`<a class="brand" href="#/org">${S.org.name}</a>` : html`<button class="back" data-do="back">Back</button>`}
      <a href="#/member/${S.me}" aria-label="My profile">${avatar(me())}</a></header>
    <main>${title && html`<h1>${title}</h1>`}${body}</main>
    <nav>${TABS.map(([t, label]) => html`<a href="#/${t}" class="${t}" ${t === (TAB_OF[at] ?? at) ? new Raw('aria-current="page"') : ''}>${label}</a>`)}</nav>`.s;
}
actions.back = () => (history.length > 1 ? history.back() : go('home'));

function render() {
  if (!S) return;
  const [, name = 'home', a, b] = location.hash.split('/');
  const args = ['new', 'edit'].includes(name) ? [a, b] : [Number(a) || undefined];
  const result = Object.hasOwn(screens, name) && screens[name](...args);
  page(...(result || ['Not found', html`<p>This page does not exist, or you do not have access to it.</p><a class="btn" href="#/home">Go to Home</a>`]));
  scrollTo(0, 0);
}
function go(to) {
  // Replaces the form in the history, so Back does not reopen a form that was already saved.
  history.replaceState(null, '', `#/${to}`);
  render();
}
function installHint() {
  if (window.NzincAndroid || matchMedia('(display-mode: standalone)').matches) return '';
  if (/Android/.test(navigator.userAgent)) return html`<a class="btn quiet" href="nzinc.apk" download>Download the Android app</a>`;
  if (/iPhone|iPad/.test(navigator.userAgent)) return html`<p class="hint">To install: tap Share in Safari, then Add to Home Screen.</p>`;
}
function signInScreen() {
  document.title = 'NZINC';
  $app.innerHTML = html`<main class="signin"><img class="logo" src="icon-192.png" alt=""><div><h1>NZINC</h1><p>Nepal Zebrafish in Nature Center</p></div>
    <form data-form="login"><label>Member ID<input name="id" autocomplete="username" autocapitalize="characters" placeholder="NZINC-0001" required></label>
    <label>Password<input name="password" type="password" autocomplete="current-password" required></label><button class="btn wide">Sign in</button></form>
    <p class="hint">No ID yet? Ask your NZINC admin to create one for you.</p>${installHint()}</main>`.s;
}

function failed(e) {
  if (e instanceof db.SignedOut) { db.forget(); S = null; signInScreen(); }
  toast(e.message);
}

// Runs a task once at a time per control and shows any error to the user.
async function guard(control, work) {
  if (control?.disabled) return;
  if (control) control.disabled = true;
  try { await work(); } catch (e) { failed(e); } finally { if (control) control.disabled = false; }
}

addEventListener('hashchange', () => { if (S) { render(); refresh().then(() => { if (!document.querySelector('form, .secret, #search')) { const y = scrollY; render(); scrollTo(0, y); } }).catch((e) => { if (e instanceof db.SignedOut) failed(e); }); } });
document.addEventListener('submit', (e) => {
  e.preventDefault();
  guard(e.target.querySelector('button:not([type])'), () => submit(e.target));
});
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-do]');
  if (el) guard(el, () => actions[el.dataset.do](el.dataset));
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.task) guard(el, async () => {
    try { await db.update('tasks', el.dataset.task, { done: el.checked }); } catch (err) { el.checked = !el.checked; throw err; }
    S.tasks.find((t) => t.id === Number(el.dataset.task)).done = el.checked;
  });
  if (el.dataset.upload && el.files[0]) guard(el, async () => {
    toast('Uploading photo');
    const [file] = el.files;
    el.value = ''; // lets the same photo be picked again after a failure
    const { upload: table, id } = el.dataset;
    const column = table === 'org' ? 'logo' : 'photo';
    const old = (table === 'org' ? S.org : member(Number(id)))[column];
    await db.update(table, id, { [column]: await db.upload(await toJpeg(file, 1000)) });
    if (old) await db.removeFiles([old]);
    await refresh();
    toast('Photo saved.');
    render();
  });
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'search') return;
  const q = e.target.value.trim().toLowerCase();
  const found = S.members.filter((m) => `${m.name} ${m.position ?? ''} ${code(m)}`.toLowerCase().includes(q));
  document.getElementById('list').innerHTML = (found.length ? html`${found.map(personRow)}` : empty('No one matches that search.')).s;
});

// Phones keep the app open for days, so it checks for new code and new information whenever someone returns to it.
const CODE = ['./', 'app.js', 'backend.js', 'config.js', 'style.css'];
const codeVersion = async (cache) => String(await Promise.all(CODE.map(async (file) => {
  const res = await fetch(file, { cache });
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  return res.headers.get('etag');
})));
const busy = () => document.hidden || document.querySelector('form:not([data-form=login]), .secret, :disabled:not([data-task]), #search:focus');
const running = codeVersion('default'); // the copies this page was loaded from
async function stayCurrent() {
  if (busy()) return;
  // The minute's pause stops endless reloading if the web host ever gives changing answers.
  if (await running !== await codeVersion('no-cache') && !busy() && Date.now() - (sessionStorage.reloaded ?? 0) > 60e3) {
    sessionStorage.reloaded = Date.now();
    return location.reload();
  }
  if (!S) return;
  await refresh();
  if (!busy()) { const y = scrollY; render(); scrollTo(0, y); }
}
const checkNow = () => stayCurrent().catch((e) => { if (e instanceof db.SignedOut) failed(e); });
document.addEventListener('visibilitychange', checkNow);
running.then(checkNow, () => {});

if (!db.configured) $app.innerHTML = '<main><h1>Almost ready</h1><p>The free database is not connected yet. See README.md.</p></main>';
else if (!db.signedIn()) signInScreen();
else {
  refresh().then(render).catch((e) => {
    if (e instanceof db.SignedOut) return failed(e);
    $app.innerHTML = '<main><h1>NZINC</h1><button class="btn" data-do="retry">Try again</button></main>';
    toast(e.message);
  });
}
