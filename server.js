// Meal Planner: the meals of each week and the list of ingredients to order.
// No dependencies. Run: node server.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT) || 8094;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const FILE = path.join(DATA, 'planner.json');
const PUBLIC = path.join(__dirname, 'public');
const SLOTS = ['breakfast', 'lunch', 'dinner'];

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

fs.mkdirSync(DATA, { recursive: true });
// If the file is not valid JSON, the server stops here. It must not replace the file with an empty one.
let db = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { meals: {}, items: [] };

// Write a copy, sync it to the card, then rename it. A power cut leaves the old file or the new file, not a part of one.
function save(next) {
  const tmp = FILE + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeFileSync(fd, JSON.stringify(next, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, FILE);
  db = next;
}

function cleanDate(value) {
  const text = String(value ?? '');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(text + 'T00:00:00Z') : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) throw new HttpError(400, 'The date is not valid.');
  return text;
}

const cleanLine = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function weekOf(start) {
  const first = Date.parse(cleanDate(start) + 'T00:00:00Z');
  const meals = {};
  for (let i = 0; i < 7; i++) {
    const day = new Date(first + i * 86_400_000).toISOString().slice(0, 10);
    meals[day] = db.meals[day] || {};
  }
  return meals;
}

function setMeal({ date, slot, text }) {
  const day = cleanDate(date);
  if (!SLOTS.includes(slot)) throw new HttpError(400, 'The meal is not valid.');
  const entry = { ...db.meals[day] };
  const value = String(text ?? '').trim().slice(0, 500);
  if (value) entry[slot] = value; else delete entry[slot];
  const meals = { ...db.meals, [day]: entry };
  if (!Object.keys(entry).length) delete meals[day];
  save({ ...db, meals });
  return { text: value };
}

function addItem({ name, qty, ordered }) {
  const item = { id: crypto.randomBytes(6).toString('hex'), name: cleanLine(name, 100), qty: cleanLine(qty, 40), ordered: ordered === true };
  if (!item.name) throw new HttpError(400, 'Type the name of the ingredient.');
  if (db.items.length >= 500) throw new HttpError(400, 'The list is full. Remove the ordered items first.');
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

const ROUTES = { 'PUT /api/meal': setMeal, 'POST /api/items': addItem, 'PATCH /api/items': editItem, 'DELETE /api/items': removeItems };
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const files = new Map([['/', 'index.html']]);
for (const name of fs.readdirSync(PUBLIC, { recursive: true })) if (TYPES[path.extname(name)]) files.set('/' + name, name);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://local');
    const file = req.method === 'GET' && files.get(url.pathname);
    if (file) {
      const body = fs.readFileSync(path.join(PUBLIC, file));
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)], 'Cache-Control': file.endsWith('.woff2') ? 'public, max-age=2592000' : 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      return res.end(body);
    }
    let result;
    if (req.method === 'GET' && url.pathname === '/api/state') result = { meals: weekOf(url.searchParams.get('week')), items: db.items };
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
