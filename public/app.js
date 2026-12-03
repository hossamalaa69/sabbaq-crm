'use strict';

const STATUSES = [
  { name: 'New', color: '#9aa0a6' },
  { name: 'Contacted', color: '#f2a600' },
  { name: 'Not Reachable', color: '#5f6368' },
  { name: 'Scheduled', color: '#257de0' },
  { name: 'Meeting Done', color: '#00b894' },
  { name: 'No-Show', color: '#f47230' },
  { name: 'Cancelled', color: '#ec4647' },
  { name: 'Interested', color: '#6a4ce2' },
  { name: 'Not Interested', color: '#a8577a' },
  { name: 'Won', color: '#0aac23' },
];
const COLOR = Object.fromEntries(STATUSES.map((s) => [s.name, s.color]));
const POLL_MS = 10000;

const state = { data: null, rev: 0, sort: { key: 'updatedAt', desc: true }, page: 1, pageSize: Number(localStorage.getItem('crm.pageSize') ?? 20), pendingRender: false, lastSync: 0, editing: null, seen: {} };
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);

// ---------- auth ----------
const auth = {
  get token() { return localStorage.getItem('crm.auth'); },
  get who() { return localStorage.getItem('crm.who') || 'Someone'; },
  save(user, pass, who) {
    localStorage.setItem('crm.auth', btoa(unescape(encodeURIComponent(`${user}:${pass}`))));
    localStorage.setItem('crm.who', who);
  },
  clear() { localStorage.removeItem('crm.auth'); },
};

async function api(method, body, token = auth.token) {
  const res = await fetch('/api/clients', {
    method,
    headers: { 'Content-Type': 'application/json', 'x-auth': token || '' },
    body: body ? JSON.stringify({ ...body, by: auth.who }) : undefined,
    cache: 'no-store',
  });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) { showLogin('Session expired — please sign in again.'); throw new Error('unauthorized'); }
  if (!res.ok) throw Object.assign(new Error(json.error || `Request failed (${res.status})`), { field: json.field });
  return json;
}

function showLogin(msg) {
  auth.clear();
  $('#app').hidden = true;
  $('#login').hidden = false;
  const err = $('#loginError');
  err.hidden = !msg;
  err.textContent = msg || '';
  const f = $('#loginForm');
  f.who.value = localStorage.getItem('crm.who') || '';
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const btn = f.querySelector('button');
  btn.disabled = true;
  const token = btoa(unescape(encodeURIComponent(`${f.user.value.trim()}:${f.pass.value}`)));
  try {
    const res = await fetch('/api/clients', { headers: { 'x-auth': token }, cache: 'no-store' });
    if (res.status === 401) throw new Error('Wrong username or password');
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Server error');
    auth.save(f.user.value.trim(), f.pass.value, f.who.value.trim());
    f.pass.value = '';
    $('#login').hidden = true;
    start(await res.json());
  } catch (err) {
    $('#loginError').hidden = false;
    $('#loginError').textContent = err.message;
  } finally { btn.disabled = false; }
});

$('#logout').addEventListener('click', () => { stopPolling(); showLogin(); });

// ---------- data sync ----------
let pollTimer = null;
function stopPolling() { clearInterval(pollTimer); pollTimer = null; }

function start(data) {
  $('#app').hidden = false;
  $('#whoami').textContent = `Signed in as ${auth.who}`;
  apply(data, false);
  stopPolling();
  pollTimer = setInterval(poll, POLL_MS);
}

async function poll() {
  if (document.hidden) return;
  const live = $('#live');
  live.classList.add('syncing');
  try {
    apply(await api('GET'), true);
    live.classList.remove('stale');
  } catch (e) {
    if (e.message !== 'unauthorized') live.classList.add('stale');
  } finally { live.classList.remove('syncing'); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && pollTimer) poll(); });

function apply(data, flash) {
  state.lastSync = Date.now();
  if (state.data && (data.rev || 0) < state.rev) return; // older copy than what we already have
  const changed = [];
  if (flash && state.data) {
    for (const c of data.clients) if (state.seen[c.id] && state.seen[c.id] !== c.updatedAt) changed.push(c.id);
  }
  state.seen = Object.fromEntries(data.clients.map((c) => [c.id, c.updatedAt]));
  const same = state.data && data.rev === state.rev;
  state.data = data;
  state.rev = data.rev || 0;
  if (!same) render(changed);
  updateLive();
}

function updateLive() {
  const s = Math.round((Date.now() - state.lastSync) / 1000);
  $('#live span').textContent = s < 5 ? 'Live · just now' : `Live · ${s}s ago`;
}
setInterval(() => state.data && updateLive(), 1000);

// onFieldError(field, message): lets the edit form show a server error under the right input
async function mutate(body, okMsg, onFieldError) {
  try {
    const data = await api('POST', body);
    apply(data, false);
    if (okMsg) toast(okMsg);
    return true;
  } catch (e) {
    if (e.field && onFieldError) onFieldError(e.field, e.message);
    else if (e.message !== 'unauthorized') toast(e.message, true);
    render(); // revert any inline control to the stored value
    return false;
  }
}

// ---------- helpers ----------
const fmtDate = (v) => (v ? new Date(v).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '');
function ago(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
function phoneLinks(phone) {
  if (!phone) return '<span class="muted">—</span>';
  const digits = phone.replace(/\D/g, '');
  return `<a href="tel:${esc(phone)}">${esc(phone)}</a><a class="wa" href="https://wa.me/${digits}" target="_blank" rel="noopener">WhatsApp ↗</a>`;
}
const pill = (s) => `<span class="pill" style="--c:${COLOR[s] || '#999'}"><span class="dot"></span>${esc(s)}</span>`;
function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (err ? ' err' : '');
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), err ? 5000 : 2200);
}
const isMeetingBooked = (c) => Boolean(c.meetingAt);
// Same rules as lib/phone.js on the server: 0501234567 / 966501234567 / +966 50 123 4567 are one number
function normalizePhone(raw) {
  let p = String(raw || '').trim().replace(/[\s\-().]/g, '');
  if (!p) return '';
  if (p.startsWith('00')) p = '+' + p.slice(2);
  if (/^05\d{8}$/.test(p)) return '+966' + p.slice(1);
  if (/^5\d{8}$/.test(p)) return '+966' + p;
  if (/^9665\d{8}$/.test(p)) return '+' + p;
  if (/^01\d{9}$/.test(p)) return '+20' + p.slice(1);
  if (/^1\d{9}$/.test(p)) return '+20' + p;
  if (/^20 ?1\d{9}$/.test(p)) return '+' + p;
  return p;
}
const phoneKey = (raw) => normalizePhone(raw).replace(/\D/g, '');
const citiesOf = (c) => (c.city || '').split('-').map((s) => s.trim()).filter(Boolean);

// ---------- rendering ----------
function render(changedIds = []) {
  if (!state.data) return;
  renderKpis();
  renderCharts();
  renderMeetings();
  renderFilters();
  renderActivity();
  // Don't rebuild the table under someone's cursor; do it once they leave the control.
  if ($('#table').contains(document.activeElement)) { state.pendingRender = true; return; }
  renderTable(changedIds);
}
$('#table').addEventListener('focusout', () => setTimeout(() => {
  if (state.pendingRender && !$('#table').contains(document.activeElement)) { state.pendingRender = false; renderTable(); }
}, 0));

function counts() {
  const cs = state.data.clients;
  const by = Object.fromEntries(STATUSES.map((s) => [s.name, 0]));
  cs.forEach((c) => (by[c.status] = (by[c.status] || 0) + 1));
  const now = Date.now();
  return {
    total: cs.length,
    by,
    reached: cs.filter((c) => c.status !== 'New').length,
    reachable: cs.filter((c) => !['New', 'Not Reachable'].includes(c.status)).length,
    meetings: cs.filter(isMeetingBooked).length,
    upcoming: cs.filter((c) => c.status === 'Scheduled' && c.meetingAt && new Date(c.meetingAt) >= now).length,
    interested: by['Interested'] + by['Won'],
    won: by['Won'],
    notInterested: by['Not Interested'],
  };
}

function renderKpis() {
  const k = counts();
  const tiles = [
    ['Total clients', k.total, `${k.by['New']} not contacted yet`],
    ['Contacted', k.reached, `${pct(k.reached, k.total)}% of clients`],
    ['Meetings booked', k.meetings, `${k.upcoming} upcoming`],
    ['No-shows / cancelled', k.by['No-Show'] + k.by['Cancelled'], `of ${k.meetings} meetings`],
    ['Interested', k.interested, `${pct(k.interested, k.total)}% of clients`],
    ['Won', k.won, `${pct(k.won, k.total)}% of clients`],
  ];
  $('#kpis').innerHTML = tiles.map(([l, v, s]) => `<div class="kpi"><div class="label">${l}</div><div class="value">${v}</div><div class="sub">${s}</div></div>`).join('');
}

function bars(rows, total) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return rows.map((r) => {
    const p = pct(r.n, total);
    return `<div class="bar-row" title="${esc(r.label)}: ${r.n} of ${total} clients (${p}%)">
      <span class="name">${r.html || esc(r.label)}</span>
      <span class="bar-track"><span class="bar-fill" style="width:${(r.n / (r.scaleToTotal ? total : max)) * 100}%"></span></span>
      <span class="val"><b>${p}%</b> · ${r.n}</span></div>`;
  }).join('');
}

function renderCharts() {
  const k = counts();
  $('#rates').innerHTML = bars([
    { label: 'Contacted', n: k.reached },
    { label: 'Reachable', n: k.reachable },
    { label: 'Meeting booked', n: k.meetings },
    { label: 'Interested', n: k.interested },
    { label: 'Won', n: k.won },
    { label: 'Not interested', n: k.notInterested },
  ].map((r) => ({ ...r, scaleToTotal: true })), k.total);
  $('#statusChart').innerHTML = bars(STATUSES.map((s) => ({ label: s.name, n: k.by[s.name] || 0, html: pill(s.name) })), k.total);
}

function renderMeetings() {
  const now = Date.now();
  const sched = state.data.clients.filter((c) => c.status === 'Scheduled' && c.meetingAt)
    .sort((a, b) => a.meetingAt.localeCompare(b.meetingAt));
  const overdue = sched.filter((c) => new Date(c.meetingAt) < now);
  const upcoming = sched.filter((c) => new Date(c.meetingAt) >= now);
  const item = (c, late) => `<div class="meeting${late ? ' overdue' : ''}" data-id="${c.id}">
      <span class="when">${esc(fmtDate(c.meetingAt))}</span><span>${esc(c.name)}</span>
      ${late ? '<span class="hint">⚠ Meeting time passed — update status (Meeting Done / No-Show / Cancelled)</span>' : ''}</div>`;
  let html = '';
  if (overdue.length) html += `<h4>Needs update (${overdue.length})</h4>` + overdue.map((c) => item(c, true)).join('');
  html += `<h4>Upcoming (${upcoming.length})</h4>` + (upcoming.length ? upcoming.map((c) => item(c)).join('') : '<div class="empty">No upcoming meetings.</div>');
  $('#meetings').innerHTML = html;
}
$('#meetings').addEventListener('click', (e) => {
  const m = e.target.closest('.meeting');
  if (m) openEditor(state.data.clients.find((c) => c.id === m.dataset.id));
});

function renderFilters() {
  const fS = $('#fStatus');
  if (fS.options.length === 1) fS.insertAdjacentHTML('beforeend', STATUSES.map((s) => `<option>${s.name}</option>`).join(''));
  const fC = $('#fCity');
  const cities = [...new Set(state.data.clients.flatMap(citiesOf))].sort();
  const cur = fC.value;
  fC.innerHTML = '<option value="">All cities</option>' + cities.map((c) => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('');
}

function filtered() {
  const q = $('#q').value.trim().toLowerCase();
  const st = $('#fStatus').value;
  const city = $('#fCity').value;
  const order = Object.fromEntries(STATUSES.map((s, i) => [s.name, i]));
  const { key, desc } = state.sort;
  return state.data.clients
    .filter((c) => !st || c.status === st)
    .filter((c) => !city || citiesOf(c).includes(city))
    .filter((c) => !q || [c.name, c.phone, c.city, c.notes, c.result].join(' ').toLowerCase().includes(q))
    .sort((a, b) => {
      let r = key === 'status' ? order[a.status] - order[b.status] : String(a[key] || '').localeCompare(String(b[key] || ''));
      if (key === 'meetingAt' && !a.meetingAt !== !b.meetingAt) return a.meetingAt ? -1 : 1; // empties last
      return desc ? -r : r;
    });
}

function renderPager(total) {
  const size = state.pageSize || total || 1;
  const pages = Math.max(1, Math.ceil(total / size));
  state.page = Math.min(Math.max(1, state.page), pages); // stay valid when live updates shrink the list
  const from = total ? (state.page - 1) * size + 1 : 0;
  const to = Math.min(total, state.page * size);
  $('#pageInfo').textContent = `Showing ${from}–${to} of ${total}`;
  $('#prevPage').disabled = state.page <= 1;
  $('#nextPage').disabled = state.page >= pages;
  // Page numbers: first, last, and a window around the current page
  const nums = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - state.page) <= 1) nums.push(p);
    else if (nums[nums.length - 1] !== '…') nums.push('…');
  }
  $('#pageNums').innerHTML = pages > 1 ? nums.map((p) => (p === '…' ? '<span class="muted">…</span>'
    : `<button class="btn small${p === state.page ? ' current' : ''}" data-page="${p}" ${p === state.page ? 'aria-current="page"' : ''}>${p}</button>`)).join('') : '';
  $('#pageSize').value = String(state.pageSize);
  return [(state.page - 1) * size, to];
}

function renderTable(changedIds = []) {
  const all = filtered();
  $('#count').textContent = `${all.length} of ${state.data.clients.length}`;
  const list = all.slice(...renderPager(all.length));
  document.querySelectorAll('#table th[data-sort]').forEach((th) => {
    th.classList.toggle('sorted', th.dataset.sort === state.sort.key);
    th.classList.toggle('desc', th.dataset.sort === state.sort.key && state.sort.desc);
  });
  const opts = (cur) => STATUSES.map((s) => `<option ${s.name === cur ? 'selected' : ''}>${s.name}</option>`).join('');
  $('#table tbody').innerHTML = list.map((c) => `
    <tr data-id="${c.id}" class="${changedIds.includes(c.id) ? 'flash' : ''}">
      <td>${esc(c.name)}</td>
      <td>${esc(c.city)}</td>
      <td class="contact">${phoneLinks(c.phone)}</td>
      <td><select class="status-select" data-field="status" style="--c:${COLOR[c.status] || '#999'}" aria-label="Status">${opts(c.status)}</select></td>
      <td class="meeting-cell">${c.meetingAt ? `<span class="when">${esc(fmtDate(c.meetingAt))}</span>` : '<span class="muted">—</span>'}
        <button class="btn small" data-meeting aria-label="${c.meetingAt ? 'Change' : 'Set'} meeting for ${esc(c.name)}">${c.meetingAt ? 'Change' : 'Set'}</button></td>
      <td class="notes">${c.result ? `<div class="result">${esc(c.result)}</div>` : ''}${c.notes ? `<div class="note">${esc(c.notes)}</div>` : ''}</td>
      <td class="updated" title="${esc(new Date(c.updatedAt).toLocaleString('en-GB'))}">${esc(ago(c.updatedAt))}<br>by ${esc(c.updatedBy || '—')}</td>
      <td><button class="btn small" data-edit>Edit</button></td>
    </tr>`).join('') || '<tr><td colspan="8" class="muted">No clients match these filters.</td></tr>';
}

function renderActivity() {
  const items = (state.data.activity || []).slice(0, 200);
  $('#activity').innerHTML = items.map((a) => `<li><time title="${esc(new Date(a.at).toLocaleString('en-GB'))}">${esc(fmtDate(a.at))}</time><span class="by">${esc(a.by)}</span><span>${esc(a.text)}</span></li>`).join('')
    || '<li class="muted">No activity yet.</li>';
}

// ---------- table interactions ----------
const toFirstPage = () => { state.page = 1; renderTable(); };
['input', 'change'].forEach((ev) => $('#q').addEventListener(ev, toFirstPage));
$('#fStatus').addEventListener('change', toFirstPage);
$('#fCity').addEventListener('change', toFirstPage);
document.querySelectorAll('#table th[data-sort]').forEach((th) => th.addEventListener('click', () => {
  const key = th.dataset.sort;
  state.sort = { key, desc: state.sort.key === key ? !state.sort.desc : key === 'updatedAt' };
  toFirstPage();
}));

// Pagination
const goPage = (p) => { state.page = p; renderTable(); $('#table').scrollIntoView({ block: 'nearest' }); };
$('#prevPage').addEventListener('click', () => goPage(state.page - 1));
$('#nextPage').addEventListener('click', () => goPage(state.page + 1));
$('#pageNums').addEventListener('click', (e) => { const b = e.target.closest('[data-page]'); if (b) goPage(Number(b.dataset.page)); });
$('#pageSize').addEventListener('change', (e) => {
  state.pageSize = Number(e.target.value);
  localStorage.setItem('crm.pageSize', state.pageSize);
  toFirstPage();
});

const rowClient = (el) => state.data.clients.find((x) => x.id === el.closest('tr').dataset.id);

// Status dropdown: save as soon as a new option is picked.
$('#table tbody').addEventListener('change', (e) => {
  const el = e.target.closest('[data-field="status"]');
  if (!el) return;
  const c = rowClient(el);
  if (el.value === 'Scheduled' && !c.meetingAt) {
    // A scheduled meeting needs a date: ask for it in the editor.
    openEditor(c, { status: 'Scheduled' }, 'meetingAt');
    return;
  }
  el.blur();
  mutate({ action: 'update', id: c.id, changes: { status: el.value } }, 'Saved');
});

// Meeting date/time is edited in the dialog (explicit Save button). Editing it inline breaks on
// some browsers (e.g. Chrome on Linux opens the picker as a separate window and steals focus).
$('#table tbody').addEventListener('click', (e) => {
  if (e.target.closest('[data-meeting]')) return openEditor(rowClient(e.target), {}, 'meetingAt');
  if (e.target.closest('[data-edit]')) openEditor(rowClient(e.target));
});

// ---------- editor ----------
const editForm = $('#editForm');
editForm.status.innerHTML = STATUSES.map((s) => `<option>${s.name}</option>`).join('');

function openEditor(client, preset = {}, focusField = 'name') {
  state.editing = client ? client.id : null;
  const c = { name: '', city: '', phone: '', status: 'New', meetingAt: '', notes: '', result: '', ...(client || {}), ...preset };
  $('#editTitle').textContent = client ? `Edit · ${client.name}` : 'Add client';
  $('#deleteBtn').hidden = !client;
  $('#editError').hidden = true;
  clearFieldError('phone');
  for (const k of ['name', 'city', 'phone', 'status', 'meetingAt', 'notes', 'result']) editForm[k].value = c[k] || '';
  $('#editor').hidden = false;
  editForm[focusField].focus();
}
function showFieldError(field, message) {
  const input = editForm[field];
  const box = $(`#${field}Error`);
  if (!input || !box) { $('#editError').hidden = false; $('#editError').textContent = message; return; }
  input.setAttribute('aria-invalid', 'true');
  box.textContent = message;
  box.hidden = false;
  input.focus();
}
function clearFieldError(field) {
  editForm[field].removeAttribute('aria-invalid');
  $(`#${field}Error`).hidden = true;
}
editForm.phone.addEventListener('input', () => clearFieldError('phone'));

function closeEditor() { $('#editor').hidden = true; state.editing = null; render(); }

$('#addBtn').addEventListener('click', () => openEditor(null));
$('#editor').addEventListener('click', (e) => { if (e.target.id === 'editor' || e.target.closest('[data-close]')) closeEditor(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#editor').hidden) closeEditor(); });

editForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = editForm;
  if (f.status.value === 'Scheduled' && !f.meetingAt.value) {
    $('#editError').hidden = false;
    $('#editError').textContent = 'Please pick the meeting date & time for a Scheduled client.';
    f.meetingAt.focus();
    return;
  }
  const fields = {
    name: f.name.value, city: f.city.value, phone: f.phone.value,
    status: f.status.value, meetingAt: f.meetingAt.value, notes: f.notes.value, result: f.result.value,
  };
  const before = state.data.clients.find((c) => c.id === state.editing);
  // Refuse a phone number that another client already has (the server checks again on save)
  const key = phoneKey(fields.phone);
  const dup = key && (!before || phoneKey(before.phone) !== key) && state.data.clients.find((c) => c.id !== state.editing && phoneKey(c.phone) === key);
  if (dup) return showFieldError('phone', `This number already exists for client "${dup.name}"`);
  if (fields.meetingAt && fields.meetingAt !== (before && before.meetingAt) && ['New', 'Contacted'].includes(fields.status)) {
    fields.status = 'Scheduled'; // booking a meeting moves the client to Scheduled
  }
  const btn = f.querySelector('[type=submit]');
  btn.disabled = true;
  const ok = state.editing
    ? await mutate({ action: 'update', id: state.editing, changes: fields }, 'Saved', showFieldError)
    : await mutate({ action: 'add', client: fields }, 'Client added', showFieldError);
  btn.disabled = false;
  if (ok) closeEditor();
});

$('#deleteBtn').addEventListener('click', async () => {
  const c = state.data.clients.find((x) => x.id === state.editing);
  if (!c || !confirm(`Delete "${c.name}"? This can't be undone.`)) return;
  if (await mutate({ action: 'delete', id: c.id }, 'Client deleted')) closeEditor();
});

// ---------- boot ----------
(async function boot() {
  if (!auth.token) return showLogin();
  try { start(await api('GET')); } catch (e) { if (e.message !== 'unauthorized') { showLogin(e.message); } }
})();
