// Run: node --test   The tests use a temporary data folder and a free port.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const PORT = 18094, base = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meals-'));
let proc;
const start = () => new Promise((done) => {
  proc = spawn(process.execPath, [path.join(__dirname, '../server.js')], { env: { ...process.env, PORT, DATA_DIR: dir } });
  proc.stdout.once('data', done);
});
const stop = () => new Promise((done) => { proc.once('exit', done); proc.kill(); });
const call = async (method, url, body, type = 'application/json') => {
  const res = await fetch(base + url, { method, headers: body && { 'Content-Type': type }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
const state = async (week = '2026-12-28') => (await call('GET', `/api/state?week=${week}`)).data;
before(start);
after(async () => { await stop(); fs.rmSync(dir, { recursive: true }); });

test('saves a meal across the new year and keeps it after a restart', async () => {
  await call('PUT', '/api/meal', { date: '2027-01-01', slot: 'dinner', text: ' पनीर\nRoti ' });
  await stop(); await start();
  const { meals } = await state();
  assert.equal(Object.keys(meals).length, 7);
  assert.equal(meals['2027-01-01'].dinner, 'पनीर\nRoti');
  assert.deepEqual((await state('2027-01-04')).meals['2027-01-04'], {});
});
test('an empty text removes the meal', async () => {
  await call('PUT', '/api/meal', { date: '2027-01-01', slot: 'dinner', text: '  ' });
  assert.deepEqual((await state()).meals['2027-01-01'], {});
});
test('adds, ticks and removes ingredients', async () => {
  const a = (await call('POST', '/api/items', { name: 'Milk', qty: '2 l' })).data;
  const b = (await call('POST', '/api/items', { name: 'Rice' })).data;
  await call('PATCH', '/api/items', { id: a.id, ordered: true });
  assert.deepEqual((await state()).items.map((i) => [i.name, i.qty, i.ordered]), [['Milk', '2 l', true], ['Rice', '', false]]);
  await call('DELETE', '/api/items', { ids: [a.id] });
  assert.deepEqual((await state()).items.map((i) => i.id), [b.id]);
  assert.equal((await call('PATCH', '/api/items', { id: a.id, ordered: true })).status, 404);
});
test('rejects bad input', async () => {
  assert.equal((await call('POST', '/api/items', { name: ' ' })).status, 400);
  assert.equal((await call('PUT', '/api/meal', { date: '2026-02-30', slot: 'lunch', text: 'x' })).status, 400);
  assert.equal((await call('PUT', '/api/meal', { date: '2026-02-20', slot: '__proto__', text: 'x' })).status, 400);
  assert.equal((await call('POST', '/api/items', { name: 'x' }, 'text/plain')).status, 415);
  assert.equal((await call('GET', '/server.js')).status, 404);
  assert.equal((await fetch(base + '/%2e%2e/server.js')).status, 404);
});
