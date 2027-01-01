// The public name must give 403 for each request without a valid Cloudflare Access token.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http'), crypto = require('node:crypto'), path = require('node:path');
const fs = require('node:fs'), os = require('node:os');
const { spawn } = require('node:child_process');

const PORT = 18096, team = 'team.example', aud = 'aud-1';
const pair = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const good = pair(), bad = pair(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meals-'));
const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
function token(claims = {}, { key = good.privateKey, head = {} } = {}) {
  const text = `${part({ alg: 'RS256', kid: 'k1', ...head })}.${part({ iss: `https://${team}`, aud: [aud], exp: now + 600, ...claims })}`;
  return `${text}.${crypto.sign('RSA-SHA256', Buffer.from(text), key).toString('base64url')}`;
}
const get = (host, headers = {}, url = '/api/state?week=2026-12-28') => new Promise((done, fail) => {
  http.get({ port: PORT, path: url, headers: { Host: host, ...headers } }, (res) => { res.resume(); done(res.statusCode); }).on('error', fail);
});
let certs, proc;
const start = (env) => new Promise((done) => {
  proc = spawn(process.execPath, [path.join(__dirname, '../server.js')], { env: { ...process.env, PORT, DATA_DIR: dir, PUBLIC_HOST: 'meals.example', CF_ACCESS_TEAM: team, CF_ACCESS_AUD: aud, CF_ACCESS_CERTS: `http://127.0.0.1:${certs.address().port}/`, ...env } });
  proc.stdout.once('data', done);
});
const stop = () => new Promise((done) => { proc.once('exit', done); proc.kill(); });
before(async () => {
  certs = http.createServer((q, s) => s.end(JSON.stringify({ keys: [{ ...good.publicKey.export({ format: 'jwk' }), kid: 'k1' }] })));
  await new Promise((done) => certs.listen(0, '127.0.0.1', done));
  await start();
});
after(async () => { await stop(); certs.close(); fs.rmSync(dir, { recursive: true }); });
const as = (t) => ({ 'Cf-Access-Jwt-Assertion': t });

test('accepts a valid token and the addresses at home', async () => {
  assert.equal(await get('meals.example', as(token())), 200);
  for (const host of [`127.0.0.1:${PORT}`, '10.0.0.5:8094', 'localhost', '[::1]:8094']) assert.equal(await get(host), 200, host);
});
test('refuses all other requests', async () => {
  const none = `${part({ alg: 'none', kid: 'k1' })}.${part({ iss: `https://${team}`, aud: [aud], exp: now + 600 })}.`;
  for (const [name, t] of Object.entries({ expired: token({ exp: now - 5 }), noExp: token({ exp: undefined }), aud: token({ aud: ['other'] }), iss: token({ iss: 'https://other' }), key: token({}, { key: bad.privateKey }), kid: token({}, { head: { kid: 'x' } }), none, text: 'a.b.c' })) {
    assert.equal(await get('meals.example', as(t)), 403, name);
  }
  assert.equal(await get('meals.example'), 403);
  assert.equal(await get('meals.example', {}, '/'), 403);
  assert.equal(await get('meals.example', {}, '/app.js'), 403);
  assert.equal(await get('other.example', as(token())), 403);
  assert.equal(await get('127.0.0.1', { 'Cf-Connecting-Ip': '1.2.3.4' }), 403);
});
test('refuses a valid token when the AUD tag is not set', async () => {
  await stop(); await start({ CF_ACCESS_AUD: '' });
  assert.equal(await get('meals.example', as(token())), 403);
});
