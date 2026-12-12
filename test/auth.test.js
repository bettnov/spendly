import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startApp } from './helpers.js';
import { COOKIE_NAME, SESSION_MS, getSecret, makeToken, sessionKey } from '../src/middleware/auth.js';

test('1.1 wrong password is 401, correct sets an HttpOnly SameSite=Lax cookie', async () => {
  const t = await startApp({ login: false });
  try {
    let r = await t.logIn('nope');
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), { error: 'Wrong password.', code: 'WRONG_PASSWORD' });
    assert.equal(r.headers.getSetCookie().length, 0);
    r = await t.json('/api/login', 'POST', {});
    assert.equal(r.status, 401);
    r = await t.logIn();
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
    const set = r.headers.getSetCookie().join('\n');
    assert.match(set, /HttpOnly/i);
    assert.match(set, /SameSite=Lax/i);
    assert.doesNotMatch(set, /Secure/i);
    assert.match(set, /Expires=/i);
  } finally {
    await t.close();
  }
});

test('1.1 protected routes need a cookie; unknown /api path is 401, then 404', async () => {
  const t = await startApp({ login: false });
  try {
    for (const [method, url] of [
      ['GET', '/api/payments?month=2026-11'],
      ['POST', '/api/payments'],
      ['GET', '/api/overview'],
      ['GET', '/api/backup'],
      ['GET', '/api/x'],
      ['POST', '/api/x'],
    ]) {
      const r = await t.fetch(url, { method });
      assert.equal(r.status, 401, `${method} ${url}`);
      assert.equal((await r.json()).code, 'NOT_LOGGED_IN');
    }
    assert.deepEqual(await (await t.fetch('/api/me')).json(), { loggedIn: false });
    await t.logIn();
    const r = await t.fetch('/api/x');
    assert.equal(r.status, 404);
    assert.equal((await r.json()).code, 'NOT_FOUND');
    assert.deepEqual(await (await t.fetch('/api/me')).json(), { loggedIn: true });
  } finally {
    await t.close();
  }
});

test('7.3 the app cannot be created without a password', () => {
  for (const password of [undefined, null, '']) {
    assert.throws(() => createApp({ dbPath: ':memory:', password }), /password/i);
  }
});

test('1.1 a forged or tampered cookie is rejected', async () => {
  const t = await startApp({ login: false });
  try {
    for (const c of [
      `${COOKIE_NAME}=garbage`,
      `${COOKIE_NAME}=${Date.now() + 1e9}.${'0'.repeat(64)}`,
    ]) {
      t.cookie = c;
      assert.deepEqual(await (await t.fetch('/api/me')).json(), { loggedIn: false });
      assert.equal((await t.fetch('/api/x')).status, 401);
    }
  } finally {
    await t.close();
  }
});

test('1.2 login survives a restart; expired cookie and a new password do not', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spendly-auth-'));
  const dbPath = path.join(dir, 'spendly.db');
  let t = await startApp({ dbPath, password: 'one' });
  const cookie = t.cookie;
  assert.ok(cookie.startsWith(`${COOKIE_NAME}=`));
  const secret = getSecret(t.app.locals.db);
  await t.close();
  t.app.locals.db.close();

  // same db file, same password: still logged in
  t = await startApp({ dbPath, password: 'one', login: false });
  t.cookie = cookie;
  assert.deepEqual(await (await t.fetch('/api/me')).json(), { loggedIn: true });
  // a validly signed cookie with exp in the past
  t.cookie = `${COOKIE_NAME}=${makeToken(sessionKey(secret, 'one'), Date.now() - 1000)}`;
  assert.deepEqual(await (await t.fetch('/api/me')).json(), { loggedIn: false });
  await t.close();
  t.app.locals.db.close();

  // different password: logged out
  t = await startApp({ dbPath, password: 'two', login: false });
  t.cookie = cookie;
  assert.deepEqual(await (await t.fetch('/api/me')).json(), { loggedIn: false });
  await t.close();
  t.app.locals.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('1.2 the cookie lasts 90 days', async () => {
  let clock = 1_000_000_000_000;
  const t = await startApp({ now: () => clock });
  try {
    clock += SESSION_MS - 1000;
    assert.deepEqual(await (await t.fetch('/api/me')).json(), { loggedIn: true });
    clock += 2000;
    assert.deepEqual(await (await t.fetch('/api/me')).json(), { loggedIn: false });
  } finally {
    await t.close();
  }
});

test('1.3 logout clears the cookie and closes the API', async () => {
  const t = await startApp();
  try {
    assert.equal((await t.fetch('/api/x')).status, 404);
    const r = await t.fetch('/api/logout', { method: 'POST' });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
    assert.match(r.headers.getSetCookie().join('\n'), new RegExp(`${COOKIE_NAME}=;`));
    assert.equal(t.cookie, '');
    assert.equal((await t.fetch('/api/x')).status, 401);
    assert.deepEqual(await (await t.fetch('/api/me')).json(), { loggedIn: false });
  } finally {
    await t.close();
  }
});

test('1.4 five wrong attempts block even the correct password for 60 s', async () => {
  let clock = 1_000_000_000_000;
  const t = await startApp({ login: false, now: () => clock });
  try {
    for (let i = 0; i < 5; i++) {
      assert.equal((await t.logIn('bad')).status, 401);
      if (i < 4) clock += 1000;
    }
    let r = await t.logIn();
    assert.equal(r.status, 429);
    assert.deepEqual(await r.json(), {
      error: 'Too many attempts, try again in a minute.',
      code: 'TOO_MANY_ATTEMPTS',
    });
    // attempts during the block do not extend it (fifth failure was 5 s ago)
    clock += 30_000;
    assert.equal((await t.logIn('bad')).status, 429);
    assert.equal((await t.logIn()).status, 429);
    clock += 29_000; // 59 s after the fifth failure
    assert.equal((await t.logIn()).status, 429);
    clock += 2000; // 61 s after the fifth failure
    r = await t.logIn();
    assert.equal(r.status, 200);
    assert.deepEqual(await (await t.fetch('/api/me')).json(), { loggedIn: true });
  } finally {
    await t.close();
  }
});

test('1.4 failures older than a minute and a successful login reset the counter', async () => {
  let clock = 1_000_000_000_000;
  const t = await startApp({ login: false, now: () => clock });
  try {
    for (let i = 0; i < 4; i++) await t.logIn('bad');
    clock += 61_000;
    for (let i = 0; i < 4; i++) assert.equal((await t.logIn('bad')).status, 401);
    assert.equal((await t.logIn()).status, 200); // success resets
    for (let i = 0; i < 4; i++) assert.equal((await t.logIn('bad')).status, 401);
    assert.equal((await t.logIn()).status, 200);
  } finally {
    await t.close();
  }
});

test('secure option adds Secure to the cookie; secret is created once and stays', async () => {
  const t = await startApp({ secure: true });
  try {
    const r = await t.logIn();
    assert.match(r.headers.getSetCookie().join('\n'), /Secure/i);
    const db = t.app.locals.db;
    const a = getSecret(db);
    assert.equal(getSecret(db), a);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key='secret'").get().n, 1);
  } finally {
    await t.close();
  }
});
