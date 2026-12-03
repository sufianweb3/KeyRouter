// Operator controls end to end: a public KeyRouter and a personal one with the CLOUD service binding, each under
// its own `wrangler dev`, joined by the local dev registry. Checks the service switch, closing sign-up, pausing,
// password reset links and deleting accounts, and that none of it is reachable without the admin key.
import http from 'node:http';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const PUB = 9814;
const OPS = 9815;
const MOCK = 9915;
const P = 'http://127.0.0.1:' + PUB;
const O = 'http://127.0.0.1:' + OPS;
const ADMIN = 'operator-admin-key-0123456789';

const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.headers.authorization !== 'Bearer mock-key-123456') return res.writeHead(401).end('{"error":{"message":"bad key"}}');
    if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'tiny:free', pricing: { prompt: '0', completion: '0' }, context_length: 8192 }] }));
    if (req.url.endsWith('/chat/completions')) return res.end(JSON.stringify({ id: 'x', object: 'chat.completion', model: 'tiny:free', choices: [{ index: 0, message: { role: 'assistant', content: 'pong' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }));
    res.writeHead(404).end('{}');
  });
});
await new Promise((r) => mock.listen(MOCK, '127.0.0.1', r));

for (const d of ['test/.state-op-pub', 'test/.state-op-ops']) fs.rmSync(d, { recursive: true, force: true });
fs.writeFileSync('test/.op-pub.env', 'BENCH_OFF=1\nLEARN_OFF=1\nDIR_OFF=1\nPUBLIC_DAILY_CAP=100\nPUBLIC_ALLOW_HTTP=1\nPBKDF2_ITER=10000\n');
fs.writeFileSync('test/.op-ops.env', 'BENCH_OFF=1\nLEARN_OFF=1\nDIR_OFF=1\nADMIN_KEY=' + ADMIN + '\n');
let logs = '';
const procs = [];
function start(cfg, port, envf, state) {
  const pr = spawn('npx', ['wrangler', 'dev', '-c', cfg, '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', String(port + 300), '--env-file', envf, '--persist-to', state], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  pr.stdout.on('data', (d) => (logs += d));
  pr.stderr.on('data', (d) => (logs += d));
  procs.push(pr);
}
const stop = () => {
  for (const pr of procs) {
    try { process.kill(-pr.pid); } catch { /* gone */ }
  }
  mock.close();
};

async function waitUp(base) {
  for (let i = 0; i < 160; i++) {
    try {
      const r = await fetch(base + '/health');
      if (r.ok) return;
    } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('wrangler did not start at ' + base + '\n' + logs.slice(-2000));
}

const J = (o) => JSON.stringify(o);
async function req(base, path, { method = 'GET', body, cookie, admin, origin = base } = {}) {
  const h = { 'content-type': 'application/json' };
  if (cookie) h.cookie = cookie;
  if (admin) h.authorization = 'Bearer ' + admin;
  if (origin) h.origin = origin;
  const r = await fetch(base + path, { method, headers: h, body: body == null ? undefined : J(body) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, setCookie: r.headers.get('set-cookie') || '' };
}
const cookieFrom = (sc) => (sc.match(/kr_s=[^;]*/) || [''])[0];
const ok = (name) => console.log('ok   ' + name);
const op = (path, o = {}) => req(O, '/admin/platform' + path, Object.assign({ admin: ADMIN }, o));
const chat = (key) => fetch(P + '/v1/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: J({ model: 'auto', messages: [{ role: 'user', content: 'ping' }] }) });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  // One at a time: two dev sessions starting together race for the same inspector socket.
  start('wrangler.public.jsonc', PUB, 'test/.op-pub.env', 'test/.state-op-pub');
  await waitUp(P);
  start('wrangler.operator.jsonc', OPS, 'test/.op-ops.env', 'test/.state-op-ops');
  await waitUp(O);

  // Two accounts on the public site; A connects a provider and makes an agent key.
  let r = await req(P, '/auth/signup', { method: 'POST', body: { email: 'ana@example.com', password: 'correct horse battery' } });
  assert.equal(r.status, 200, J(r.json));
  let A = cookieFrom(r.setCookie);
  r = await req(P, '/auth/signup', { method: 'POST', body: { email: 'ben@example.com', password: 'battery staple horse' } });
  assert.equal(r.status, 200, J(r.json));
  assert.equal((await req(P, '/admin/providers/mock', { method: 'PUT', body: { baseUrl: 'http://127.0.0.1:' + MOCK + '/v1' }, cookie: A })).status, 200);
  assert.equal((await req(P, '/admin/providers/mock/keys', { method: 'POST', body: { key: 'mock-key-123456' }, cookie: A })).status, 200);
  const keyA = (await req(P, '/admin/router-keys', { method: 'POST', body: { label: 'agent-a' }, cookie: A })).json.key;
  assert.equal((await chat(keyA)).status, 200);
  ok('public site: two accounts, one working agent key');

  // Nothing without the admin key; the public site has no operator paths.
  assert.equal((await req(O, '/admin/platform')).status, 401);
  assert.equal((await req(O, '/admin/platform', { admin: 'wrong-key-wrong-key-wrong' })).status, 401);
  assert.equal((await req(P, '/admin/platform', { cookie: A })).status, 404);
  assert.equal((await req(P, '/auth/op/status', { method: 'POST', body: {} })).status, 404);
  assert.equal((await req(P, '/internal/stats')).status, 404);
  assert.equal((await req(P, '/internal/pause', { method: 'POST', body: { on: true } })).status, 404);
  ok('operator controls need the admin key and are not on the public site');

  r = await req(O, '/admin/dashboard', { admin: ADMIN });
  assert.equal(r.json.platform, true, 'dashboard shows the Platform page');
  r = await op('');
  assert.equal(r.status, 200, J(r.json));
  assert.equal(r.json.on, true);
  assert.equal(r.json.signups, true);
  assert.equal(r.json.users, 2);
  assert.equal(r.json.origin, P, 'learned the public address from sign-ins');
  r = await op('/users');
  assert.equal(r.json.total, 2);
  const ana = r.json.users.find((u) => u.email === 'ana@example.com');
  const ben = r.json.users.find((u) => u.email === 'ben@example.com');
  assert.equal(ana.today, 1);
  assert.equal(ana.keys, 1);
  assert.equal(ana.providers, 1);
  assert.equal(ben.today, 0);
  assert.ok(ana.created && ana.last);
  assert.equal((await op('/users?q=ben')).json.users.length, 1);
  ok('status and account list with today\'s requests per account');

  // Service off: agent keys stop (within the 10 s cache), sign-up closes, sign-in still works.
  r = await op('', { method: 'PATCH', body: { on: false } });
  assert.equal(r.json.on, false);
  await wait(10500);
  let c = await chat(keyA);
  assert.equal(c.status, 503);
  assert.match((await c.json()).error.message, /paused by its operator/);
  r = await req(P, '/auth/me');
  assert.equal(r.json.paused, true);
  assert.equal(r.json.signups, false);
  assert.equal((await req(P, '/auth/signup', { method: 'POST', body: { email: 'cy@example.com', password: 'another long pass' } })).status, 403);
  assert.equal((await req(P, '/auth/login', { method: 'POST', body: { email: 'ana@example.com', password: 'correct horse battery' } })).status, 200);
  await op('', { method: 'PATCH', body: { on: true } });
  await wait(10500);
  assert.equal((await chat(keyA)).status, 200);
  ok('service switch stops and restarts every agent key; sign-up closes while off');

  // Sign-up closed on its own.
  await op('', { method: 'PATCH', body: { signups: false } });
  assert.equal((await req(P, '/auth/signup', { method: 'POST', body: { email: 'cy@example.com', password: 'another long pass' } })).status, 403);
  await op('', { method: 'PATCH', body: { signups: true } });
  assert.equal((await req(P, '/auth/signup', { method: 'POST', body: { email: 'cy@example.com', password: 'another long pass' } })).status, 200);
  ok('sign-up can be closed and reopened');

  // Pause an account: its keys stop, its sessions end, it cannot sign in. Resume undoes all of it.
  A = cookieFrom((await req(P, '/auth/login', { method: 'POST', body: { email: 'ana@example.com', password: 'correct horse battery' } })).setCookie);
  r = await op('/users/' + ana.id + '/pause', { method: 'POST', body: { on: true } });
  assert.equal(r.status, 200, J(r.json));
  c = await chat(keyA);
  assert.equal(c.status, 403);
  assert.match((await c.json()).error.message, /paused/);
  assert.equal((await req(P, '/admin/config', { cookie: A })).status, 401);
  r = await req(P, '/auth/login', { method: 'POST', body: { email: 'ana@example.com', password: 'correct horse battery' } });
  assert.equal(r.status, 403);
  assert.match(r.json.error.message, /paused/);
  assert.equal((await req(P, '/auth/login', { method: 'POST', body: { email: 'ana@example.com', password: 'wrong wrong wrong' } })).status, 401, 'wrong password does not reveal the pause');
  assert.equal((await op('/users?q=ana')).json.users[0].paused, true);
  await op('/users/' + ana.id + '/pause', { method: 'POST', body: { on: false } });
  assert.equal((await chat(keyA)).status, 200);
  assert.equal((await req(P, '/auth/login', { method: 'POST', body: { email: 'ana@example.com', password: 'correct horse battery' } })).status, 200);
  ok('pause stops keys and sign-in; resume restores both');

  // Reset link: one use, sets a new password, signs out old sessions and signs in.
  const B0 = cookieFrom((await req(P, '/auth/login', { method: 'POST', body: { email: 'ben@example.com', password: 'battery staple horse' } })).setCookie);
  r = await op('/users/' + ben.id + '/reset', { method: 'POST', body: {} });
  assert.equal(r.status, 200, J(r.json));
  assert.equal(r.json.email, 'ben@example.com');
  assert.ok(r.json.link.startsWith(P + '/#reset=krr_'), r.json.link);
  const tok = r.json.link.split('#reset=')[1];
  r = await req(P, '/auth/reset', { method: 'POST', body: { token: tok, password: 'short' } });
  assert.equal(r.status, 400, 'weak password refused, link still good');
  r = await req(P, '/auth/reset', { method: 'POST', body: { token: tok, password: 'fresh start password' }, origin: 'https://evil.example' });
  assert.equal(r.status, 403, 'cross-site reset refused');
  r = await req(P, '/auth/reset', { method: 'POST', body: { token: tok, password: 'fresh start password' } });
  assert.equal(r.status, 200, J(r.json));
  assert.match(r.setCookie, /kr_s=krs_/);
  assert.equal((await req(P, '/admin/config', { cookie: B0 })).status, 401, 'old sessions end');
  assert.equal((await req(P, '/auth/reset', { method: 'POST', body: { token: tok, password: 'another fresh password' } })).status, 400, 'link works once');
  assert.equal((await req(P, '/auth/login', { method: 'POST', body: { email: 'ben@example.com', password: 'battery staple horse' } })).status, 401);
  assert.equal((await req(P, '/auth/login', { method: 'POST', body: { email: 'ben@example.com', password: 'fresh start password' } })).status, 200);
  ok('reset link sets a new password once and signs out old sessions');

  // A newer link replaces the older one.
  const l1 = (await op('/users/' + ben.id + '/reset', { method: 'POST', body: {} })).json.link.split('#reset=')[1];
  const l2 = (await op('/users/' + ben.id + '/reset', { method: 'POST', body: {} })).json.link.split('#reset=')[1];
  assert.equal((await req(P, '/auth/reset', { method: 'POST', body: { token: l1, password: 'one more password' } })).status, 400);
  assert.equal((await req(P, '/auth/reset', { method: 'POST', body: { token: l2, password: 'one more password' } })).status, 200);
  ok('only the newest reset link works');

  // Delete: data, keys and sign-in gone; other accounts unaffected.
  r = await op('/users/' + ana.id, { method: 'DELETE' });
  assert.equal(r.status, 200, J(r.json));
  assert.equal((await chat(keyA)).status, 401);
  assert.equal((await req(P, '/auth/login', { method: 'POST', body: { email: 'ana@example.com', password: 'correct horse battery' } })).status, 401);
  r = await op('');
  assert.equal(r.json.users, 2);
  assert.equal((await op('/users/' + ana.id, { method: 'DELETE' })).status, 400, 'already gone');
  assert.equal((await op('/users/nothex/pause', { method: 'POST', body: {} })).status, 400);
  assert.equal((await req(P, '/auth/login', { method: 'POST', body: { email: 'ben@example.com', password: 'one more password' } })).status, 200);
  ok('delete removes the account, its data and keys');

  console.log('OPERATOR TESTS PASSED');
} catch (e) {
  console.error(e);
  console.error(logs.slice(-4000));
  process.exitCode = 1;
} finally {
  stop();
  setTimeout(() => process.exit(process.exitCode || 0), 300);
}
