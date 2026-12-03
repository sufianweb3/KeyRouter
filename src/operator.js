// Operator entrypoint of a public KeyRouter. Your personal KeyRouter reaches it through a service binding
// (CLOUD, entrypoint "Operator"); it has no URL, so nobody on the internet can call it.
//   status()            platform switches and account counts
//   setPlatform(o)      { on, signups }: on=false stops every agent key on the public site within 10 seconds
//   users(o)            { q, from }: accounts, newest first, with today's requests per account
//   pause(id, on)       paused accounts can't sign in and their agent keys stop
//   resetLink(id)       a one-time password reset link, valid 24 hours, to send to that person
//   remove(id)          deletes the account and all its data
import { WorkerEntrypoint } from 'cloudflare:workers';

export class Operator extends WorkerEntrypoint {
  async acc(path, body) {
    const env = this.env;
    if (!env.PUBLIC_MODE || !env.ACCOUNTS) throw new Error('This Worker is not a public KeyRouter');
    const r = await env.ACCOUNTS.get(env.ACCOUNTS.idFromName('accounts')).fetch('https://accounts' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && j.error.message) || 'Accounts error ' + r.status);
    return j;
  }

  tenant(id, path, body) {
    const stub = this.env.ROUTER.get(this.env.ROUTER.idFromName('t:' + id));
    return stub.fetch('https://do' + path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }

  status() {
    return this.acc('/op/status');
  }

  setPlatform(o) {
    return this.acc('/op/set', { on: typeof o.on === 'boolean' ? o.on : undefined, signups: typeof o.signups === 'boolean' ? o.signups : undefined });
  }

  async users(o) {
    const r = await this.acc('/op/users', { q: o && o.q, from: o && o.from });
    const stats = await Promise.all(r.users.map((u) => this.tenant(u.id, '/internal/stats').then((x) => (x.ok ? x.json() : null)).catch(() => null)));
    r.users.forEach((u, i) => Object.assign(u, { today: stats[i] ? stats[i].today : null, keys: stats[i] ? stats[i].keys : null, providers: stats[i] ? stats[i].providers : null }));
    return r;
  }

  async pause(id, on) {
    const r = await this.acc('/op/pause', { id, on: !!on });
    const t = await this.tenant(id, '/internal/pause', { on: !!on });
    if (!t.ok) throw new Error('Could not ' + (on ? 'pause' : 'resume') + ' the agent keys. Try again.');
    return r;
  }

  async resetLink(id) {
    const r = await this.acc('/op/reset', { id });
    return { email: r.email, hours: r.hours, link: (r.origin || '') + '/#reset=' + r.token, origin: r.origin || '' };
  }

  async remove(id) {
    // Data first, so the agent keys stop before the account goes.
    const w = await this.tenant(id, '/internal/wipe', {});
    if (!w.ok) throw new Error('Could not delete the account data. Try again.');
    return this.acc('/op/delete', { id });
  }
}
