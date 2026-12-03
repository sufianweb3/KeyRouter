// KeyRouter on Cloudflare Workers: OpenAI-compatible LLM router + dashboard.
//   /            dashboard (admin key required to load any data)
//   /v1/...      router for agents (agent key required)
//   /admin/...   dashboard API (admin key required, same-origin only)
// Personal mode: all state lives in one Durable Object (the KeyRouter class).
// Public mode (PUBLIC_MODE=1, see wrangler.public.jsonc): people sign up with email and password, and every
// account gets its own KeyRouter Durable Object.
import { KeyRouter } from './router.js';
import { Accounts } from './accounts.js';
import { handle } from './http.js';
import { handlePublic } from './public.js';
import { Operator } from './operator.js';
import HTML from './ui/index.html';
import APP from './ui/app.txt';

export { KeyRouter, Accounts, Operator };

export default {
  async fetch(request, env) {
    if (env.PUBLIC_MODE && env.ACCOUNTS) return handlePublic(request, env, { html: HTML, app: APP });
    return handle(request, { html: HTML, app: APP }, (req) => env.ROUTER.get(env.ROUTER.idFromName('global')).fetch(req));
  },
};
