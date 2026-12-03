// Phone helpers shared by the API (public/app.js has a copy of normalizePhone for instant form checks).

// Canonical form: "+<country><number>", e.g. 0501234567 -> +966501234567, 01151962483 -> +201151962483
function normalizePhone(raw) {
  let p = String(raw || '').trim().replace(/[\s\-().]/g, '');
  if (!p) return '';
  if (p.startsWith('00')) p = '+' + p.slice(2);
  if (/^05\d{8}$/.test(p)) return '+966' + p.slice(1); // Saudi mobile, local format
  if (/^5\d{8}$/.test(p)) return '+966' + p;           // Saudi mobile without the 0
  if (/^9665\d{8}$/.test(p)) return '+' + p;            // Saudi mobile without the +
  if (/^01\d{9}$/.test(p)) return '+20' + p.slice(1);   // Egyptian mobile, local format
  if (/^1\d{9}$/.test(p)) return '+20' + p;             // Egyptian mobile without the 0
  if (/^20 ?1\d{9}$/.test(p)) return '+' + p;
  return p;
}

// Key used to detect duplicates: digits only of the canonical form
const phoneKey = (raw) => normalizePhone(raw).replace(/\D/g, '');

module.exports = { normalizePhone, phoneKey };
