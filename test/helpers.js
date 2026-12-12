import { createApp } from '../src/app.js';

// Starts the app on port 0 and returns a fetch that keeps the login cookie.
export async function startApp({ login = true, password = 'test-pass', ...options } = {}) {
  const app = createApp({ dbPath: ':memory:', password, ...options });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';

  async function request(path, init = {}) {
    const headers = { ...(init.headers || {}) };
    if (cookie) headers.cookie = cookie;
    const res = await fetch(base + path, { ...init, headers });
    const set = res.headers.getSetCookie();
    if (set.length) {
      const [pair] = set[set.length - 1].split(';');
      cookie = pair.endsWith('=') ? '' : pair; // a cleared cookie has an empty value
    }
    return res;
  }

  function json(path, method, body) {
    return request(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  const ctx = {
    app,
    base,
    password,
    fetch: request,
    json,
    get cookie() {
      return cookie;
    },
    set cookie(v) {
      cookie = v;
    },
    logIn: (pw = password) => json('/api/login', 'POST', { password: pw }),
    close: () => new Promise((r) => server.close(r)),
  };
  if (login) await ctx.logIn();
  return ctx;
}

// Seeded random generator (mulberry32). Returns rnd(n): an integer from 0 to n - 1.
export function makeRnd(seed) {
  let s = seed >>> 0;
  return (n) => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}
