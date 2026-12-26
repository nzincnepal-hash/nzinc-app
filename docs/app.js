import * as db from './backend.js';
import { renderSVG } from './qr.js';

const $app = document.getElementById('app');
const $toast = document.getElementById('toast');
let S = null; // everything the server lets this member see

// ---------- language ----------
const NE = localStorage.lang === 'ne' ? await import('./ne.js').catch(() => null) : null;
function t(text) {
  const key = text.trim();
  if (!NE || !key) return text;
  if (Object.hasOwn(NE.words, key)) return text.replace(key, () => NE.words[key]);
  const [from, to] = NE.patterns.find(([p]) => p.test(key)) ?? [];
  return from ? key.replace(from, to) : text;
}
// Translates whatever the app puts on the page. What members wrote is skipped, and so are ID cards, which outsiders read.
const WRITTEN = '.card, dd, .prose, .excerpt, .page-notice h1, .page-meeting h1, .page-photo h1, .row b, .project b, .picture h1, .profile h1, .written, textarea, code, option[value]:not([value=""]):not([name=status] *)';
function translate(root) {
  const nodes = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = root; n; n = nodes.nextNode()) {
    if (n.nodeType === 3) {
      const to = t(n.data);
      if (to !== n.data && !n.parentElement?.closest(WRITTEN)) n.data = to;
    } else for (const name of ['placeholder', 'aria-label']) if (n.hasAttribute?.(name)) n.setAttribute(name, t(n.getAttribute(name)));
  }
}
if (NE) {
  document.documentElement.lang = 'ne';
  new MutationObserver((changes) => changes.forEach((c) => c.addedNodes.forEach(translate))).observe(document.body, { childList: true, subtree: true });
}
const languageButton = (kind) => html`<button class="${kind}" data-do="language">${icon('languages')}<span lang="${NE ? 'en' : 'ne'}">${NE ? 'English' : 'नेपाली'}</span></button>`;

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
  await db.signPhotos([next.org.logo, next.org.signature, ...next.members.map((m) => m.photo), ...next.photos.map((p) => p.file), ...(next.notices ?? []).map((n) => n.file)].filter(Boolean));
  // Newest first by the date of the news, not the day it was typed in.
  next.notices?.sort((a, b) => (b.date ?? b.created).slice(0, 10).localeCompare((a.date ?? a.created).slice(0, 10)) || b.id - a.id);
  S = next;
}

const pad = (n) => String(n).padStart(4, '0');
const code = (m) => `NZINC-${pad(m.id)}`;
const me = () => S.members.find((m) => m.id === S.me);
const member = (id) => S.members.find((m) => m.id === id);
const project = (id) => S.projects.find((p) => p.id === id);
const inProject = (table, id) => S[table].filter((r) => r.project_id === id);
// False until supabase/cards-and-dates.sql has been run.
const hasCards = () => 'signature' in S.org;
const progress = (id) => inProject('updates', id)[0]?.progress ?? 0;
const canEdit = (row) => me().admin || row.author_id === S.me;
// Browsers do not know the Nepali month names, so they come from ne.js.
const month = (d) => NE?.months[d.getMonth()] ?? d.toLocaleDateString(undefined, { month: 'short' });
const day = (s, english) => {
  const d = new Date(s.length === 10 ? `${s}T00:00` : s);
  return NE && !english ? `${d.getDate()} ${month(d)} ${d.getFullYear()}` : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};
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

// ---------- phone alerts ----------
const inAndroidApp = () => Boolean(window.NzincAndroid);
const canAlert = () => !inAndroidApp() && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const alertsHere = () => canAlert() && Notification.permission === 'granted' && Boolean(localStorage.alerts?.startsWith(`${S.me} `));
async function connectAlerts() {
  await navigator.serviceWorker.register('sw.js');
  const { pushManager } = await navigator.serviceWorker.ready;
  const sub = await pushManager.getSubscription() ?? await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: S.alert_key });
  const { endpoint, keys } = sub.toJSON();
  if (localStorage.alerts === `${S.me} ${endpoint}`) return;
  await db.rpc('save_device', { endpoint, ...keys });
  localStorage.alerts = `${S.me} ${endpoint}`;
}
async function disconnectAlerts() {
  const endpoint = localStorage.alerts?.split(' ')[1];
  if (!endpoint) return;
  localStorage.removeItem('alerts');
  // Ending it on the phone is enough to stop alerts, even if the server cannot be reached.
  await (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.unsubscribe();
  await db.rpc('forget_device', { endpoint });
}

// ---------- shared pieces ----------
const icon = (name) => html`<svg class="i" aria-hidden="true"><use href="icons.svg#${name}"></use></svg>`;
const avatar = (m, big) => html`<span class="avatar ${big ? 'big' : ''}">${m.photo ? html`<img src="${db.photoUrl(m.photo)}" alt="">` : initials(m.name)}</span>`;
const logo = () => html`<img class="logo" src="${S?.org.logo ? db.photoUrl(S.org.logo) : 'icon-192.png'}" alt="">`;
const bar = (n) => html`<div class="bar"><progress max="100" value="${n}" aria-label="Progress"></progress><b>${n}%</b></div>`;
const empty = (text, name = 'info') => html`<p class="empty">${icon(name)}${text}</p>`;
const fact = (label, value) => value && html`<div><dt>${label}</dt><dd>${value}</dd></div>`;
const link = (to, name, label, kind = 'quiet') => html`<a class="btn ${kind}" href="#/${to}">${icon(name)}${label}</a>`;
const editLink = (type, id) => me().admin && link(`edit/${type}/${id}`, 'pencil', 'Edit');
const add = (type, label, id = '') => link(`new/${type}/${id}`, 'plus', label);
const linked = (text) => text.split(/(https?:\/\/\S+)/).map((s, i) => (i % 2 ? html`<a href="${s}" rel="noopener" target="_blank">${s}</a>` : s));
const status = (p) => html`<span class="chip" data-status="${p.status}">${p.status}</span>`;
// The first match in the project's name picks the cover until it has a photo.
const COVERS = [[/molecul|genetic|diagnos|dna/i, 'dna', 'violet'], [/agricult|farm|rural|crop|livestock/i, 'sprout', 'green'], [/communit|youth|training/i, 'users', 'earth'],
  [/aquatic|water|river|wetland/i, 'droplets', 'teal'], [/fish/i, 'fish', 'navy'], [/./, 'folder-kanban', 'navy']];
const cover = (p) => {
  const photo = inProject('photos', p.id)[0];
  if (photo) return html`<img class="cover" src="${db.photoUrl(photo.file)}" alt="">`;
  const [, name, tone] = COVERS.find(([words]) => words.test(p.title));
  return html`<span class="cover ${tone}">${icon(name)}</span>`;
};
const projectBar = (id) => inProject('updates', id).length > 0 && bar(progress(id));
const section = (title, action, body) => html`<section><header><h2>${title}</h2>${action}</header>${body}</section>`;
const seeAll = (to) => html`<a href="#/${to}">See all</a>`;

const projectCard = (p) => html`<a class="project" href="#/project/${p.id}">${cover(p)}
  <span>${status(p)}<b>${p.title}</b>${p.location && html`<small>${icon('map-pin')}${p.location}</small>`}${projectBar(p.id)}</span></a>`;
// Who answered yes or no, or null for those who have not answered. Missing until supabase/replies.sql has been run.
const answered = (id, coming) => S.members.filter((m) => m.active && (S.replies.find((r) => r.meeting_id === id && r.member_id === m.id)?.coming ?? null) === coming);
const attendance = (m) => {
  const mine = S.replies.find((r) => r.meeting_id === m.id && r.member_id === S.me)?.coming;
  const choice = (coming, name, label) => html`<button class="btn ${mine === coming ? '' : 'quiet'}" data-do="reply" data-id="${m.id}" data-coming="${coming}" aria-pressed="${mine === coming}">${icon(name)}${label}</button>`;
  const group = (label, list) => list.length > 0 && html`<div><dt>${label} (${list.length})</dt><dd>${list.map((x) => x.name).join(', ')}</dd></div>`;
  return section(upcoming(m) ? 'Will you attend?' : 'Attendance', '', html`${upcoming(m) && html`<div class="actions">${choice(true, 'check', 'I will attend')}${choice(false, 'x', 'I cannot attend')}</div>`}
    <dl>${group('Attending', answered(m.id, true))}${group('Not attending', answered(m.id, false))}${me().admin && group('No answer yet', answered(m.id, null))}</dl>`);
};
const meetingRow = (m) => html`<a class="row" href="#/meeting/${m.id}">
  <time class="date" datetime="${m.at}">${month(new Date(m.at))}<b>${Number(m.at.slice(8, 10))}</b></time>
  <span class="grow"><b>${m.title}</b><small>${icon('clock')}${time(m.at)}</small>${m.place && html`<small>${icon('map-pin')}${m.place}</small>`}
  ${m.project_id && html`<small>${icon('folder-kanban')}${project(m.project_id).title}</small>`}${S.replies && answered(m.id, true).length > 0 && html`<small>${icon('users')}${answered(m.id, true).length} attending</small>`}</span>${icon('chevron-right')}</a>`;
const noticeRow = (n) => html`<a class="row" href="#/notice/${n.id}">${n.file ? html`<img class="thumb" loading="lazy" src="${db.photoUrl(n.file)}" alt="">` : html`<span class="thumb">${icon('megaphone')}</span>`}
  <span class="grow"><b>${n.title}</b><span class="excerpt">${n.text}</span><small>${day(n.date ?? n.created)}${Date.now() - new Date(n.date ?? n.created) < 3 * 86400e3 && html` <span class="chip">New</span>`}</small></span></a>`;
const personRow = (m) => html`<a class="row" href="#/member/${m.id}">${avatar(m)}
  <span class="grow"><b>${m.name}</b><small>${[m.position, !m.active && 'Inactive'].filter(Boolean).join(', ')}</small></span><code>${code(m)}</code></a>`;
const photoGrid = (list) => html`<div class="photos">${list.map((p) => html`<a href="#/photo/${p.id}"><img loading="lazy" src="${db.photoUrl(p.file)}" alt="${p.caption || 'Photo'}"></a>`)}</div>`;

// ---------- screens ----------
// A screen returns [title, body, picture shown behind the top bar].
const screens = {
  home() {
    const { org } = S;
    const next = S.meetings.filter(upcoming);
    const active = S.projects.filter((p) => p.status === 'Active');
    const people = S.members.filter((m) => m.active);
    const tile = (to, name, label) => html`<a href="#/${to}">${icon(name)}${label}</a>`;
    const count = (to, n, label) => html`<a href="#/${to}"><b>${n}</b>${label}</a>`;
    return ['', html`
      <div class="counts">${count('projects', active.length, 'Active projects')}${count('meetings', next.length, 'Coming meetings')}${count('people', people.length, 'Members')}</div>
      <div class="tiles">${tile(`cards/${S.me}`, 'id-card', 'My ID card')}${tile('new/photo/', 'camera', 'Add photos')}${S.projects.length > 0 && tile('new/update/', 'trending-up', 'Report progress')}${tile('org', 'building-2', 'About us')}</div>
      ${S.alert_key && !S.alerts && !localStorage.noAlerts && html`<section><h2>Get alerts on your phone</h2><p>Know about new notices and meetings without opening the app.</p><div class="actions">${link('alerts', 'bell', 'Set up alerts', '')}<button class="btn quiet" data-do="noAlerts">Not now</button></div></section>`}
      ${me().admin && Date.now() - (localStorage.backup ?? 0) > 30 * 86400e3 && html`<section><h2>Keep a copy of your information</h2><p>Download a backup once a month and keep it somewhere safe.</p><button class="btn" data-do="backup">${icon('download')}Download backup</button></section>`}
      ${me().admin && hasCards() && S.notices?.length < 4 && html`<section><h2>Your website news is ready</h2><p>Add the news, projects and photos from nzinc.org.np to this app.</p><button class="btn" data-do="website">${icon('download')}See and add</button></section>`}
      ${S.notices && section('Notices and news', seeAll('notices'), S.notices.length ? S.notices.slice(0, 3).map(noticeRow) : empty('No notices yet.', 'megaphone'))}
      ${section('Next meetings', seeAll('meetings'), next.length ? next.slice(0, 3).map(meetingRow) : empty('No meetings are scheduled.', 'calendar-days'))}
      ${section('Active projects', seeAll('projects'), active.length ? html`<div class="slide">${active.map(projectCard)}</div>` : empty('No projects are active right now.', 'folder-kanban'))}
      ${section('Latest photos', seeAll('photos'), S.photos.length ? photoGrid(S.photos.slice(0, 6)) : empty('No photos yet. Tap Add photos to share the first one.', 'image'))}`,
    html`<img src="fish.webp" alt=""><div><p>Namaste,</p><h1>${me().name}</h1><p>${org.full_name || org.name}</p></div>`];
  },
  // S.notices is missing until supabase/notices.sql has been run.
  notices: () => S.notices && ['Notices and news', html`${me().admin && add('notice', 'New notice')}
    ${S.notices.length ? html`<section>${S.notices.map(noticeRow)}</section>` : empty('No notices yet.', 'megaphone')}`],
  notice(id) {
    const n = S.notices?.find((x) => x.id === id);
    return n && [n.title, html`<p class="hint">${day(n.date ?? n.created)}, posted by ${member(n.author_id).name}</p>
      ${n.file && html`<img class="full" src="${db.photoUrl(n.file)}" alt="">`}
      <section><p class="prose">${linked(n.text)}</p>${editLink('notice', id)}</section>`];
  },
  projects() {
    return ['Projects', html`${me().admin && add('project', 'New project')}
      ${S.projects.length ? html`<div class="grid">${S.projects.map(projectCard)}</div>` : empty('No projects yet.', 'folder-kanban')}`];
  },
  project(id) {
    const p = project(id);
    if (!p) return;
    const [tasks, updates, meetings, photos] = ['tasks', 'updates', 'meetings', 'photos'].map((table) => inProject(table, id));
    const { admin } = me();
    const lead = p.lead_id && member(p.lead_id);
    return ['', html`
      <section>${projectBar(id)}
        <p class="prose">${p.details}</p>
        <dl>${fact('Location', p.location)}${fact('Starts', p.starts && day(p.starts))}${fact('Ends', p.ends && day(p.ends))}${fact('Project lead', lead && html`<a href="#/member/${lead.id}">${lead.name}</a>`)}</dl>
        ${editLink('project', id)}</section>
      ${section('Plan', admin && add('task', 'Add step', id), tasks.length ? html`<ul class="plan">${tasks.map((t) => html`<li><label><input type="checkbox" data-task="${t.id}" ${t.done ? 'checked' : ''} ${admin ? '' : 'disabled'}>
          <span><span class="written">${t.title}</span>${t.due && html`<small>Due ${day(t.due)}</small>`}</span></label>${admin && html`<a class="icon-btn" href="#/edit/task/${t.id}" aria-label="Edit step">${icon('pencil')}</a>`}</li>`)}</ul>` : empty('No steps in the plan yet.', 'list-checks'))}
      ${section('Progress', add('update', 'Add update', id), updates.length ? html`<div class="updates">${updates.map((u) => html`<article><header><b>${u.progress}%</b><small>${member(u.author_id).name}, ${day(u.created)}</small>${canEdit(u) && html`<a class="icon-btn" href="#/edit/update/${u.id}" aria-label="Edit update">${icon('pencil')}</a>`}</header><p class="prose">${u.text}</p></article>`)}</div>` : empty('No progress reported yet.', 'trending-up'))}
      ${section('Meetings', admin && add('meeting', 'Add meeting', id), meetings.length ? meetings.map(meetingRow) : empty('No meetings for this project.', 'calendar-days'))}
      ${section('Photos', add('photo', 'Add photos', id), photos.length ? photoGrid(photos) : empty('No photos yet.', 'image'))}`,
    html`${cover(p)}<div>${status(p)}<h1>${p.title}</h1></div>`];
  },
  meetings() {
    const next = S.meetings.filter(upcoming);
    const past = S.meetings.filter((m) => !upcoming(m)).reverse();
    return ['Meetings', html`${me().admin && add('meeting', 'New meeting')}
      ${section('Coming up', '', next.length ? next.map(meetingRow) : empty('No meetings are scheduled.', 'calendar-days'))}
      ${past.length > 0 && section('Past', '', past.map(meetingRow))}`];
  },
  meeting(id) {
    const m = S.meetings.find((x) => x.id === id);
    return m && [m.title, html`
      <section><dl>${fact('Date', day(m.at))}${fact('Time', time(m.at))}${fact('Place', m.place)}${fact('Project', m.project_id && html`<a href="#/project/${m.project_id}">${project(m.project_id).title}</a>`)}</dl>${editLink('meeting', id)}</section>
      ${S.replies && (upcoming(m) || S.replies.some((r) => r.meeting_id === id)) && attendance(m)}
      ${section('Agenda', '', m.agenda ? html`<p class="prose">${m.agenda}</p>` : empty('No agenda yet.', 'file-text'))}
      ${section('Minutes', '', m.minutes ? html`<p class="prose">${m.minutes}</p>` : empty('No minutes yet.', 'file-text'))}`];
  },
  people() {
    return ['People', html`${me().admin && html`<div class="actions">${add('member', 'New member')}${link('cards', 'printer', 'Print all ID cards')}</div>`}
      <input id="search" type="search" placeholder="Search by name, position or ID" aria-label="Search people">
      <section id="list">${S.members.map(personRow)}</section>`];
  },
  member(id) {
    const m = member(id);
    if (!m) return;
    const self = id === S.me;
    const { admin } = me();
    const facts = [fact('Affiliation', m.affiliation), fact('Education', m.education), fact('Interests', m.interests), fact('Joined', m.joined && day(m.joined)), fact('Phone', m.phone), fact('Email', m.email),
      fact('Address', m.address), fact('Blood group', m.blood), fact('Emergency contact', m.emergency), fact('Card valid until', m.valid_until && day(m.valid_until))].filter(Boolean);
    return ['', html`<section class="profile">${avatar(m, true)}<h1>${m.name}</h1><p>${m.position}</p><code>${code(m)}</code>
        <div class="actions">${m.phone && html`<a class="btn quiet" href="tel:${m.phone}">${icon('phone')}Call</a>`}${m.email && html`<a class="btn quiet" href="mailto:${m.email}">${icon('mail')}Email</a>`}${(self || admin) && link(`cards/${id}`, 'id-card', 'ID card')}</div>
        <p class="prose">${m.bio}</p></section>
      ${facts.length > 0 && html`<section><dl>${facts}</dl></section>`}
      ${(self || admin) && html`<section class="menu"><label>${icon('camera')}Change photo<input type="file" accept="image/*" data-upload="members" data-id="${id}"></label>
        <a href="#/edit/member/${id}">${icon('pencil')}Edit profile</a>
        ${self ? html`${S.alert_key && html`<a href="#/alerts">${icon('bell')}Phone alerts</a>`}<a href="#/password">${icon('key-round')}Change password</a>${languageButton('')}<a href="privacy.html">${icon('shield-check')}Privacy and rules</a><button data-do="logout">${icon('log-out')}Sign out</button>`
          : m.active && html`<button data-do="reset" data-id="${id}">${icon('key-round')}Reset password</button><button data-do="deleteAccount" data-id="${id}">${icon('trash-2')}Delete account</button>`}</section>`}`];
  },
  photos: () => ['Photos', html`${add('photo', 'Add photos')}${S.photos.length ? photoGrid(S.photos) : empty('No photos yet.', 'image')}`],
  photo(id) {
    const p = S.photos.find((x) => x.id === id);
    if (!p) return;
    const at = S.photos.indexOf(p);
    const step = (to, name, label) => S.photos[to] && html`<button class="${name}" data-do="photo" data-id="${S.photos[to].id}" aria-label="${label}">${icon(name)}</button>`;
    return [p.caption || 'Photo', html`<div class="viewer"><img class="full" src="${db.photoUrl(p.file)}" alt="${p.caption || 'Photo'}">${step(at - 1, 'chevron-left', 'Previous photo')}${step(at + 1, 'chevron-right', 'Next photo')}</div>
      <p class="hint count">${at + 1} of ${S.photos.length}</p>
      <section><dl>${fact('Added by', member(p.author_id).name)}${fact('Date', day(p.created))}${fact('Project', p.project_id && html`<a href="#/project/${p.project_id}">${project(p.project_id).title}</a>`)}</dl>
      ${canEdit(p) && link(`edit/photo/${id}`, 'pencil', 'Edit or delete')}</section>`];
  },
  alerts() {
    if (!S.alert_key) return;
    const body = () => {
      if (inAndroidApp()) return html`<p>On Android, alerts come through Chrome. You set it up once, and you can keep using this app.</p>
        <ol><li>Tap the button below. NZINC opens in Chrome.</li><li>Sign in with your ID and password.</li><li>Tap <b>Turn on alerts</b>, then <b>Allow</b>.</li></ol>
        <a class="btn wide" href="${new URL('../#/alerts', location.href)}">${icon('bell')}Open in Chrome</a>`;
      if (alertsHere()) return html`<p>${icon('bell')} <b>Alerts are on for this device.</b></p><p>You will get an alert for each new notice and meeting.</p><button class="btn quiet" data-do="alertsOff">${icon('bell-off')}Turn off alerts</button>`;
      if (!canAlert()) return /iPhone|iPad/.test(navigator.userAgent) ? html`<p>On iPhone, alerts work after NZINC is on your Home Screen.</p>
        <ol><li>Open this page in Safari.</li><li>Tap <b>Share</b>, then <b>Add to Home Screen</b>.</li><li>Open NZINC from the Home Screen and sign in.</li><li>Tap your picture, then <b>Phone alerts</b>.</li></ol><p class="hint">Your iPhone needs iOS 16.4 or newer.</p>`
        : html`<p>This browser cannot show alerts. Please open NZINC in Chrome.</p>`;
      if (Notification.permission === 'denied') return html`<p>Alerts are blocked for NZINC on this device.</p><p>Open the settings of your browser or phone, find <b>Notifications</b>, allow NZINC, then open this page again.</p>`;
      return html`<p>Get an alert for each new notice and meeting, even when the app is closed.</p><button class="btn wide" data-do="alertsOn">${icon('bell')}Turn on alerts</button><p class="hint">If your phone asks, tap Allow.</p>`;
    };
    return ['Phone alerts', html`<section class="prose-list">${body()}</section>`];
  },
  org() {
    const o = S.org;
    return ['', html`<section class="profile">${logo()}<h1>${o.name}</h1><p>${o.full_name}</p><p class="prose">${o.about}</p></section>
      <section><dl>${fact('Registration no.', o.reg_no)}${fact('Address', o.address)}${fact('Phone', o.phone)}${fact('Email', o.email)}${fact('Website', /^https?:\/\//.test(o.website) ? html`<a href="${o.website}" rel="noopener" target="_blank">${o.website}</a>` : o.website)}${fact('ID cards signed by', o.signatory)}</dl></section>
      ${me().admin && html`<section class="menu"><a href="#/edit/org/1">${icon('pencil')}Edit details</a><label>${icon('image')}Change logo<input type="file" accept="image/*" data-upload="org" data-id="1"></label>${hasCards() && html`<label>${icon('signature')}${o.signature ? 'Change signature' : 'Add signature for ID cards'}<input type="file" accept="image/*" data-upload="org" data-column="signature" data-id="1"></label>`}<button data-do="backup">${icon('download')}Download backup</button></section>`}`];
  },
  create() {
    const item = (type, name, title, text) => html`<a href="#/new/${type}/">${icon(name)}<b>${title}</b><small>${text}</small></a>`;
    return ['Create', html`<div class="choices">${item('photo', 'camera', 'Photos', 'For a project or the gallery')}
      ${S.projects.length > 0 && item('update', 'trending-up', 'Progress update', 'How far a project has come')}
      ${me().admin && html`${S.notices && item('notice', 'megaphone', 'Notice or news', 'An announcement for everyone')}${item('project', 'folder-kanban', 'Project', 'Details, dates and lead')}${item('meeting', 'calendar-days', 'Meeting', 'Date, place and agenda')}
      ${S.projects.length > 0 && item('task', 'list-checks', 'Plan step', 'A task with a due date')}${item('member', 'user-plus', 'Member', 'Profile, ID and password')}
      ${hasCards() && html`<button data-do="website">${icon('download')}<b>From our website</b><small>News, projects and photos from nzinc.org.np</small></button>`}`}</div>`];
  },
  cards(id) {
    const { admin } = me();
    const list = id ? [member(id)] : S.members.filter((m) => m.active);
    if (!list[0] || (!admin && id !== S.me)) return;
    return [id ? 'ID card' : 'ID cards', html`<div class="actions"><button class="btn" data-do="print">${icon('printer')}Print or save as PDF</button></div>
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
    <div class="card"><header><img src="stripes.svg" alt="">${logo()}<div><b>${o.name}</b><small>${o.full_name}</small></div></header>
      <div class="face">${m.photo ? html`<img src="${db.photoUrl(m.photo)}" alt="">` : html`<span>${initials(m.name)}</span>`}
        <div><b class="who">${m.name}</b><span class="job">${m.position}</span><span class="no">${code(m)}</span>${m.valid_until && html`<small>Valid until ${day(m.valid_until, true)}</small>`}</div></div></div>
    <div class="card rear"><dl>${fact('ID', code(m))}${fact('Phone', m.phone)}${fact('Blood group', m.blood)}${fact('Joined', m.joined && day(m.joined, true))}${fact('Address', m.address)}${fact('Emergency', m.emergency)}</dl>
      ${m.card && html`<div class="qr">${new Raw(renderSVG(`${location.origin}${location.pathname}#/check/${m.card}`, { border: 0 }))}<small>Scan to check</small></div>`}
      <div class="sign">${o.signature && html`<img src="${db.photoUrl(o.signature)}" alt="">`}<span>${o.signatory}</span><small>Authorised signature</small></div>
      <p>If found, please return to ${o.name}${o.address && `, ${o.address}`}. ${contact}${o.reg_no && ` Regd. No. ${o.reg_no}`}</p></div></div>`;
};

// ---------- forms ----------
const options = {
  projects: () => S.projects.map((p) => [p.id, p.title]),
  members: () => S.members.map((m) => [m.id, m.name]),
  status: () => ['Planned', 'Active', 'On hold', 'Completed'].map((s) => [s, s]),
  blood: () => ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((s) => [s, s]),
};
// A name that starts with '=' is a heading.
// [name, label, input type, extra]; '!' marks a required field, '#' a field only an admin may change.
const FORMS = {
  project: ['projects', 'project', [['title!', 'Project name'], ['details', 'Details', 'textarea'], ['location', 'Location'], ['status!', 'Status', 'select', 'status'], ['starts', 'Start date', 'date'], ['ends', 'End date', 'date'], ['lead_id', 'Project lead', 'select', 'members']]],
  meeting: ['meetings', 'meeting', [['title!', 'Meeting title'], ['at!', 'Date and time', 'datetime-local'], ['place', 'Place or online link'], ['project_id', 'Project', 'select', 'projects'], ['agenda', 'Agenda', 'textarea'], ['minutes', 'Minutes', 'textarea']]],
  notice: ['notices', 'notice', [['title!', 'Title'], ['date!', 'Date', 'date'], ['text!', 'Message', 'textarea']]],
  task: ['tasks', 'plan step', [['project_id!', 'Project', 'select', 'projects'], ['title!', 'What needs to be done'], ['due', 'Due date', 'date']]],
  update: ['updates', 'progress update', [['project_id!', 'Project', 'select', 'projects'], ['progress!', 'Percent complete', 'number'], ['text!', 'What has been done', 'textarea']]],
  photo: ['photos', 'photos', [['caption', 'Caption'], ['project_id', 'Project', 'select', 'projects']]],
  member: ['members', 'member', [['name!#', 'Full name'], ['position#', 'Position'], ['phone', 'Phone', 'tel'], ['email', 'Email', 'email'],
    ['=', 'For the ID card'], ['blood', 'Blood group', 'select', 'blood'], ['emergency', 'Emergency contact (name and phone)'], ['address', 'Address'], ['joined#', 'Joined on', 'date'], ['valid_until#', 'ID card valid until', 'date'],
    ['=', 'About this person'], ['affiliation', 'Affiliation (university or organization)'], ['education', 'Highest qualification and subject'], ['interests', 'Research or work interests'], ['bio', 'Short biography', 'textarea'],
    ['=#', 'Access'], ['admin#', 'Admin: can manage projects, meetings and people', 'checkbox'], ['active#', 'Active: can sign in', 'checkbox']]],
  org: ['org', 'organization', [['name!', 'Short name'], ['full_name', 'Full name'], ['about', 'About', 'textarea'], ['reg_no', 'Registration number'], ['address', 'Address'], ['phone', 'Phone', 'tel'], ['email', 'Email', 'email'], ['website', 'Website', 'text'], ['signatory', 'Name of the person who signs ID cards']]],
};

function field([spec, label, type = 'text', source], row) {
  if (spec.startsWith('=')) return html`<h2>${label}</h2>`;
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
  const row = id ? (table === 'org' ? S.org : S[table].find((r) => r.id === id)) : { project_id: projectId, status: 'Planned', active: true, date: localNow().slice(0, 10), progress: projectId ? progress(projectId) : 0 };
  const allowed = admin || (id ? row?.author_id === S.me || (type === 'member' && id === S.me) : ['photo', 'update'].includes(type));
  if (!row || !allowed) return;
  return [`${id ? 'Edit' : 'New'} ${noun}`, html`<form data-form="${type}" data-id="${id}">
    ${type === 'photo' && !id && html`<label>Photos<input type="file" name="files" accept="image/*" multiple required></label>`}
    ${fields.filter(([spec]) => (admin || !spec.includes('#')) && (spec !== 'date!' || hasCards())).map((f) => field(f, row))}
    ${type === 'notice' && html`<label>${row.file ? 'Replace photo' : 'Photo'}<input type="file" name="photo" accept="image/*"></label>`}
    <button class="btn wide">Save</button>
    ${id && !['member', 'org'].includes(type) && html`<button type="button" class="btn danger wide" data-do="delete" data-type="${type}" data-id="${id}">Delete</button>`}</form>`];
}

// The public news, projects and photos of nzinc.org.np, copied into docs/website by hand.
const inApp = (x) => ({ notice: S.notices, project: S.projects, photo: S.photos }[x.type].some((r) => (r.title ?? r.caption) === x.title));
const websiteItems = async () => {
  const res = await fetch('website/pack.json');
  if (!res.ok) throw new Error('The website news could not be loaded. Try again.');
  await refresh();
  return (await res.json()).filter((x) => !inApp(x));
};
async function addWebsiteItems(form) {
  const chosen = new FormData(form).getAll('item');
  const list = (await websiteItems()).filter((x) => chosen.includes(x.title));
  let added = 0;
  try {
    for (const x of list) {
      toast(`Adding ${added + 1} of ${list.length}`);
      let file = null;
      if (x.photo) {
        const res = await fetch(`website/${x.photo}.jpg`);
        if (!res.ok) throw new Error('A photo could not be loaded.');
        file = await db.upload(await res.blob());
      }
      if (x.type === 'notice') await db.insert('notices', { title: x.title, text: x.text, date: x.date, file });
      if (x.type === 'project') await db.insert('projects', { title: x.title, details: x.text, status: 'Active' });
      if (x.type === 'photo') await db.insert('photos', { caption: x.title, file });
      added++;
    }
  } catch (e) { throw new Error(`${added} of ${list.length} added. ${e.message} Press the button again to add the rest.`); }
  await refresh();
  toast(`${added} added.`);
  go('home');
}

async function submit(form) {
  const { form: type, id } = form.dataset;
  if (type === 'website') return addWebsiteItems(form);
  const data = Object.fromEntries(new FormData(form));
  if (type === 'login') { await db.signIn(data.id, data.password); await refresh(); if (location.hash !== '#/alerts') history.replaceState(null, '', '#/home'); return render(); }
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
  const photo = form.elements.photo?.files[0];
  if (photo) body.file = await db.upload(await toJpeg(photo));
  let savedId;
  try { savedId = id ? await db.update(table, id, body) ?? id : await db.insert(table, body); } catch (e) { if (photo) db.removeFiles([body.file]); throw e; }
  const old = photo && id && S[table].find((r) => r.id === Number(id)).file;
  if (old) await db.removeFiles([old]);
  await refresh();
  toast('Saved.');
  const target = { task: `project/${body.project_id}`, update: `project/${body.project_id}`, org: 'org' }[type];
  go(target ?? `${type}/${savedId}`);
}

const passwordScreen = ({ id, password }) => page('Sign-in details', html`<p>Give these to ${member(id).name}. The password is shown only once, so write it down now.</p>
  <dl class="secret">${fact('ID', html`<code>${code(member(id))}</code>`)}${fact('Password', html`<code>${password}</code>`)}</dl>
  <p class="hint">They can choose their own password after signing in.</p><a class="btn wide" href="#/member/${id}">Done</a>`);

const actions = {
  async website() {
    const items = await websiteItems();
    const group = (type, title) => items.some((x) => x.type === type) && html`<h2>${title}</h2>${items.filter((x) => x.type === type).map((x) => html`<label class="check"><input type="checkbox" name="item" value="${x.title}" checked>
      ${x.photo && html`<img class="thumb" src="website/${x.photo}.jpg" alt="">`}<span class="written">${x.title}</span></label>`)}`;
    page('From our website', items.length ? html`<p>Untick anything you do not want. Everyone in the app will see the rest.</p>
      <form data-form="website">${group('notice', 'News')}${group('project', 'Projects')}${group('photo', 'Photos')}<button class="btn wide">Add to the app</button></form>` : empty('Everything from the website is already in the app.'));
    scrollTo(0, 0);
  },
  print: () => (window.NzincAndroid ?? window).print(), // NzincAndroid exists only inside the Android app
  async reply({ id, coming }) {
    await db.rpc('reply', { meeting: Number(id), coming: coming === 'true' });
    await refresh();
    toast('Your answer is saved.');
    const y = scrollY;
    render();
    scrollTo(0, y);
  },
  retry: () => location.reload(),
  language() { localStorage.lang = NE ? 'en' : 'ne'; location.reload(); },
  photo: ({ id }) => go(`photo/${id}`),
  noAlerts() { localStorage.noAlerts = 1; render(); },
  async alertsOn() {
    // Asked first, because phones allow the question only straight after a tap.
    if (await Notification.requestPermission() === 'granted') {
      try { await connectAlerts(); } catch (e) {
        if (e instanceof DOMException) throw new Error('This phone could not connect to the alert service. Check your internet and try again.');
        throw e;
      }
      await refresh();
      toast('Alerts are on. A first alert is on its way.');
    }
    render();
  },
  async alertsOff() { await disconnectAlerts(); await refresh(); toast('Alerts are off for this device.'); render(); },
  async logout() { await disconnectAlerts().catch(() => {}); await db.signOut(); S = null; signInScreen(); },
  async reset({ id }) {
    if (!confirm(t('Reset this password? The member will be signed out everywhere.'))) return;
    passwordScreen(await db.rpc('reset_password', { member_id: Number(id) }));
  },
  async deleteAccount({ id }) {
    if (!confirm(t('Delete this account with its profile and sign-in? This cannot be undone.'))) return;
    const { photo } = member(Number(id));
    await db.rpc('delete_account', { member_id: Number(id) });
    if (photo) await db.removeFiles([photo]);
    await refresh();
    toast('Deleted.');
    go('people');
  },
  async backup() {
    await refresh();
    localStorage.backup = Date.now();
    render();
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
    if (!confirm(t(type === 'project' ? 'Delete this project with its plan, updates and photos? This cannot be undone.' : 'Delete this? This cannot be undone.'))) return;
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
const TABS = [['home', 'Home', 'house'], ['projects', 'Projects', 'folder-kanban'], ['create', 'Create', 'plus'], ['meetings', 'Meetings', 'calendar-days'], ['people', 'People', 'users']];
const TAB_OF = { notice: 'home', notices: 'home', project: 'projects', meeting: 'meetings', member: 'people', cards: 'people', password: 'people', alerts: 'people', new: 'create' };
function page(title, body, picture) {
  const at = location.hash.split('/')[1] || 'home';
  const top = TABS.some(([t]) => t === at);
  document.title = title ? `${title} | ${S.org.name}` : S.org.name;
  $app.innerHTML = html`<header class="top ${picture ? 'over' : ''}">${top ? html`<a class="brand" href="#/org">${logo()}${S.org.name}</a>` : html`<button class="back" data-do="back">${icon('arrow-left')}Back</button>`}
      <a href="#/member/${S.me}" aria-label="My profile">${avatar(me())}</a></header>
    ${picture && html`<div class="picture ${at}">${picture}</div>`}
    <main class="page-${at}">${title && html`<h1>${title}</h1>`}${body}</main>
    <nav>${TABS.map(([t, label, name]) => html`<a href="#/${t}" class="${t}" ${t === (TAB_OF[at] ?? at) ? new Raw('aria-current="page"') : ''}>${icon(name)}<span>${label}</span></a>`)}</nav>`.s;
}
actions.back = () => (history.length > 1 ? history.back() : go('home'));

function render() {
  if (!S) return;
  const [, name = 'home', a, b] = location.hash.split('/');
  const args = ['new', 'edit'].includes(name) ? [a, b] : [Number(a) || undefined];
  const result = Object.hasOwn(screens, name) && screens[name](...args);
  page(...(result || [t('Not found'), html`<p>This page does not exist, or you do not have access to it.</p><a class="btn" href="#/home">Go to Home</a>`]));
  scrollTo(0, 0);
}
function go(to) {
  // Replaces the form in the history, so Back does not reopen a form that was already saved.
  history.replaceState(null, '', `#/${to}`);
  render();
}
function installHint() {
  if (window.NzincAndroid || location.hash === '#/alerts' || matchMedia('(display-mode: standalone)').matches) return '';
  if (/Android/.test(navigator.userAgent)) return html`<a class="btn quiet" href="nzinc.apk" download>${icon('download')}Download the Android app</a>`;
  if (/iPhone|iPad/.test(navigator.userAgent)) return html`<p class="hint">To install: tap Share in Safari, then Add to Home Screen.</p>`;
}
function signInScreen() {
  document.title = 'NZINC';
  $app.innerHTML = html`<div class="picture signin-picture"><img src="fish.webp" alt=""></div><main class="signin"><img class="logo" src="icon-192.png" alt=""><div><h1>NZINC</h1><p>Nepal Zebrafish in Nature Center</p></div>
    <form data-form="login"><label>Member ID<input name="id" autocomplete="username" autocapitalize="characters" placeholder="NZINC-0001" required></label>
    <label>Password<input name="password" type="password" autocomplete="current-password" required></label><button class="btn wide">Sign in</button></form>
    <p class="hint">No ID yet? Ask your NZINC admin to create one for you.</p>${installHint()}${languageButton('btn quiet')}<a href="privacy.html">Privacy and rules</a></main>`.s;
}

// What anyone sees after scanning the QR code on an ID card.
const checkCode = () => /^#\/check\/([0-9a-f-]{36})$/.exec(location.hash)?.[1];
async function checkScreen() {
  const show = (body) => { $app.innerHTML = html`<main class="signin verify"><img class="logo" src="icon-192.png" alt="">${body}</main>`.s; };
  document.title = 'NZINC ID card check';
  show(html`<p>Checking this ID card</p>`);
  let m;
  try { m = await db.checkCard(checkCode()); } catch (e) { return show(html`<p>${e.message}</p><button class="btn" data-do="retry">Try again</button>`); }
  const expired = m?.valid_until < localNow().slice(0, 10);
  const valid = m?.active && !expired;
  show(html`<div class="result ${valid ? 'valid' : ''}">${icon(valid ? 'shield-check' : 'shield-x')}<h1>${valid ? 'Valid ID card' : !m ? 'Unknown ID card' : expired ? 'Expired ID card' : 'Not an active member'}</h1></div>
    ${m && html`<section><dl>${fact('Name', m.name)}${fact('Position', m.position)}${fact('ID', code(m))}${fact('Valid until', m.valid_until && day(m.valid_until))}${fact('Organization', m.full_name || m.org)}</dl></section>
    <p class="hint">Check that the name and photo on the card match the person.</p>`}<a href="./">Open the NZINC app</a>`);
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

addEventListener('hashchange', () => { if (checkCode()) return checkScreen(); if (S) { render(); refresh().then(() => { if (!document.querySelector('form, .secret, #search')) { const y = scrollY; render(); scrollTo(0, y); } }).catch((e) => { if (e instanceof db.SignedOut) failed(e); }); } });
document.addEventListener('submit', (e) => {
  e.preventDefault();
  guard(e.target.querySelector('button:not([type])'), () => submit(e.target));
});
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-do]');
  if (el) guard(el, () => actions[el.dataset.do](el.dataset));
});
let touch;
document.addEventListener('touchstart', (e) => { touch = e.touches.length === 1 && e.target.closest('.viewer') ? e.touches[0] : null; }, { passive: true });
document.addEventListener('touchend', (e) => {
  if (!touch) return;
  const [dx, dy] = [e.changedTouches[0].clientX - touch.clientX, e.changedTouches[0].clientY - touch.clientY];
  if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) document.querySelector(dx > 0 ? '.viewer .chevron-left' : '.viewer .chevron-right')?.click();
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
    const column = el.dataset.column ?? (table === 'org' ? 'logo' : 'photo');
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

// Someone tapped an alert while the app was open. A half-filled form is left alone.
navigator.serviceWorker?.addEventListener('message', ({ data }) => guard(null, async () => {
  if (!S || document.querySelector('form, .secret')) return;
  await refresh();
  location.hash = `#/${data}`;
}));

// Phones keep the app open for days, so it checks for new code and new information whenever someone returns to it.
const CODE = ['./', 'app.js', 'backend.js', 'qr.js', 'config.js', 'ne.js', 'style.css', 'icons.svg'];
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
else if (checkCode()) checkScreen();
else if (!db.signedIn()) signInScreen();
else {
  refresh().then(() => {
    render();
    // Browsers sometimes replace a device's address, so it is checked at each start.
    if (S.alert_key && alertsHere()) connectAlerts().catch(console.warn);
  }).catch((e) => {
    if (e instanceof db.SignedOut) return failed(e);
    $app.innerHTML = '<main><h1>NZINC</h1><button class="btn" data-do="retry">Try again</button></main>';
    toast(e.message);
  });
}
