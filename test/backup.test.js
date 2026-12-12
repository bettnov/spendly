import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startApp } from './helpers.js';
import { createApp } from '../src/app.js';

async function withApp(fn, options) {
  const t = await startApp(options);
  try {
    await fn(t);
  } finally {
    await t.close();
  }
}

const get = async (t, p) => (await t.fetch(p)).json();
const cats = (t) => get(t, '/api/categories');
const catId = async (t, name) => (await cats(t)).find((c) => c.name.includes(name)).id;

async function fill(t) {
  const g = await catId(t, 'Groceries');
  const tr = await catId(t, 'Transport');
  await t.json('/api/payments', 'POST', { amount: '12,50', date: '2026-11-04', merchant: 'Billa', category_id: g, source: 'revolut' });
  await t.json('/api/payments', 'POST', { amount: '30', date: '2026-10-30', merchant: 'Shell', category_id: tr });
  await t.json('/api/payments', 'POST', { amount: '50', date: '2026-11-03', merchant: 'Top-up', own_transfer: true, source: 'revolut' });
  await t.json('/api/payments', 'POST', { amount: '2', date: '2026-11-05', merchant: 'Kiosk', category_id: null });
  await t.json('/api/incomes', 'POST', { amount: '15', date: '2026-11-07', merchant: 'Maria', source: 'revolut' });
  await t.json('/api/settings', 'PUT', { owner_name: 'Jane Novak' });
}

test('backup needs login', () =>
  withApp(async (t) => {
    assert.equal((await t.fetch('/api/backup')).status, 401);
    assert.equal((await t.json('/api/restore', 'POST', {})).status, 401);
  }, { login: false }));

test('6.1 backup has a file name, no secret, ids replaced by names', () =>
  withApp(async (t) => {
    await fill(t);
    const res = await t.fetch('/api/backup');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /filename="spendly-backup-\d{4}-\d{2}-\d{2}\.json"/);
    const text = await res.text();
    assert.ok(!text.includes('secret'));
    assert.ok(!text.includes(t.password));
    const b = JSON.parse(text);
    assert.equal(b.version, 1);
    assert.match(b.created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    assert.equal(b.categories.length, 12);
    assert.equal(b.payments[0].category, '🛒 Groceries');
    assert.equal(b.payments[0].amount_c, 1250);
    assert.equal(b.payments[0].reconciled, false);
    assert.equal(b.payments[2].own_transfer, true);
    assert.equal(b.payments[3].category, null);
    assert.equal(b.incomes[0].source, 'revolut');
    assert.deepEqual(b.rules.map((r) => r.pattern).sort(), ['billa', 'shell']);
    assert.deepEqual(b.settings, { owner_name: 'Jane Novak' });
  }));

test('6.1 file name uses the clock', () =>
  withApp(async (t) => {
    const res = await t.fetch('/api/backup');
    assert.match(res.headers.get('content-disposition'), /spendly-backup-2026-11-30\.json/);
    assert.equal((await res.json()).created_at, '2026-11-30T18:00:00Z');
  }, { now: () => Date.UTC(2026, 10, 30, 18, 0, 0) }));

test('6.2 backup, changes, restore gives the same overview, order, flags', () =>
  withApp(async (t) => {
    await fill(t);
    const pid = (await get(t, '/api/payments?month=2026-11'))[0].id;
    await t.json(`/api/payments/${pid}`, 'PUT', { note: 'x' });
    const before = await get(t, '/api/overview');
    const backup = await (await t.fetch('/api/backup')).json();
    const paymentsBefore = (await get(t, '/api/payments?month=2026-11')).map(({ id, ...r }) => r);

    // changes
    await t.json('/api/payments', 'POST', { amount: '99', date: '2026-11-09', merchant: 'Lidl' });
    await t.fetch(`/api/payments/${pid}`, { method: 'DELETE' });
    await t.json('/api/categories', 'POST', { name: 'New one' });
    await t.json('/api/settings', 'PUT', { owner_name: 'Someone' });
    assert.notDeepEqual(await get(t, '/api/overview'), before);

    const res = await t.json('/api/restore', 'POST', backup);
    assert.deepEqual(await res.json(), { ok: true });
    const after = await get(t, '/api/overview');
    assert.equal(JSON.stringify(after.months), JSON.stringify(before.months));
    assert.deepEqual(after.totals, before.totals);
    assert.deepEqual(after.matrix[after.categories[0].id], before.matrix[before.categories[0].id]);
    assert.deepEqual(after.spending, before.spending);
    assert.deepEqual(after.own_transfers, before.own_transfers);
    assert.deepEqual((await get(t, '/api/payments?month=2026-11')).map(({ id, ...r }) => r), paymentsBefore);
    assert.deepEqual((await t.fetch('/api/settings').then((r) => r.json())).owner_name, 'Jane Novak');
    const again = await (await t.fetch('/api/backup')).json();
    assert.deepEqual({ ...again, created_at: 0 }, { ...backup, created_at: 0 });
    // still logged in
    assert.equal((await get(t, '/api/me')).loggedIn, true);
  }));

test('6.2 reconciled flag and own transfer survive a restore', () =>
  withApp(async (t) => {
    const backup = {
      version: 1,
      payments: [
        { date: '2026-11-04', amount_c: 1250, merchant: 'Billa', note: '', category: 'Brand new', source: 'bank', reconciled: true, own_transfer: false },
      ],
      incomes: [{ date: '2026-11-07', amount_c: 100, merchant: '', note: '', source: 'cash', reconciled: true, own_transfer: true }],
    };
    assert.equal((await t.json('/api/restore', 'POST', backup)).status, 200);
    const [p] = await get(t, '/api/payments?month=2026-11');
    assert.equal(p.reconciled, true);
    const c = await cats(t);
    assert.deepEqual(c.map((x) => x.name), ['Brand new']); // unknown name creates the category
    assert.equal(p.category_id, c[0].id);
    const [i] = await get(t, '/api/incomes?month=2026-11');
    assert.equal(i.own_transfer, true);
  }));

test('6.2 invalid backups give 400 INVALID_BACKUP and change nothing', () =>
  withApp(async (t) => {
    await fill(t);
    const before = await (await t.fetch('/api/backup')).json();
    const good = { date: '2026-11-04', amount_c: 100, merchant: '', note: '', category: null, source: 'bank', reconciled: false, own_transfer: false };
    const bad = [
      { version: 2, payments: [] },
      { version: 1, payments: 'x' },
      { version: 1 },
      [],
      { version: 1, payments: [good, { ...good, date: '2026-02-30' }] },
      { version: 1, payments: [good, { ...good, amount_c: 2.6 }] },
      { version: 1, payments: [good, { ...good, amount_c: 0 }] },
      { version: 1, payments: [good, { ...good, amount_c: 1_000_000_001 }] },
      { version: 1, payments: [good, { ...good, source: 'paypal' }] },
      { version: 1, payments: [good, { ...good, merchant: undefined }] },
      { version: 1, payments: [good, { ...good, reconciled: 1 }] },
      { version: 1, payments: [good, null] },
      { version: 1, payments: [good], incomes: [{ ...good, source: 'x' }] },
      { version: 1, payments: [good], categories: ['A', 'A'] },
      { version: 1, payments: [good], rules: [{ pattern: '', category: 'A' }] },
      { version: 1, payments: [good], rules: [{ pattern: 'BILLA!', category: 'A' }] },
      { version: 1, payments: [good], categories: [' A'] },
      { version: 1, payments: [good], categories: ['x'.repeat(61)] },
      { version: 1, payments: [good], categories: ['\ud800', '\ud801'] },
      { version: 1, payments: [{ ...good, category: 'A ' }] },
      { version: 1, payments: [{ ...good, created_at: 'junk' }] },
      { version: 1, payments: [good], settings: { owner_name: 'x'.repeat(101) } },
    ];
    for (const body of bad) {
      const res = await t.json('/api/restore', 'POST', body);
      assert.equal(res.status, 400, JSON.stringify(body));
      const j = await res.json();
      assert.equal(j.code, 'INVALID_BACKUP');
      assert.equal(j.error, 'This is not a backup from this app.');
    }
    assert.deepEqual(await (await t.fetch('/api/backup')).json(), { ...before, created_at: (await (await t.fetch('/api/backup')).json()).created_at });
  }));

test('6.2 an error in the middle of restoring rolls everything back', () =>
  withApp(async (t) => {
    await fill(t);
    const before = (await get(t, '/api/overview')).totals;
    // Passes validation, but a trigger makes the income insert fail inside the transaction.
    const good = { date: '2026-11-04', amount_c: 100, merchant: '', note: '', category: null, source: 'bank', reconciled: false, own_transfer: false };
    const { app } = t;
    const db = app.locals.db;
    db.exec('CREATE TRIGGER boom BEFORE INSERT ON incomes BEGIN SELECT RAISE(ABORT, \'boom\'); END');
    const res = await t.json('/api/restore', 'POST', { version: 1, payments: [good], incomes: [{ ...good }] });
    assert.equal(res.status, 500);
    db.exec('DROP TRIGGER boom');
    assert.deepEqual((await get(t, '/api/overview')).totals, before);
  }));

test('restore keeps the login secret', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spendly-test-'));
  const dbPath = path.join(dir, 'spendly.db');
  const t = await startApp({ dbPath });
  try {
    const backup = await (await t.fetch('/api/backup')).json();
    await t.json('/api/restore', 'POST', backup);
    assert.equal((await get(t, '/api/me')).loggedIn, true);
    const secret = t.app.locals.db.prepare("SELECT value FROM settings WHERE key = 'secret'").get();
    assert.ok(secret && secret.value);
  } finally {
    await t.close();
    t.app.locals.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('demo data is loaded on an empty database with SEED_DEMO and rules are derived', () =>
  withApp(async (t) => {
    const o = await get(t, '/api/overview');
    assert.ok(o.months.length >= 3);
    assert.equal((await get(t, '/api/settings')).owner_name, 'Jane Novak');
    assert.ok((await get(t, '/api/rules')).length > 0);
    assert.equal((await get(t, '/api/suggest?merchant=Billa')).category_id, await catId(t, 'Groceries'));
    for (const m of o.months) {
      const sum = o.categories.reduce((s, c) => s + o.matrix[c.id][m], 0) + o.none[m];
      assert.equal(sum, o.spending[m]);
    }
  }, { seedDemo: true }));

test('without seedDemo and on a non-empty database no demo data is loaded', () => {
  const app = createApp({ dbPath: ':memory:', password: 'x' });
  assert.equal(app.locals.db.prepare('SELECT COUNT(*) AS n FROM payments').get().n, 0);
  app.locals.db.close();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spendly-test-'));
  const dbPath = path.join(dir, 'spendly.db');
  const a = createApp({ dbPath, password: 'x' });
  a.locals.db.close();
  const b = createApp({ dbPath, password: 'x', seedDemo: true });
  assert.equal(b.locals.db.prepare('SELECT COUNT(*) AS n FROM payments').get().n, 0);
  b.locals.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('6.2 income order and flags, created_at and rules survive; a rule with an unknown category is skipped', () =>
  withApp(async (t) => {
    const entry = { date: '2026-11-07', amount_c: 100, merchant: '', note: '', source: 'cash', reconciled: false, own_transfer: false };
    const backup = {
      version: 1,
      created_at: '2026-11-30T18:00:00Z',
      categories: ['A'],
      payments: [{ ...entry, category: 'A', created_at: '2026-11-04 17:20:00' }],
      incomes: [{ ...entry, merchant: 'first', reconciled: true }, { ...entry, merchant: 'second', own_transfer: true }],
      rules: [{ pattern: 'billa', category: 'A' }],
      settings: { owner_name: 'Jane Novak' },
    };
    const withUnknown = { ...backup, rules: [...backup.rules, { pattern: 'lidl', category: 'Nobody knows' }] };
    assert.equal((await t.json('/api/restore', 'POST', withUnknown)).status, 200);
    const again = await get(t, '/api/backup');
    assert.deepEqual({ ...again, created_at: backup.created_at }, backup);
  }));

test('4.5 demo data never replaces existing entries, even without categories', () => {
  for (const table of ['payments', 'incomes']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spendly-test-'));
    const dbPath = path.join(dir, 'spendly.db');
    const a = createApp({ dbPath, password: 'x' });
    a.locals.db.exec(`DELETE FROM categories; INSERT INTO ${table} (date, amount_c, merchant, source) VALUES ('2026-11-04', 100, 'Mine', 'bank')`);
    a.locals.db.close();
    const b = createApp({ dbPath, password: 'x', seedDemo: true });
    const rows = b.locals.db.prepare(`SELECT merchant FROM ${table}`).all();
    b.locals.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
    assert.deepEqual(rows.map((r) => r.merchant), ['Mine']);
  }
});
