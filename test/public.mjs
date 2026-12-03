// Public mode end to end: real Worker under `wrangler dev -c wrangler.public.jsonc`, a mock provider,
// two accounts. Checks sign-up and sign-in, that accounts cannot see or use each other's data,
// that spoofed headers and cross-site requests are refused, the daily limit and account deletion.
import http from 'node:http';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const PORT = 9810;
const MOCK = 9911;
const B = 'http://127.0.0.1:' + PORT;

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

fs.rmSync('test/.state-public', { recursive: true, force: true });
fs.writeFileSync('test/.public.env', 'BENCH_OFF=1\nLEARN_OFF=1\nDIR_OFF=1\nPUBLIC_DAILY_CAP=4\nPUBLIC_ALLOW_HTTP=1\nPBKDF2_ITER=10000\n');
const proc = spawn('npx', ['wrangler', 'dev', '-c', 'wrangler.public.jsonc', '--port', String(PORT), '--ip', '127.0.0.1', '--env-file', 'test/.public.env', '--persist-to', 'test/.state-public'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
let logs = '';
proc.stdout.on('data', (d) => (logs += d));
proc.stderr.on('data', (d) => (logs += d));
const stop = () => {
  try { process.kill(-proc.pid); } catch { /* gone */ }
  mock.close();
};

async function waitUp() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(B + '/health');
      if (r.ok) return;
    } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('wrangler did not start\n' + logs.slice(-2000));
}

const J = (o) => JSON.stringify(o);
async function req(path, { method = 'GET', body, cookie, origin = B, headers = {} } = {}) {
  const h = Object.assign({ 'content-type': 'application/json' }, headers);
  if (cookie) h.cookie = cookie;
  if (origin) h.origin = origin;
  const r = await fetch(B + path, { method, headers: h, body: body == null ? undefined : J(body) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, setCookie: r.headers.get('set-cookie') || '' };
}
const cookieFrom = (sc) => (sc.match(/kr_s=[^;]*/) || [''])[0];
const ok = (name) => console.log('ok   ' + name);

try {
  await waitUp();

  let r = await req('/auth/me');
  assert.equal(r.status, 200);
  assert.equal(r.json.public, true);
  assert.equal(r.json.signedIn, false);
  ok('public mode answers /auth/me');

  r = await req('/auth/signup', { method: 'POST', body: { email: 'a@example.com', password: 'short' } });
  assert.equal(r.status, 400);
  r = await req('/auth/signup', { method: 'POST', body: { email: 'not-an-email', password: 'a-long-enough-pass' } });
  assert.equal(r.status, 400);
  r = await req('/auth/signup', { method: 'POST', body: { email: 'a@example.com', password: 'correct horse battery' }, origin: 'https://evil.example' });
  assert.equal(r.status, 403, 'cross-site sign-up refused');
  ok('weak passwords, bad emails and cross-site sign-ups refused');

  r = await req('/auth/signup', { method: 'POST', body: { email: 'A@Example.com', password: 'correct horse battery' } });
  assert.equal(r.status, 200, J(r.json));
  assert.match(r.setCookie, /kr_s=krs_[a-f0-9]{64}/);
  assert.match(r.setCookie, /HttpOnly/);
  assert.match(r.setCookie, /SameSite=Strict/);
  assert.equal(r.json.token, undefined, 'session token never in the body');
  let A = cookieFrom(r.setCookie);
  r = await req('/auth/signup', { method: 'POST', body: { email: 'a@example.com', password: 'another long pass' } });
  assert.equal(r.status, 409);
  r = await req('/auth/signup', { method: 'POST', body: { email: 'b@example.com', password: 'battery staple horse' } });
  assert.equal(r.status, 200);
  const Bc = cookieFrom(r.setCookie);
  ok('sign-up sets an HttpOnly SameSite cookie; one account per email');

  r = await req('/auth/login', { method: 'POST', body: { email: 'a@example.com', password: 'wrong password!' } });
  assert.equal(r.status, 401);
  r = await req('/auth/login', { method: 'POST', body: { email: 'a@example.com', password: 'correct horse battery' } });
  assert.equal(r.status, 200);
  A = cookieFrom(r.setCookie);
  r = await req('/auth/me', { cookie: A });
  assert.equal(r.json.signedIn, true);
  assert.equal(r.json.email, 'a@example.com');
  ok('sign-in with the right password only');

  r = await req('/admin/config');
  assert.equal(r.status, 401, 'no cookie, no dashboard');
  r = await req('/admin/config', { headers: { 'x-kr-tenant': 'aaaaaaaaaaaa' } });
  assert.equal(r.status, 401, 'spoofed account header ignored');
  r = await req('/admin/config', { headers: { authorization: 'Bearer anything' } });
  assert.equal(r.status, 401);
  r = await req('/admin/settings', { method: 'PUT', body: { mode: 'best' }, cookie: A, origin: 'https://evil.example' });
  assert.equal(r.status, 403, 'cross-site change refused');
  r = await req('/internal/wipe', { method: 'POST', cookie: A });
  assert.equal(r.status, 404);
  ok('no session, spoofed headers, cross-site changes and internal paths are refused');

  // Account A connects the mock provider and makes an agent key.
  r = await req('/admin/providers/mock', { method: 'PUT', body: { baseUrl: 'http://127.0.0.1:' + MOCK + '/v1' }, cookie: A });
  assert.equal(r.status, 200, J(r.json));
  r = await req('/admin/providers/mock/keys', { method: 'POST', body: { key: 'mock-key-123456' }, cookie: A });
  assert.equal(r.status, 200, J(r.json));
  r = await req('/admin/router-keys', { method: 'POST', body: { label: 'agent-a' }, cookie: A });
  assert.equal(r.status, 200, J(r.json));
  const keyA = r.json.key;
  assert.match(keyA, /^sk-router-[a-f0-9]{12}-[a-f0-9]{48}$/);
  ok('account A connects a provider and gets a scoped agent key');

  // Account B sees none of it.
  r = await req('/admin/config', { cookie: Bc });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json.providers).filter((n) => r.json.providers[n].keys && r.json.providers[n].keys.length), []);
  assert.equal(r.json.routerKeys.length, 0);
  r = await req('/admin/dashboard', { cookie: Bc });
  assert.equal(r.json.agentKeys.length, 0);
  ok("account B cannot see account A's providers or keys");

  const chat = (key) => fetch(B + '/v1/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: J({ model: 'auto', messages: [{ role: 'user', content: 'ping' }] }) });
  let c = await chat(keyA);
  assert.equal(c.status, 200, await c.clone().text());
  assert.equal((await c.json()).choices[0].message.content, 'pong');
  // A's secret with B's account id must fail: the id only picks the account, the secret is checked there.
  const meB = (await req('/admin/router-keys', { method: 'POST', body: { label: 'agent-b' }, cookie: Bc })).json.key;
  const idB = meB.slice(10, 22);
  c = await chat('sk-router-' + idB + keyA.slice(22));
  assert.equal(c.status, 401);
  c = await chat('sk-router-' + keyA.slice(23));
  assert.equal(c.status, 401);
  c = await chat(meB);
  assert.notEqual(c.status, 200, 'B has no providers, so no answer');
  ok("agent keys work only for their own account");

  // Daily limit per account (4 in this test): 1 used above, 3 more pass, the 5th is refused.
  for (let i = 0; i < 3; i++) assert.equal((await chat(keyA)).status, 200);
  c = await chat(keyA);
  assert.equal(c.status, 429);
  assert.match((await c.json()).error.message, /daily limit/);
  r = await req('/admin/dashboard', { cookie: A });
  assert.equal(r.json.account.today, 4);
  r = await req('/admin/reset', { method: 'POST', body: {}, cookie: A });
  assert.equal((await chat(keyA)).status, 429, 'reset does not clear the account limit');
  ok('daily limit per account, shown on the dashboard and not resettable');

  // Password change: other sessions end, the old password stops working.
  const A2 = cookieFrom((await req('/auth/login', { method: 'POST', body: { email: 'a@example.com', password: 'correct horse battery' } })).setCookie);
  r = await req('/auth/password', { method: 'POST', body: { current: 'nope nope nope', next: 'a brand new password' }, cookie: A });
  assert.equal(r.status, 400);
  r = await req('/auth/password', { method: 'POST', body: { current: 'correct horse battery', next: 'a brand new password' }, cookie: A });
  assert.equal(r.status, 200, J(r.json));
  assert.equal((await req('/admin/config', { cookie: A2 })).status, 401, 'other browser signed out');
  assert.equal((await req('/admin/config', { cookie: A })).status, 200, 'this browser stays signed in');
  assert.equal((await req('/auth/login', { method: 'POST', body: { email: 'a@example.com', password: 'correct horse battery' } })).status, 401);
  ok('password change signs out other browsers');

  // Delete account: wrong password refused; then data, agent keys and sign-in are gone.
  r = await req('/auth/delete', { method: 'POST', body: { password: 'wrong wrong wrong' }, cookie: A });
  assert.equal(r.status, 400);
  r = await req('/auth/delete', { method: 'POST', body: { password: 'a brand new password' }, cookie: A });
  assert.equal(r.status, 200, J(r.json));
  assert.equal((await chat(keyA)).status, 401, 'agent key stops at once');
  assert.equal((await req('/admin/config', { cookie: A })).status, 401);
  assert.equal((await req('/auth/login', { method: 'POST', body: { email: 'a@example.com', password: 'a brand new password' } })).status, 401);
  assert.equal((await req('/admin/config', { cookie: Bc })).status, 200, 'other accounts unaffected');
  ok('delete account removes data, agent keys and sign-in');

  // Sign out ends the session on the server too.
  r = await req('/auth/logout', { method: 'POST', body: {}, cookie: Bc });
  assert.match(r.setCookie, /Max-Age=0/);
  assert.equal((await req('/admin/config', { cookie: Bc })).status, 401);
  ok('sign out ends the session');

  console.log('PUBLIC MODE TESTS PASSED');
} catch (e) {
  console.error(e);
  console.error(logs.slice(-3000));
  process.exitCode = 1;
} finally {
  stop();
  setTimeout(() => process.exit(process.exitCode || 0), 300);
}
