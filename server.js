// Meal Planner: the timetable of dishes for each week, and a separate shopping list.
// No dependencies. Run: node server.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const os = require('node:os');
const zlib = require('node:zlib');

const PORT = Number(process.env.PORT) || 8094;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const FILE = path.join(DATA, 'planner.json');
const PUBLIC = path.join(__dirname, 'public');
const SLOTS = ['breakfast', 'lunch', 'dinner'];
const MAX_DISHES = 20;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

fs.mkdirSync(DATA, { recursive: true });
// If the file is not valid JSON, the server stops here. It must not replace the file with an empty one.
let db = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { meals: {}, items: [] };

// The number of the data. It changes at each save and at each start of the server.
const BOOT = crypto.randomBytes(4).toString('hex');
let saves = 0;
const rev = () => `${BOOT}-${saves}`;

// The first version kept one text for each meal. Make each line of that text one dish.
if (Object.values(db.meals).some((day) => Object.values(day).some((v) => typeof v === 'string'))) {
  fs.copyFileSync(FILE, path.join(DATA, `planner.before-dishes-${Date.now()}.json`));
  for (const day of Object.values(db.meals)) for (const slot of Object.keys(day)) {
    if (typeof day[slot] === 'string') day[slot] = day[slot].split('\n').map((t) => cleanLine(t, 100)).filter(Boolean).map((name) => ({ id: newId(), name }));
  }
  save(db);
}

// Write a copy, sync it to the card, then rename it. A power cut leaves the old file or the new file, not a part of one.
function save(next) {
  const tmp = FILE + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeFileSync(fd, JSON.stringify(next, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, FILE);
  db = next;
  saves++;
}

function cleanDate(value) {
  const text = String(value ?? '');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(text + 'T00:00:00Z') : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) throw new HttpError(400, 'The date is not valid.');
  return text;
}

function cleanLine(value, max) { return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max); }
function newId() { return crypto.randomBytes(6).toString('hex'); }

function weekOf(start) {
  const first = Date.parse(cleanDate(start) + 'T00:00:00Z');
  const meals = {};
  for (let i = 0; i < 7; i++) {
    const day = new Date(first + i * 86_400_000).toISOString().slice(0, 10);
    meals[day] = db.meals[day] || {};
  }
  return meals;
}

// ---------- Dishes ----------
// Each change is made on a copy, so a failed save does not change the data in memory.
function cleanSlot(date, slot) {
  const day = cleanDate(date);
  if (!SLOTS.includes(slot)) throw new HttpError(400, 'The meal is not valid.');
  return [day, slot];
}

function findDish(meals, id) {
  for (const [date, day] of Object.entries(meals)) for (const slot of SLOTS) {
    const at = (day[slot] || []).findIndex((d) => d.id === id);
    if (at >= 0) return { date, slot, at, list: day[slot], dish: day[slot][at] };
  }
  throw new HttpError(404, 'This dish is not on the timetable now.');
}

function insert(meals, date, slot, dish, at) {
  const list = ((meals[date] ||= {})[slot] ||= []);
  if (list.length >= MAX_DISHES) throw new HttpError(400, `A meal can have ${MAX_DISHES} dishes at most.`);
  list.splice(Number.isInteger(at) && at >= 0 ? at : list.length, 0, dish);
}

function saveMeals(meals) {
  for (const [date, day] of Object.entries(meals)) {
    for (const slot of Object.keys(day)) if (!day[slot].length) delete day[slot];
    if (!Object.keys(day).length) delete meals[date];
  }
  save({ ...db, meals });
}

function cleanName(value) {
  const name = cleanLine(value, 100);
  if (!name) throw new HttpError(400, 'Type the name of the dish.');
  return name;
}

function addDish({ date, slot, name, at }) {
  const meals = structuredClone(db.meals), dish = { id: newId(), name: cleanName(name) };
  insert(meals, ...cleanSlot(date, slot), dish, at);
  saveMeals(meals);
  return dish;
}

function renameDish({ id, name }) {
  const meals = structuredClone(db.meals);
  findDish(meals, id).dish.name = cleanName(name);
  saveMeals(meals);
  return {};
}

function removeDish({ id }) {
  const meals = structuredClone(db.meals), { list, at } = findDish(meals, id);
  list.splice(at, 1);
  saveMeals(meals);
  return {};
}

// With `withId`, two dishes change places. Without it, the dish moves to the meal in `date` and `slot`.
function swapDish({ id, withId, date, slot, at }) {
  const meals = structuredClone(db.meals), a = findDish(meals, id);
  if (withId !== undefined) {
    const b = findDish(meals, withId);
    [a.list[a.at], b.list[b.at]] = [b.dish, a.dish];
  } else {
    const target = cleanSlot(date, slot);
    a.list.splice(a.at, 1);
    insert(meals, ...target, a.dish, at);
  }
  saveMeals(meals);
  return {};
}

// ---------- Shopping list ----------
function addItem({ name, qty, ordered }) {
  const item = { id: newId(), name: cleanLine(name, 100), qty: cleanLine(qty, 40), ordered: ordered === true };
  if (!item.name) throw new HttpError(400, 'Type the name of the ingredient.');
  if (db.items.length >= 500) throw new HttpError(400, 'The list is full. Remove the bought items first.');
  save({ ...db, items: [...db.items, item] });
  return item;
}

function editItem({ id, ordered }) {
  if (typeof ordered !== 'boolean') throw new HttpError(400, 'The change is not valid.');
  if (!db.items.some((i) => i.id === id)) throw new HttpError(404, 'This ingredient is not on the list now.');
  save({ ...db, items: db.items.map((i) => (i.id === id ? { ...i, ordered } : i)) });
  return {};
}

// Remove only the ids in the request, so an item that the other person ticked a moment ago stays.
function removeItems({ ids }) {
  if (!Array.isArray(ids)) throw new HttpError(400, 'The list of ids is not valid.');
  save({ ...db, items: db.items.filter((i) => !ids.includes(i.id)) });
  return {};
}

// ---------- Who may connect ----------
// The app has no login. Requests for the public name must carry a valid token of the Cloudflare Access application.
// If a setting is missing or the token is not valid, the answer is 403.
const PUBLIC_HOST = (process.env.PUBLIC_HOST || '').toLowerCase();
const CF_TEAM = process.env.CF_ACCESS_TEAM || ''; // for example team.cloudflareaccess.com
const CF_AUD = process.env.CF_ACCESS_AUD || '';
const CERTS = process.env.CF_ACCESS_CERTS || `https://${CF_TEAM}/cdn-cgi/access/certs`; // a test can change this
let keys = new Map(), keysAt = 0;

async function accessKey(kid) {
  if (!keys.has(kid) && Date.now() - keysAt > 30_000) { // Cloudflare changes its keys from time to time
    keysAt = Date.now();
    const res = await fetch(CERTS, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`The Access keys returned HTTP ${res.status}`);
    keys = new Map((await res.json()).keys.map((jwk) => [jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' })]));
  }
  return keys.get(kid);
}

async function accessOk(token) {
  if (!token || !CF_TEAM || !CF_AUD) return false;
  try {
    const [head, body, signature, extra] = token.split('.');
    const read = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    const { alg, kid } = read(head), claims = read(body), now = Date.now() / 1000;
    if (extra !== undefined || alg !== 'RS256' || typeof kid !== 'string') return false;
    const key = await accessKey(kid);
    if (!key) return false;
    return crypto.verify('RSA-SHA256', Buffer.from(`${head}.${body}`), key, Buffer.from(signature, 'base64url'))
      && claims.iss === `https://${CF_TEAM}` && [].concat(claims.aud).includes(CF_AUD)
      && claims.exp > now && !(claims.nbf > now + 60);
  } catch (e) {
    console.error('Access check:', e.message);
    return false;
  }
}

async function guard(req) {
  const host = (req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  let ok;
  if (PUBLIC_HOST && host === PUBLIC_HOST) ok = await accessOk(req.headers['cf-access-jwt-assertion']);
  // At home: an IP address or the name of the Pi. A request that came through Cloudflare must use the public name.
  else ok = !req.headers['cf-connecting-ip'] && (net.isIP(host.replace(/^\[|\]$/g, '')) || host === 'localhost' || host.split('.')[0] === os.hostname().toLowerCase());
  if (!ok) throw new HttpError(403, 'This address is not permitted.');
}

async function readJson(req) {
  // A form on another site cannot send this type without a CORS check, so it cannot change the data.
  if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Send JSON.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 50_000) throw new HttpError(413, 'The request is too large.');
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* handled below */ }
  if (!body || typeof body !== 'object') throw new HttpError(400, 'The request is not valid JSON.');
  return body;
}

const ROUTES = { 
  'POST /api/dishes': addDish, 'PATCH /api/dishes': renameDish, 'DELETE /api/dishes': removeDish, 'POST /api/swap': swapDish,
  'POST /api/items': addItem, 'PATCH /api/items': editItem, 'DELETE /api/items': removeItems,
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

// The server reads each file one time, at the start, and keeps it in memory with a small (gzip) copy of each text.
// After a change in `public`, restart the server.
const files = new Map();
function keep(url, name, body) {
  const gzip = /\.(woff2|png)$/.test(name) ? null : zlib.gzipSync(body, { level: 9 });
  files.set(url, { body, gzip, type: TYPES[path.extname(name)], hash: crypto.createHash('sha256').update(body).digest('hex').slice(0, 10), font: name.endsWith('.woff2') });
}
for (const name of fs.readdirSync(PUBLIC, { recursive: true })) {
  if (TYPES[path.extname(name)] && name !== 'index.html') keep('/' + name, name, fs.readFileSync(path.join(PUBLIC, name)));
}
// Cloudflare and browsers can keep an old app.js or style.css for hours. The page asks for each file with a part of
// its hash (`/app.js?v=1a2b3c4d5e`). A changed file gets a new address, so a normal refresh always shows the new version.
keep('/', 'index.html', Buffer.from(fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')
  .replace(/(href|src)="(\/[\w.-]+)"/g, (all, attribute, url) => (files.has(url) ? `${attribute}="${url}?v=${files.get(url).hash}"` : all))));

function sendFile(req, res, url, file) {
  // An address with the correct hash never changes its content, so a browser can keep the file for a year.
  const cache = url.pathname === '/' ? 'no-store' : url.searchParams.get('v') === file.hash ? 'public, max-age=31536000, immutable' : file.font ? 'public, max-age=2592000' : 'no-cache';
  const headers = { 'Content-Type': file.type, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' };
  if (file.gzip) headers.Vary = 'Accept-Encoding';
  const small = file.gzip && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (small) headers['Content-Encoding'] = 'gzip';
  const body = small ? file.gzip : file.body;
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(body);
}

// The page sends the number of the data that it has. If nothing changed, the answer has only that number.
function state(query) {
  const now = rev();
  return query.get('since') === now ? { rev: now, same: true } : { rev: now, meals: weekOf(query.get('week')), items: db.items };
}

const server = http.createServer(async (req, res) => {
  try {
    await guard(req);
    const url = new URL(req.url, 'http://local');
    const file = req.method === 'GET' && files.get(url.pathname);
    if (file) return sendFile(req, res, url, file);
    let result;
    if (req.method === 'GET' && url.pathname === '/api/state') result = state(url.searchParams);
    else {
      const handler = ROUTES[`${req.method} ${url.pathname}`];
      if (!handler) throw new HttpError(404, 'Not found.');
      result = handler(await readJson(req));
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(result));
  } catch (e) {
    if (!e.status) console.error(e);
    res.writeHead(e.status || 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.status ? e.message : 'The server could not save the change.' }));
  }
});
server.listen(PORT, '0.0.0.0', () => console.log(`Meal Planner runs on port ${server.address().port}`));
