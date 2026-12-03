// GET  /api/clients               -> { rev, clients, activity }
// POST /api/clients { action, ... } -> same, after applying the change
//   action "update": { id, changes }   action "add": { client }   action "delete": { id }
// Every request must carry the header  x-auth: base64("user:password")
const crypto = require('crypto');
const store = require('../lib/store');
const { normalizePhone, phoneKey } = require('../lib/phone');

const USER = process.env.APP_USER || 'sabbaq';
const PASS = process.env.APP_PASSWORD || 'sabbaq-pwd';

const STATUSES = ['New', 'Contacted', 'Not Reachable', 'Scheduled', 'Meeting Done', 'No-Show', 'Cancelled', 'Interested', 'Not Interested', 'Won'];
const FIELDS = ['name', 'city', 'phone', 'status', 'meetingAt', 'notes', 'result'];
const MAX_ACTIVITY = 500;

function authorized(req) {
  const header = req.headers['x-auth'] || '';
  let decoded = '';
  try { decoded = Buffer.from(String(header), 'base64').toString('utf8'); } catch { return false; }
  const a = Buffer.from(decoded);
  const b = Buffer.from(`${USER}:${PASS}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function clean(changes) {
  const out = {};
  for (const k of FIELDS) {
    if (!(k in changes)) continue;
    let v = changes[k];
    v = String(v ?? '').trim().slice(0, 2000);
    if (k === 'status' && !STATUSES.includes(v)) throw Object.assign(new Error(`Unknown status "${v}"`), { status: 400 });
    if (k === 'meetingAt' && v && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) throw Object.assign(new Error('Bad meeting date'), { status: 400 });
    out[k] = v;
  }
  return out;
}

const fmtMeeting = (v) => {
  if (!v) return 'none';
  const d = new Date(v);
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
};

function describe(before, after) {
  const parts = [];
  if (before.status !== after.status) parts.push(`status ${before.status} → ${after.status}`);
  if (before.meetingAt !== after.meetingAt) parts.push(after.meetingAt ? `meeting set for ${fmtMeeting(after.meetingAt)}` : 'meeting cleared');
  if (before.result !== after.result && after.result) parts.push(`result: "${after.result}"`);
  if (before.notes !== after.notes) parts.push('notes updated');
  for (const k of ['name', 'city', 'phone']) if (before[k] !== after[k]) parts.push(`${k} updated`);
  return parts.join(', ');
}

// Another client that already has this phone number (ignoring formatting), if any
function findDuplicate(clients, phone, exceptId) {
  const key = phoneKey(phone);
  return key ? clients.find((x) => x.id !== exceptId && phoneKey(x.phone) === key) : null;
}
const duplicateError = (res, dup) =>
  res.status(409).json({ error: `This number already exists for client "${dup.name}"`, field: 'phone' });

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!authorized(req)) return res.status(401).json({ error: 'Wrong username or password' });

  try {
    if (req.method === 'GET') return res.status(200).json(await store.read());
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    const body = await readBody(req);
    const by = String(body.by || 'Someone').trim().slice(0, 60) || 'Someone';
    const now = new Date().toISOString();
    const data = await store.read();
    let text;

    if (body.action === 'update') {
      const c = data.clients.find((x) => x.id === body.id);
      if (!c) return res.status(404).json({ error: 'Client not found (it may have been deleted)' });
      const changes = clean(body.changes || {});
      if ('phone' in changes) {
        changes.phone = normalizePhone(changes.phone);
        const dup = changes.phone !== c.phone && findDuplicate(data.clients, changes.phone, c.id);
        if (dup) return duplicateError(res, dup);
      }
      const before = { ...c };
      Object.assign(c, changes);
      const what = describe(before, c);
      if (!what) return res.status(200).json(data); // nothing changed
      c.updatedAt = now;
      c.updatedBy = by;
      text = `${c.name}: ${what}`;
    } else if (body.action === 'add') {
      const fields = clean({ status: 'New', city: '', phone: '', meetingAt: '', notes: '', result: '', ...(body.client || {}) });
      if (!fields.name) return res.status(400).json({ error: 'Name is required', field: 'name' });
      fields.phone = normalizePhone(fields.phone);
      const dup = findDuplicate(data.clients, fields.phone);
      if (dup) return duplicateError(res, dup);
      const c = { id: 'c' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), ...fields, updatedAt: now, updatedBy: by };
      data.clients.push(c);
      text = `Added client ${c.name}`;
    } else if (body.action === 'delete') {
      const i = data.clients.findIndex((x) => x.id === body.id);
      if (i === -1) return res.status(200).json(data);
      text = `Deleted client ${data.clients[i].name}`;
      data.clients.splice(i, 1);
    } else {
      return res.status(400).json({ error: 'Unknown action' });
    }

    data.rev = (data.rev || 0) + 1;
    data.activity = [{ at: now, by, text }, ...(data.activity || [])].slice(0, MAX_ACTIVITY);
    await store.write(data);
    return res.status(200).json(data);
  } catch (err) {
    console.error(err);
    return res.status(err.status || 500).json({ error: err.message || 'Server error' });
  }
};
