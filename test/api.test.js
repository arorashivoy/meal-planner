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

const add = async (date, slot, name) => (await call('POST', '/api/dishes', { date, slot, name })).data;
const names = async (date, slot) => ((await state()).meals[date][slot] || []).map((d) => d.name);

test('changes the meals of the first version into dishes and keeps the shopping list', async () => {
  await stop();
  fs.writeFileSync(path.join(dir, 'planner.json'), JSON.stringify({ meals: { '2026-12-29': { lunch: 'Rajma, rice\n\n Salad ' } }, items: [{ id: 'a', name: 'Oil', qty: '', ordered: false }] }));
  await start();
  assert.deepEqual(await names('2026-12-29', 'lunch'), ['Rajma, rice', 'Salad']);
  assert.equal((await state()).items[0].name, 'Oil');
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('planner.before-dishes-')));
  await call('DELETE', '/api/items', { ids: ['a'] });
});
test('keeps more than one dish in a meal after a restart', async () => {
  await add('2027-01-01', 'dinner', ' पनीर '); await add('2027-01-01', 'dinner', 'Roti');
  await stop(); await start();
  assert.deepEqual(await names('2027-01-01', 'dinner'), ['पनीर', 'Roti']);
  assert.equal(Object.keys((await state()).meals).length, 7);
});
test('swaps two dishes, moves a dish, renames and removes', async () => {
  const a = await add('2026-12-28', 'lunch', 'Dal'), b = await add('2026-12-30', 'dinner', 'Pizza');
  await add('2026-12-28', 'lunch', 'Rice');
  await call('POST', '/api/swap', { id: a.id, withId: b.id });
  assert.deepEqual([await names('2026-12-28', 'lunch'), await names('2026-12-30', 'dinner')], [['Pizza', 'Rice'], ['Dal']]);
  await call('POST', '/api/swap', { id: a.id, date: '2026-12-28', slot: 'lunch', at: 1 });
  assert.deepEqual([await names('2026-12-28', 'lunch'), await names('2026-12-30', 'dinner')], [['Pizza', 'Dal', 'Rice'], []]);
  const rice = (await state()).meals['2026-12-28'].lunch[2];
  await call('POST', '/api/swap', { id: b.id, withId: rice.id });
  assert.deepEqual(await names('2026-12-28', 'lunch'), ['Rice', 'Dal', 'Pizza']);
  await call('PATCH', '/api/dishes', { id: a.id, name: 'Dal fry' });
  await call('DELETE', '/api/dishes', { id: b.id });
  assert.deepEqual(await names('2026-12-28', 'lunch'), ['Rice', 'Dal fry']);
  assert.equal((await call('POST', '/api/swap', { id: a.id, withId: b.id })).status, 404);
  assert.deepEqual(await names('2026-12-28', 'lunch'), ['Rice', 'Dal fry']);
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
test('the page gives each file an address with the hash of its content', async () => {
  const res = await fetch(base + '/'), html = await res.text();
  assert.equal(res.headers.get('cache-control'), 'no-store');
  for (const name of ['app.js', 'style.css', 'app.webmanifest', 'favicon.svg', 'apple-touch-icon.png']) {
    const hash = require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(__dirname, '../public', name))).digest('hex').slice(0, 10);
    assert.ok(html.includes(`"/${name}?v=${hash}"`), name);
    const file = await fetch(`${base}/${name}?v=${hash}`);
    assert.equal(file.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), fs.readFileSync(path.join(__dirname, '../public', name)));
    assert.equal((await fetch(`${base}/${name}?v=old`)).headers.get('cache-control'), 'no-cache');
  }
});
test('sends the data only when it changed', async () => {
  const first = await state(), ask = async (since) => (await call('GET', `/api/state?week=2026-12-28&since=${since}`)).data;
  assert.deepEqual(await ask(first.rev), { rev: first.rev, same: true });
  await add('2026-12-29', 'dinner', 'Soup');
  const next = await ask(first.rev);
  assert.ok(next.meals['2026-12-29'].dinner.some((d) => d.name === 'Soup'));
  await stop(); await start();
  assert.ok((await ask(next.rev)).meals, 'a restart sends the data again');
});
test('rejects bad input', async () => {
  assert.equal((await call('POST', '/api/items', { name: ' ' })).status, 400);
  assert.equal((await call('POST', '/api/dishes', { date: '2026-02-30', slot: 'lunch', name: 'x' })).status, 400);
  assert.equal((await call('POST', '/api/dishes', { date: '2026-02-20', slot: '__proto__', name: 'x' })).status, 400);
  assert.equal((await call('POST', '/api/items', { name: 'x' }, 'text/plain')).status, 415);
  assert.equal((await call('GET', '/server.js')).status, 404);
  assert.equal((await fetch(base + '/%2e%2e/server.js')).status, 404);
});
