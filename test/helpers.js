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
