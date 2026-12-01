// Storage layer: a single JSON file inside a GitHub Gist (production),
// or a local file under .data/ when GIST_ID / GITHUB_TOKEN are not set (local dev).
const fs = require('fs');
const path = require('path');
const seed = require('./seed.json');

const GIST_ID = process.env.GIST_ID;
const TOKEN = process.env.GITHUB_TOKEN;
const FILE = process.env.GIST_FILE || 'crm-data.json';
const LOCAL_DB = path.join(process.cwd(), '.data', 'db.json');

const useGist = Boolean(GIST_ID && TOKEN);
const clone = (o) => JSON.parse(JSON.stringify(o));

// Kept between invocations while the serverless instance is warm.
// Conditional requests that return 304 don't count against GitHub's rate limit.
let cache = { etag: null, data: null };

const gh = (method, body, extraHeaders = {}) =>
  fetch(`https://api.github.com/gists/${GIST_ID}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'sales-crm',
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

async function readGist() {
  const res = await gh('GET', null, cache.etag ? { 'If-None-Match': cache.etag } : {});
  if (res.status === 304 && cache.data) return clone(cache.data);
  if (!res.ok) throw new Error(`GitHub read failed: ${res.status} ${await res.text()}`);
  const gist = await res.json();
  const file = gist.files && gist.files[FILE];
  let data = null;
  try { data = file && file.content ? JSON.parse(file.content) : null; } catch { data = null; }
  if (!data || !Array.isArray(data.clients)) {
    data = clone(seed);
    await writeGist(data); // first run: initialise the gist from the Excel seed
    return data;
  }
  cache = { etag: res.headers.get('etag'), data: clone(data) };
  return data;
}

async function writeGist(data) {
  const res = await gh('PATCH', { files: { [FILE]: { content: JSON.stringify(data, null, 1) } } });
  if (!res.ok) throw new Error(`GitHub write failed: ${res.status} ${await res.text()}`);
  cache = { etag: null, data: clone(data) };
}

function readLocal() {
  try { return JSON.parse(fs.readFileSync(LOCAL_DB, 'utf8')); } catch { return clone(seed); }
}
function writeLocal(data) {
  fs.mkdirSync(path.dirname(LOCAL_DB), { recursive: true });
  fs.writeFileSync(LOCAL_DB, JSON.stringify(data, null, 1));
}

module.exports = {
  useGist,
  read: () => (useGist ? readGist() : Promise.resolve(readLocal())),
  write: (data) => (useGist ? writeGist(data) : Promise.resolve(writeLocal(data))),
};
