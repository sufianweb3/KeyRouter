// Public mode front door (PUBLIC_MODE=1): anyone can create an account and use KeyRouter without deploying it.
//   /auth/...  sign up, sign in, sign out, change password, delete account (Accounts Durable Object)
//   /admin/... the dashboard API, for the signed-in account only (session cookie, same origin)
//   /v1/...    the router, for agent keys; the key names its account, which only that account's object knows
// Every account has its own KeyRouter Durable Object, so accounts never share providers, keys or usage.
import { handle } from './http.js';
import { json } from './router.js';

const COOKIE = 'kr_s';
const AGENT_KEY = /^sk-router-([a-f0-9]{12})-[a-f0-9]{48}$/;

const accounts = (env) => env.ACCOUNTS.get(env.ACCOUNTS.idFromName('accounts'));
const tenant = (env, id) => env.ROUTER.get(env.ROUTER.idFromName('t:' + id));
const ipOf = (req) => req.headers.get('cf-connecting-ip') || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local';
const call = (env, path, body) => accounts(env).fetch('https://accounts' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

function cookieOf(req) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)kr_s=([^;]+)/);
  return m ? m[1] : '';
}

function setCookie(url, token, maxAge) {
  return COOKIE + '=' + (token || '') + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + (token ? maxAge : 0) + (url.protocol === 'https:' ? '; Secure' : '');
}

// Changes must come from this site's own pages: the Origin check, plus the SameSite cookie, stops other sites.
function sameOrigin(req, url) {
  const o = req.headers.get('origin');
  if (o) return o === url.origin;
  const f = req.headers.get('sec-fetch-site');
  return !f || f === 'same-origin' || f === 'none';
}

function bearer(req) {
  const h = req.headers.get('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : (req.headers.get('x-api-key') || '').trim();
}

async function whoIs(req, env) {
  const token = cookieOf(req);
  if (!token) return null;
  const r = await call(env, '/session', { token });
  return r.ok ? r.json() : null;
}

const limits = (env) => ({ dailyCap: Number(env.PUBLIC_DAILY_CAP) || 1000 });

async function auth(request, env, url, p) {
  if (p === '/auth/me' && request.method === 'GET') {
    const me = await whoIs(request, env);
    return json(200, Object.assign({ public: true, signedIn: !!me, email: me ? me.email : null, signups: env.PUBLIC_SIGNUPS !== 'off' }, limits(env)), { 'cache-control': 'no-store' });
  }
  if (request.method !== 'POST') return json(405, { error: { message: 'Use POST' } });
  if (!sameOrigin(request, url)) return json(403, { error: { message: 'Cross-site request refused' } });
  const body = (await request.json().catch(() => null)) || {};
  const ip = ipOf(request);
  const token = cookieOf(request);

  if (p === '/auth/signup' || p === '/auth/login') {
    const r = await call(env, p.slice(5), { email: body.email, password: body.password, ip });
    const out = await r.json();
    if (!r.ok) return json(r.status, out);
    return json(200, { ok: true, email: out.email }, { 'set-cookie': setCookie(url, out.token, out.maxAge), 'cache-control': 'no-store' });
  }
  if (p === '/auth/logout') {
    if (token) await call(env, '/logout', { token });
    return json(200, { ok: true }, { 'set-cookie': setCookie(url, '', 0) });
  }
  if (p === '/auth/password') {
    const r = await call(env, '/password', { token, current: body.current, next: body.next });
    return json(r.status, await r.json());
  }
  if (p === '/auth/delete') {
    const v = await call(env, '/verify', { token, password: body.password });
    const vo = await v.json();
    if (!v.ok) return json(v.status, vo);
    // Wipe the account's data first, so its agent keys stop working before the account goes.
    const w = await tenant(env, vo.id).fetch('https://do/internal/wipe', { method: 'POST' });
    if (!w.ok) return json(500, { error: { message: 'Could not delete your data. Try again.' } });
    await call(env, '/delete', { token });
    return json(200, { ok: true }, { 'set-cookie': setCookie(url, '', 0) });
  }
  return json(404, { error: { message: 'not found' } });
}

// The account's own KeyRouter gets the request with the account id set by us, never by the caller.
function forward(request, id, email) {
  const r = new Request(request);
  for (const h of ['cookie', 'x-kr-tenant', 'x-kr-email', 'x-kr-cap']) r.headers.delete(h);
  if (id) {
    r.headers.set('x-kr-tenant', id);
    if (email) r.headers.set('x-kr-email', email);
  }
  return r;
}

export async function handlePublic(request, env, assets) {
  const url = new URL(request.url);
  const p = url.pathname;
  if (p.startsWith('/internal')) return json(404, { error: { message: 'not found' } });
  if (p.startsWith('/auth/')) return auth(request, env, url, p);
  return handle(request, assets, async (req) => {
    if (p.startsWith('/admin/')) {
      if (req.method !== 'GET' && !sameOrigin(req, url)) return json(403, { error: { message: 'Cross-site request refused' } });
      const me = await whoIs(req, env);
      if (!me) return json(401, { error: { message: 'Your session ended. Sign in again.' } });
      return tenant(env, me.id).fetch(forward(req, me.id, me.email));
    }
    const m = bearer(req).match(AGENT_KEY);
    if (!m) return json(401, { error: { message: 'invalid router key' } });
    return tenant(env, m[1]).fetch(forward(req, null));
  });
}
