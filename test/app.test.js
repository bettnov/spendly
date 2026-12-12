import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { openDb, tx } from '../src/db/connection.js';
import { initSchema } from '../src/db/schema.js';
import { ValidationError, NotFound, errorHandler } from '../src/lib/errors.js';

async function start(app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

test('schema has no REAL column and can be created twice', () => {
  const db = openDb(':memory:');
  initSchema(db);
  initSchema(db);
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
    for (const col of db.prepare(`PRAGMA table_info(${name})`).all()) {
      assert.notEqual(col.type.toUpperCase(), 'REAL', `${name}.${col.name}`);
    }
  }
});

test('schema constraints', () => {
  const db = openDb(':memory:');
  initSchema(db);
  db.prepare("INSERT INTO categories (name, position) VALUES ('A', 0)").run();
  const ins = db.prepare(
    'INSERT INTO payments (date, amount_c, category_id, source) VALUES (?, ?, ?, ?)',
  );
  ins.run('2026-11-01', 100, 1, 'bank');
  assert.throws(() => ins.run('2026-11-01', 0, 1, 'bank'));
  assert.throws(() => ins.run('2026-11-01', 2.6, 1, 'bank'));
  assert.throws(() => ins.run('2026-11-01', 'abc', 1, 'bank'));
  const insInc = db.prepare('INSERT INTO incomes (date, amount_c, source) VALUES (?, ?, ?)');
  insInc.run('2026-11-01', 100, 'bank');
  assert.throws(() => insInc.run('2026-11-01', 2.6, 'bank'));
  assert.throws(() => insInc.run('2026-11-01', 'abc', 'bank'));
  assert.throws(() => ins.run('2026-11-01', 100, 1, 'paypal'));
  assert.throws(() => ins.run('2026-11-01', 100, 99, 'bank'));
  assert.throws(() => db.prepare("INSERT INTO categories (name) VALUES ('A')").run());
  // a used category cannot be deleted
  assert.throws(() => db.prepare('DELETE FROM categories WHERE id = 1').run());
  // deleting a category deletes its rules
  db.prepare("INSERT INTO categories (name, position) VALUES ('B', 1)").run();
  db.prepare("INSERT INTO rules (pattern, category_id) VALUES ('billa', 2)").run();
  db.prepare('DELETE FROM categories WHERE id = 2').run();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rules').get().n, 0);
});

test('tx commits and rolls back', () => {
  const db = openDb(':memory:');
  initSchema(db);
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM categories').get().n;
  tx(db, () => db.prepare("INSERT INTO categories (name) VALUES ('A')").run());
  assert.equal(count(), 1);
  assert.throws(() =>
    tx(db, () => {
      db.prepare("INSERT INTO categories (name) VALUES ('B')").run();
      throw new Error('boom');
    }),
  );
  assert.equal(count(), 1);
});

test('tx keeps the original error when SQLite has already rolled back', () => {
  const db = openDb(':memory:');
  initSchema(db);
  assert.throws(
    () =>
      tx(db, () => {
        db.exec('ROLLBACK'); // the same state as after an automatic rollback
        throw new Error('disk full');
      }),
    /disk full/,
  );
  // the connection can be used again
  tx(db, () => db.prepare("INSERT INTO categories (name) VALUES ('A')").run());
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM categories').get().n, 1);
});

test('errorHandler turns errors into JSON', async () => {
  const app = createApp({ dbPath: ':memory:', password: 'x' });
  // mount test routes before the 404 by using a fresh app with the same handler
  const express = (await import('express')).default;
  const t = express();
  t.get('/validation', () => { throw new ValidationError('INVALID_DATE', 'Invalid date.'); });
  t.get('/notfound', () => { throw new NotFound(); });
  t.get('/item/:id', (req, res) => res.json({ id: req.params.id }));
  t.get('/uri-bug', () => { throw new URIError('a bug in our code'); });
  t.get('/boom', () => { throw new Error('secret stack info'); });
  t.use(errorHandler);
  const { base, close } = await start(t);
  const origError = console.error;
  console.error = () => {};
  try {
    let r = await fetch(`${base}/validation`);
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: 'Invalid date.', code: 'INVALID_DATE' });
    r = await fetch(`${base}/notfound`);
    assert.equal(r.status, 404);
    assert.equal((await r.json()).code, 'NOT_FOUND');
    // an address that cannot be decoded is the client's error, a URIError from our code is not
    r = await fetch(`${base}/item/%ZZ`);
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: 'Invalid request.', code: 'BAD_REQUEST' });
    r = await fetch(`${base}/uri-bug`);
    assert.equal(r.status, 500);
    r = await fetch(`${base}/boom`);
    assert.equal(r.status, 500);
    assert.deepEqual(await r.json(), { error: 'Something went wrong on the server.', code: 'INTERNAL' });
  } finally {
    console.error = origError;
    close();
  }
  assert.ok(app.locals.db);
});

test('createApp: unknown /api path is a JSON 404', async () => {
  const app = createApp({ dbPath: ':memory:', password: 'x' });
  const { base, close } = await start(app);
  try {
    // logged out: 401 (since step 2); logged in: 404
    assert.equal((await fetch(`${base}/api/nothing`)).status, 401);
    const login = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'x' }),
    });
    const cookie = login.headers.getSetCookie()[0].split(';')[0];
    const r = await fetch(`${base}/api/nothing`, { headers: { cookie } });
    assert.equal(r.status, 404);
    assert.equal((await r.json()).code, 'NOT_FOUND');
  } finally {
    close();
  }
});

test('body parser client errors are 400 BAD_REQUEST, not 500', async () => {
  const app = createApp({ dbPath: ':memory:', password: 'x' });
  const { base, close } = await start(app);
  const origError = console.error;
  let logged = 0;
  console.error = () => logged++;
  try {
    const send = (headers, body) =>
      fetch(`${base}/api/x`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body,
      });
    // corrupt compressed body (error has status 400 but no `type`)
    let r = await send({ 'Content-Encoding': 'gzip' }, 'notgzip');
    assert.equal(r.status, 400);
    assert.equal((await r.json()).code, 'BAD_REQUEST');
    // unsupported content encoding
    r = await send({ 'Content-Encoding': 'bogus' }, '{}');
    assert.equal(r.status, 415);
    assert.equal((await r.json()).code, 'BAD_REQUEST');
    // unsupported charset
    r = await send({ 'Content-Type': 'application/json; charset=foo' }, '{}');
    assert.equal(r.status, 415);
    assert.equal((await r.json()).code, 'BAD_REQUEST');
    // malformed JSON
    r = await send({}, '{bad');
    assert.equal(r.status, 400);
    assert.equal((await r.json()).code, 'BAD_REQUEST');
  } finally {
    console.error = origError;
    close();
  }
  assert.equal(logged, 0);
});

test('server exits with code 1 when the port is already in use', async () => {
  const { createServer } = await import('node:net');
  const { spawn } = await import('node:child_process');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const blocker = createServer();
  await new Promise((r) => blocker.listen(0, '127.0.0.1', r));
  const port = blocker.address().port;
  const dataDir = mkdtempSync(join(tmpdir(), 'spendly-port-'));
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir };
  env.NODE_ENV = 'development';
  env.APP_PASSWORD = 'test';
  delete env.SEED_DEMO;
  const child = spawn(process.execPath, ['server.js'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const code = await new Promise((r) => child.on('exit', r));
  blocker.close();
  rmSync(dataDir, { recursive: true, force: true });
  assert.equal(code, 1);
  assert.match(out, /could not start on 127\.0\.0\.1:\d+/);
  assert.match(out, /EADDRINUSE|in use/i);
  assert.doesNotMatch(out, /listening/);
});
