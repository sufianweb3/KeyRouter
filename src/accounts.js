// Public mode: accounts and sign-in. One instance of this Durable Object holds every account.
// Passwords are stored only as salted PBKDF2-SHA256 hashes. Sessions are random tokens, stored hashed,
// and reach the browser only as an HttpOnly cookie. Each account's providers, keys and usage live in their
// own KeyRouter Durable Object ("t:<account id>"), so one account can never read another's data.
import { json } from './router.js';

const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
const rand = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const fromHex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
const sha = async (t) => hex(await crypto.subtle.digest('SHA-256', enc.encode(t)));
const day = () => new Date().toISOString().slice(0, 10);
const HOUR = 3600000;
const SESSION_DAYS = 30;
const MIN_PASSWORD = 10;
const COMMON = new Set(['password123', 'password1234', '1234567890', '12345678910', 'qwertyuiop', 'iloveyou123', 'letmein123', 'admin12345', 'welcome123', 'abcdefghij', '1q2w3e4r5t', 'qwerty12345', 'passw0rd123']);

function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function hashPassword(password, salt, iter) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(salt), iterations: iter }, key, 256));
}

export function cleanEmail(e) {
  const x = String(e || '').trim().toLowerCase();
  return x.length <= 254 && /^[^\s@]{1,64}@[^\s@]+\.[a-z]{2,}$/.test(x) ? x : '';
}

export function passwordProblem(p, email) {
  p = String(p || '');
  if (p.length < MIN_PASSWORD) return 'Use at least ' + MIN_PASSWORD + ' characters.';
  if (p.length > 200) return 'Use at most 200 characters.';
  if (/^(.)\1+$/.test(p) || COMMON.has(p.toLowerCase())) return 'That password is too easy to guess.';
  if (email && p.toLowerCase().includes(email.split('@')[0]) && email.split('@')[0].length >= 4) return 'Leave your email name out of the password.';
  return '';
}

export class Accounts {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.iter = Math.min(100000, Math.max(10000, Number(env.PBKDF2_ITER) || 100000));
    // Wrong passwords: per email and per network address, kept in memory (reset when the object restarts).
    this.fails = new Map();
  }

  tooMany(keys) {
    const now = Date.now();
    return keys.some((k) => {
      const f = this.fails.get(k);
      return f && f.n >= 8 && now - f.t < 15 * 60000;
    });
  }

  failed(keys) {
    const now = Date.now();
    for (const k of keys) {
      const f = this.fails.get(k);
      this.fails.set(k, f && now - f.t < 15 * 60000 ? { n: f.n + 1, t: f.t } : { n: 1, t: now });
    }
    if (this.fails.size > 5000) this.fails.clear();
  }

  async newSession(user, email) {
    const token = 'krs_' + rand(32);
    const th = await sha(token);
    const exp = Date.now() + SESSION_DAYS * 24 * HOUR;
    const list = ((await this.ctx.storage.get('S:' + user.id)) || []).filter(Boolean).slice(-19);
    list.push(th);
    await this.ctx.storage.put({ ['s:' + th]: { id: user.id, email, exp }, ['S:' + user.id]: list });
    return { token, id: user.id, email, maxAge: SESSION_DAYS * 24 * 3600 };
  }

  async session(token) {
    if (typeof token !== 'string' || !/^krs_[a-f0-9]{64}$/.test(token)) return null;
    const th = await sha(token);
    const s = await this.ctx.storage.get('s:' + th);
    if (!s) return null;
    if (s.exp < Date.now()) {
      await this.ctx.storage.delete('s:' + th);
      return null;
    }
    return Object.assign({ th }, s);
  }

  async check(email, password) {
    const u = await this.ctx.storage.get('u:' + email);
    // Hash even when the account does not exist, so the answer takes the same time either way.
    const h = await hashPassword(String(password || '').slice(0, 200), u ? u.salt : '00'.repeat(16), u ? u.iter : this.iter);
    return u && same(h, u.hash) ? u : null;
  }

  async endSessions(id, keep) {
    const list = (await this.ctx.storage.get('S:' + id)) || [];
    const gone = list.filter((x) => x !== keep);
    if (gone.length) await this.ctx.storage.delete(gone.map((x) => 's:' + x));
    await this.ctx.storage.put('S:' + id, keep ? [keep] : []);
  }

  async fetch(request) {
    const p = new URL(request.url).pathname;
    const b = (await request.json().catch(() => null)) || {};
    const ip = String(b.ip || 'unknown').slice(0, 64);
    try {
      if (p === '/signup') {
        if (this.env.PUBLIC_SIGNUPS === 'off') return json(403, { error: { message: 'New accounts are closed right now.' } });
        const email = cleanEmail(b.email);
        if (!email) return json(400, { error: { message: 'Enter a valid email address.' } });
        const bad = passwordProblem(b.password, email);
        if (bad) return json(400, { error: { message: bad } });
        const d = day();
        const perIp = (await this.ctx.storage.get('ipsu:' + d + ':' + ip)) || 0;
        const total = (await this.ctx.storage.get('su:' + d)) || 0;
        if (perIp >= 5) return json(429, { error: { message: 'Too many new accounts from your network today. Try again tomorrow.' } });
        if (total >= (Number(this.env.PUBLIC_SIGNUPS_PER_DAY) || 200)) return json(429, { error: { message: 'New accounts are full for today. Try again tomorrow.' } });
        if (await this.ctx.storage.get('u:' + email)) {
          // Same work as a new account, so the reply does not reveal which emails exist.
          await hashPassword(String(b.password), rand(16), this.iter);
          return json(409, { error: { message: 'Could not create the account. If you already have one, sign in.' } });
        }
        let id = rand(6);
        while (await this.ctx.storage.get('i:' + id)) id = rand(6);
        const salt = rand(16);
        const user = { id, salt, iter: this.iter, hash: await hashPassword(String(b.password), salt, this.iter), created: Date.now() };
        await this.ctx.storage.put({ ['u:' + email]: user, ['i:' + id]: email, ['ipsu:' + d + ':' + ip]: perIp + 1, ['su:' + d]: total + 1 });
        this.tidy(d);
        return json(200, await this.newSession(user, email));
      }

      if (p === '/login') {
        const email = cleanEmail(b.email);
        const keys = ['e:' + email, 'ip:' + ip];
        if (this.tooMany(keys)) return json(429, { error: { message: 'Too many attempts. Wait 15 minutes and try again.' } });
        const u = email ? await this.check(email, b.password) : null;
        if (!u) {
          this.failed(keys);
          return json(401, { error: { message: 'Wrong email or password.' } });
        }
        this.fails.delete('e:' + email);
        // Older accounts are moved to the current strength the next time they sign in.
        if (u.iter !== this.iter) {
          u.salt = rand(16);
          u.iter = this.iter;
          u.hash = await hashPassword(String(b.password), u.salt, u.iter);
          await this.ctx.storage.put('u:' + email, u);
        }
        return json(200, await this.newSession(u, email));
      }

      const s = await this.session(b.token);
      if (p === '/session') return s ? json(200, { id: s.id, email: s.email }) : json(401, { error: { message: 'Signed out' } });
      if (!s) return json(401, { error: { message: 'Your session ended. Sign in again.' } });

      if (p === '/logout') {
        await this.ctx.storage.delete('s:' + s.th);
        return json(200, { ok: true });
      }
      if (p === '/password') {
        if (this.tooMany(['e:' + s.email])) return json(429, { error: { message: 'Too many attempts. Wait 15 minutes and try again.' } });
        const u = await this.check(s.email, b.current);
        if (!u) {
          this.failed(['e:' + s.email]);
          return json(400, { error: { message: 'Your current password is not right.' } });
        }
        const bad = passwordProblem(b.next, s.email);
        if (bad) return json(400, { error: { message: bad } });
        u.salt = rand(16);
        u.iter = this.iter;
        u.hash = await hashPassword(String(b.next), u.salt, u.iter);
        await this.ctx.storage.put('u:' + s.email, u);
        // Every other browser is signed out.
        await this.endSessions(s.id, s.th);
        return json(200, { ok: true });
      }
      if (p === '/verify') {
        if (this.tooMany(['e:' + s.email])) return json(429, { error: { message: 'Too many attempts. Wait 15 minutes and try again.' } });
        const u = await this.check(s.email, b.password);
        if (!u) {
          this.failed(['e:' + s.email]);
          return json(400, { error: { message: 'That password is not right.' } });
        }
        return json(200, { id: s.id });
      }
      if (p === '/delete') {
        await this.endSessions(s.id, null);
        await this.ctx.storage.delete(['u:' + s.email, 'i:' + s.id, 'S:' + s.id]);
        return json(200, { ok: true });
      }
      return json(404, { error: { message: 'not found' } });
    } catch (e) {
      return json(500, { error: { message: 'Accounts error: ' + e.message } });
    }
  }

  // Drop sign-up counters from earlier days.
  async tidy(today) {
    const old = await this.ctx.storage.list({ prefix: 'ipsu:', limit: 200 });
    const drop = [...old.keys()].filter((k) => !k.startsWith('ipsu:' + today));
    if (drop.length) await this.ctx.storage.delete(drop);
  }
}
