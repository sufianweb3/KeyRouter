// First-run defaults only. Everything here can be changed from the dashboard afterwards.
// billing: 'free' = every model on this key is free to you, 'paid' = every call costs money,
// 'per-model' = the provider marks each model free or paid (OpenRouter).

export const PRESETS = {
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', billing: 'per-model', limits: { rpm: 20 }, quotaScope: 'key', headers: { 'X-Title': 'KeyRouter' } },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', billing: 'free', quotaScope: 'model', resetTz: 'America/Los_Angeles' },
  groq: { baseUrl: 'https://api.groq.com/openai/v1', billing: 'free', quotaScope: 'model' },
  cerebras: { baseUrl: 'https://api.cerebras.ai/v1', billing: 'free', quotaScope: 'model' },
  nvidia: { baseUrl: 'https://integrate.api.nvidia.com/v1', billing: 'free', limits: { rpm: 40 } },
  mistral: { baseUrl: 'https://api.mistral.ai/v1', billing: 'free' },
  github: { baseUrl: 'https://models.github.ai/inference', billing: 'free' },
  sambanova: { baseUrl: 'https://api.sambanova.ai/v1', billing: 'free' },
  together: { baseUrl: 'https://api.together.xyz/v1', billing: 'paid' },
  deepseek: { baseUrl: 'https://api.deepseek.com/v1', billing: 'paid' },
  // Free tiers found in the omniroute and freellmapi projects (Nov 2026). Prices are read per model.
  longcat: { baseUrl: 'https://api.longcat.chat/openai/v1', billing: 'free', note: 'Daily free token quota, resets 00:00 UTC.' },
  cohere: { baseUrl: 'https://api.cohere.ai/compatibility/v1', billing: 'free', note: 'Trial key: free, low monthly call limit.' },
  huggingface: { baseUrl: 'https://router.huggingface.co/v1', billing: 'per-model', note: 'Small free monthly credit.' },
  ollama: { baseUrl: 'https://ollama.com/v1', billing: 'free', note: 'Free light-usage tier. Some models need a paid plan.' },
  sealion: { baseUrl: 'https://api.sea-lion.ai/v1', billing: 'free', limits: { rpm: 10 } },
  navy: { baseUrl: 'https://api.navy/v1', billing: 'per-model', limits: { rpm: 20, tpd: 150000 }, headers: { 'User-Agent': 'Mozilla/5.0 (KeyRouter)' }, note: '150K free tokens a day.' },
  xkiro: { baseUrl: 'https://api.xkiro.com/v1', billing: 'per-model', limits: { tpd: 5000000 }, note: '5M free tokens a day.' },
  anyapi: { baseUrl: 'https://api.anyapi.ai/v1', billing: 'per-model', limits: { tpd: 100000 }, note: '100K free tokens a day on free and basic models.' },
  routeway: { baseUrl: 'https://api.routeway.ai/v1', billing: 'per-model', limits: { rpm: 5, rpd: 200 }, headers: { 'User-Agent': 'Mozilla/5.0 (KeyRouter)' }, note: ':free models, about 200 a day.' },
  airforce: { baseUrl: 'https://api.airforce/v1', billing: 'per-model', limits: { rpm: 1 }, note: 'Only 1 request a minute per account.' },
  beatapi: { baseUrl: 'https://api.beatapi.io/v1', billing: 'per-model' },
  bazaarlink: { baseUrl: 'https://api.bazaarlink.ai/v1', billing: 'per-model', note: 'Use the auto:free model.' },
  iteracompute: { baseUrl: 'https://api.iteracompute.com/v1', billing: 'per-model', note: 'Monthly free token allowance: set it under Settings.' },
  chutes: { baseUrl: 'https://llm.chutes.ai/v1', billing: 'per-model', note: 'Prices are read per model. Free keys may get 402 on paid models.' },
  requesty: { baseUrl: 'https://router.requesty.ai/v1', billing: 'per-model' },
  agnes: { baseUrl: 'https://apihub.agnes-ai.com/v1', billing: 'per-model' },
  opencode: { baseUrl: 'https://opencode.ai/zen/v1', billing: 'per-model', note: 'Free models refuse calls from outside the OpenCode app.' },
  // Gateways people use with KeyRouter (Nov 2026). Each reads its prices per model, so free ones are found by themselves.
  crowllm: { baseUrl: 'https://crowllm.com/v1', billing: 'per-model' },
  numes: { baseUrl: 'https://api.numes.ai/api/v1', billing: 'per-model' },
  tokenharbor: { baseUrl: 'https://tokenharbor.ai/v1', billing: 'per-model' },
  centai: { baseUrl: 'https://api.cent-ai.dev/v1', billing: 'per-model' },
  aimlapi: { baseUrl: 'https://api.aimlapi.com/v1', billing: 'per-model' },
  aionlabs: { baseUrl: 'https://api.aionlabs.ai/v1', billing: 'per-model' },
  coarena: { baseUrl: 'https://coarena.ai/api/v1', billing: 'per-model' },
  freemodel: { baseUrl: 'https://freemodel.in/v1', billing: 'per-model' },
  gonka: { baseUrl: 'https://proxy.gonkabroker.com/v1', billing: 'per-model' },
  inferbase: { baseUrl: 'https://api.inferbase.ai/v1', billing: 'per-model' },
  moonmath: { baseUrl: 'https://zro.moonmath.ai/v1', billing: 'per-model' },
  respan: { baseUrl: 'https://gateway.respan.ai/v1', billing: 'per-model' },
  runcomputer: { baseUrl: 'https://api.runcomputer.cloud/v1', billing: 'per-model' },
  toptools: { baseUrl: 'https://top-tools-ai.com/api/v1', billing: 'per-model' },
  infron: { baseUrl: 'https://llm.onerouter.pro/v1', billing: 'per-model' },
  // No key needed. Limits are per IP, and Cloudflare shares IPs, so expect them to be busy at times.
  kilo: { baseUrl: 'https://api.kilo.ai/api/gateway/v1', billing: 'per-model', keyless: true, note: 'No key. :free models, about 200 requests an hour. Free prompts may be used for training.' },
  ovh: { baseUrl: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1', billing: 'free', keyless: true, quotaScope: 'model', limits: { rpm: 2 }, note: 'No key. About 2 requests a minute per model.' },
};

// Optional hand-made routes. Smart routing (auto, coding, reasoning ...) needs none.
export const DEFAULT_ROUTES = {};

export const DEFAULT_SETTINGS = {
  defaultRoute: 'auto',
  maxAttempts: 12,
  timeoutMs: 90000,
  waitSecs: 20,
  mode: 'free',
  paidDailyCap: 100,
  fastFirst: true, // among near-equal models, prefer the one that answers faster
  manualFallback: true, // a model picked by name falls back to auto when it is busy or failing
  cacheSecs: 0, // answer an identical request again from memory for this long (0 = off)
  autoOffDays: 3, // pause a provider whose keys have all failed this many days (0 = never)
  rotateDays: 90, // remind to replace keys older than this (0 = off)
  accent: '#ff6a13', // dashboard accent color
};
