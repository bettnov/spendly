import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRnd, startApp } from './helpers.js';
import { openDb } from '../src/db/connection.js';
import { initSchema } from '../src/db/schema.js';
import { seedDefaults } from '../src/db/seed.js';
import { compare, confirm } from '../src/services/matching.js';

async function withApp(fn) {
  const t = await startApp();
  try {
    await fn(t);
  } finally {
    await t.close();
  }
}

const upload = (t, lines) =>
  t.fetch('/api/statement/upload?name=a.csv', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: Buffer.from(lines.join('\n'), 'utf8'),
  });
let saveCounter = 0;
const newSaveId = () => `test-save-${String(++saveCounter).padStart(8, '0')}`;
// A fresh save_id for each call, unless the test sets its own (C13).
const confirmReq = (t, body) => t.json('/api/statement/confirm', 'POST', { save_id: newSaveId(), ...body });
const row = (date, amount_c, merchant, own_transfer = false) => ({ date, amount_c, merchant, own_transfer });
const insertPayment = (db, date, amount_c, merchant, extra = {}) =>
  Number(
    db
      .prepare(
        `INSERT INTO payments (date, amount_c, merchant, note, category_id, source, reconciled, own_transfer)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(date, amount_c, merchant, extra.note ?? '', extra.category_id ?? null, extra.source ?? 'bank',
        extra.reconciled ?? 0, extra.own_transfer ?? 0).lastInsertRowid,
  );
const getPayment = (db, id) => db.prepare('SELECT * FROM payments WHERE id = ?').get(id);
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('5.3 confirm requires login and a valid body', () =>
  withApp(async (t) => {
    const noLogin = await startApp({ login: false });
    assert.equal((await confirmReq(noLogin, { source: 'bank', items: [] })).status, 401);
    await noLogin.close();
    for (const body of [{ source: 'bank' }, { source: 'bank', items: 'x' }, { items: [5] }, { items: [{ action: 'x' }] }]) {
      const r = await confirmReq(t, body);
      assert.equal(r.status, 400);
      assert.equal((await r.json()).code, 'BAD_REQUEST');
    }
    const ok = await confirmReq(t, { source: 'bank', items: [] });
    assert.deepEqual(await ok.json(), { matched: 0, added: 0 });
  }));

test('5.3 match sets the statement values and the check mark; amount is not multiplied', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const id = insertPayment(db, '2026-11-05', 1250, 'Billa s.r.o.', { note: 'n' });
    const r = await confirmReq(t, {
      source: 'bank',
      items: [{ action: 'match', type: 'payment', id, row: row('2026-11-04', -1250, 'Billa') }],
    });
    assert.deepEqual(await r.json(), { matched: 1, added: 0 });
    const p = getPayment(db, id);
    assert.equal(p.amount_c, 1250);
    assert.equal(p.date, '2026-11-04');
    assert.equal(p.merchant, 'Billa');
    assert.equal(p.reconciled, 1);
    assert.equal(p.note, 'n'); // similar merchant: note unchanged
  }));

test('C10 a different merchant moves the old one to the note; a missing id is skipped', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const a = insertPayment(db, '2026-11-05', 500, 'Shop A', { note: 'lunch' });
    const b = insertPayment(db, '2026-11-05', 600, 'Shop B');
    const c = insertPayment(db, '2026-11-05', 700, '');
    const r = await confirmReq(t, {
      source: 'bank',
      items: [
        { action: 'match', type: 'payment', id: a, row: row('2026-11-05', -500, 'Lidl') },
        { action: 'match', type: 'payment', id: b, row: row('2026-11-05', -600, 'Lidl') },
        { action: 'match', type: 'payment', id: c, row: row('2026-11-05', -700, 'Lidl') },
        { action: 'match', type: 'payment', id: 9999, row: row('2026-11-05', -1, 'Lidl') },
      ],
    });
    assert.deepEqual(await r.json(), { matched: 3, added: 0 });
    assert.equal(getPayment(db, a).note, 'Shop A – lunch');
    assert.equal(getPayment(db, b).note, 'Shop B');
    assert.equal(getPayment(db, c).note, '');
  }));

test('C10 merchants with similarity exactly 0.5 are similar: the note stays', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const id = insertPayment(db, '2026-11-05', 500, 'Alpha Beta', { note: 'n' });
    await confirmReq(t, {
      source: 'bank',
      items: [{ action: 'match', type: 'payment', id, row: row('2026-11-05', -500, 'Alpha Gamma') }],
    });
    assert.equal(getPayment(db, id).note, 'n');
    assert.equal(getPayment(db, id).merchant, 'Alpha Gamma');
  }));

test('C10 uncategorised payment gets a suggestion; an own-transfer row removes the category', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const cats = await (await t.fetch('/api/categories')).json();
    await t.json('/api/rules', 'POST', { pattern: 'billa', category_id: cats[0].id });
    const a = insertPayment(db, '2026-11-05', 500, '');
    const b = insertPayment(db, '2026-11-05', 600, 'Billa', { category_id: cats[1].id });
    const c = insertPayment(db, '2026-11-05', 700, 'Billa');
    await confirmReq(t, {
      source: 'bank',
      items: [
        { action: 'match', type: 'payment', id: a, row: row('2026-11-05', -500, 'Billa 12') },
        { action: 'match', type: 'payment', id: b, row: row('2026-11-05', -600, 'Billa', true) },
        { action: 'match', type: 'payment', id: c, row: row('2026-11-05', -700, 'Billa', true) },
      ],
    });
    assert.equal(getPayment(db, a).category_id, cats[0].id);
    assert.equal(getPayment(db, b).category_id, null);
    assert.equal(getPayment(db, b).own_transfer, 1);
    assert.equal(getPayment(db, c).category_id, null); // own transfers get no suggestion
    assert.equal(getPayment(db, c).own_transfer, 1);
  }));

test('C10 income can be matched and marked as own transfer', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const id = Number(
      db.prepare("INSERT INTO incomes (date, amount_c, merchant, source) VALUES ('2026-11-05', 1500, 'Maria', 'bank')").run().lastInsertRowid,
    );
    await confirmReq(t, {
      source: 'bank',
      items: [{ action: 'match', type: 'income', id, row: row('2026-11-06', 1500, 'Maria', true) }],
    });
    const i = db.prepare('SELECT * FROM incomes WHERE id = ?').get(id);
    assert.deepEqual([i.date, i.reconciled, i.own_transfer], ['2026-11-06', 1, 1]);
  }));

test('5.3 add: payment, income, own transfer, picked category creates a rule', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const cats = await (await t.fetch('/api/categories')).json();
    const r = await confirmReq(t, {
      source: 'revolut',
      items: [
        { action: 'add', row: row('2026-11-04', -1250, 'Billa'), category_id: cats[0].id, own_transfer: false },
        { action: 'add', row: row('2026-11-05', -5000, 'Topup', true), category_id: null, own_transfer: true },
        { action: 'add', row: row('2026-11-07', 1500, 'Maria'), own_transfer: false },
        { action: 'add', row: row('2026-11-08', -300, 'Lidl'), category_id: null },
      ],
    });
    assert.deepEqual(await r.json(), { matched: 0, added: 4 });
    const ps = db.prepare('SELECT * FROM payments ORDER BY id').all();
    assert.deepEqual(ps.map((p) => [p.amount_c, p.source, p.reconciled, p.own_transfer, p.category_id, p.note]), [
      [1250, 'revolut', 1, 0, cats[0].id, ''],
      [5000, 'revolut', 1, 1, null, 'transfer to own account'],
      [300, 'revolut', 1, 0, null, ''],
    ]);
    const i = db.prepare('SELECT * FROM incomes').all();
    assert.deepEqual(i.map((x) => [x.amount_c, x.source, x.reconciled, x.own_transfer]), [[1500, 'revolut', 1, 0]]);
    assert.equal(db.prepare("SELECT category_id FROM rules WHERE pattern = 'billa'").get().category_id, cats[0].id);
    assert.equal(count(db, 'rules'), 1);
  }));

test('5.3 add: the own-transfer switch overrides the row; an own transfer learns no rule', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const cats = await (await t.fetch('/api/categories')).json();
    await confirmReq(t, {
      source: 'bank',
      items: [
        { action: 'add', row: row('2026-11-04', -100, 'X', true), category_id: cats[0].id, own_transfer: false },
        { action: 'add', row: row('2026-11-04', -200, 'Y'), category_id: cats[0].id, own_transfer: true },
        { action: 'add', row: row('2026-11-04', -300, 'Z', true) },
      ],
    });
    const ps = db.prepare('SELECT own_transfer, category_id FROM payments ORDER BY id').all();
    assert.deepEqual(ps.map((p) => p.own_transfer), [0, 1, 1]);
    assert.equal(count(db, 'rules'), 1); // only for X
  }));

test('C12 invalid item -> 400 and nothing changed', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const id = insertPayment(db, '2026-11-05', 500, 'Shop');
    const other = insertPayment(db, '2026-11-05', 500, 'Shop', { source: 'revolut' });
    const inc = Number(
      db.prepare("INSERT INTO incomes (date, amount_c, merchant, source) VALUES ('2026-11-05', 500, 'Shop', 'bank')").run().lastInsertRowid,
    );
    const good = { action: 'add', row: row('2026-11-04', -100, 'Billa'), category_id: null };
    const bads = [
      [{ ...good, row: row('2026-11-04', 0, 'x') }, 'INVALID_AMOUNT'],
      [{ ...good, row: row('2026-11-04', -1.5, 'x') }, 'INVALID_AMOUNT'],
      [{ ...good, row: row('2026-11-04', -1_000_000_001, 'x') }, 'INVALID_AMOUNT'],
      [{ ...good, row: row('2026-11-04', -2_000_000_000, 'x') }, 'INVALID_AMOUNT', 'Amount is too high (max €10,000,000).'],
      [{ ...good, row: row('2026-02-30', -100, 'x') }, 'INVALID_DATE'],
      [{ ...good, row: { date: '2026-11-04', amount_c: -100, merchant: 5 } }, 'BAD_REQUEST'],
      [{ ...good, category_id: 99999 }, 'CATEGORY_NOT_FOUND'],
      [{ action: 'match', type: 'bogus', id, row: row('2026-11-04', -100, 'x') }, 'BAD_REQUEST'],
      [{ action: 'match', type: 'payment', id, row: row('2026-11-04', 500, 'x') }, 'BAD_REQUEST'], // sign
      [{ action: 'match', type: 'income', id: inc, row: row('2026-11-04', -500, 'x') }, 'BAD_REQUEST'], // sign
      [{ action: 'match', type: 'payment', id: other, row: row('2026-11-04', -500, 'x') }, 'BAD_REQUEST'], // source
      [{ action: 'match', type: 'payment', id, row: row('2026-11-04', -500, 'Twice') }, 'BAD_REQUEST'], // twice
    ];
    for (const [bad, code, text] of bads) {
      const items = [
        { action: 'match', type: 'payment', id, row: row('2026-11-04', -500, 'Changed') },
        good,
        bad,
      ];
      const r = await confirmReq(t, { source: 'bank', items });
      assert.equal(r.status, 400);
      const body = await r.json();
      assert.equal(body.code, code);
      if (text) assert.equal(body.error, text);
      assert.equal(count(db, 'payments'), 2);
      assert.equal(getPayment(db, other).reconciled, 0);
      assert.equal(db.prepare('SELECT reconciled FROM incomes WHERE id = ?').get(inc).reconciled, 0);
      assert.equal(getPayment(db, id).merchant, 'Shop');
      assert.equal(getPayment(db, id).reconciled, 0);
      assert.equal(count(db, 'rules'), 0);
    }
  }));

test('C12 a payment and an income may have the same id', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const p = insertPayment(db, '2026-11-05', 500, 'Shop');
    db.prepare("INSERT INTO incomes (id, date, amount_c, merchant, source) VALUES (?, '2026-11-05', 700, 'Mum', 'bank')").run(p);
    const r = await confirmReq(t, {
      source: 'bank',
      items: [
        { action: 'match', type: 'payment', id: p, row: row('2026-11-05', -500, 'Shop') },
        { action: 'match', type: 'income', id: p, row: row('2026-11-05', 700, 'Mum') },
      ],
    });
    assert.deepEqual(await r.json(), { matched: 2, added: 0 });
  }));

test('5.5 upload CSV -> confirm -> upload again: everything already; a new payment is untouched', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    insertPayment(db, '2026-11-04', 1250, 'Billa');
    const lines = ['2026-11-04;-12,50;Billa', '2026-11-06;-3,00;Lidl', '2026-11-07;15,00;Maria', '2026-11-09;-1,00;Shell'];
    const first = await (await upload(t, lines)).json();
    assert.deepEqual(first.rows.map((r) => r.state), ['match', 'missing', 'missing', 'missing']);
    const items = first.rows.map((r) =>
      r.state === 'match'
        ? { action: 'match', type: r.match.type, id: r.match.id, row: row(r.date, r.amount_c, r.merchant, r.own_transfer) }
        : { action: 'add', row: row(r.date, r.amount_c, r.merchant, r.own_transfer), category_id: r.suggested_category_id, own_transfer: r.own_transfer },
    );
    const done = await (await confirmReq(t, { source: first.source, items })).json();
    assert.deepEqual(done, { matched: 1, added: 3 });

    // a new unreconciled payment of the same amount, 2 days after a reconciled one
    const fresh = insertPayment(db, '2026-11-08', 300, 'Lidl');
    const second = await (await upload(t, lines)).json();
    assert.deepEqual(second.rows.map((r) => r.state), ['already', 'already', 'already', 'already']);
    assert.equal(second.counts.missing, 0);
    assert.equal(second.difference_c, -300); // the new payment is in extra
    assert.equal(getPayment(db, fresh).reconciled, 0);
    assert.equal(getPayment(db, fresh).date, '2026-11-08');
    assert.deepEqual(second.extra.map((e) => e.id), [fresh]);

    // a row on that day is the new payment's, not the reconciled one's (C3 needs the same date)
    const third = await (await upload(t, ['2026-11-08;-3,00;Lidl', ...lines])).json();
    const last = third.rows[0];
    assert.equal(last.state, 'match');
    assert.equal(last.match.id, fresh);
  }));

test('5.4 after confirming everything, difference is 0 and every row is already (1000 random statements)', () => {
  const rnd = makeRnd(4242);
  const seen = new Set();
  const db = openDb(':memory:');
  initSchema(db);
  seedDefaults(db);
  const names = ['Billa', 'Lidl', 'Shell', 'Kaufland Zilina', ''];
  const day = () => `2026-11-${String(1 + rnd(28)).padStart(2, '0')}`;
  for (let k = 0; k < 1000; k++) {
    db.exec('DELETE FROM payments; DELETE FROM incomes; DELETE FROM rules');
    for (let i = 0, n = rnd(20); i < n; i++) {
      db.prepare("INSERT INTO payments (date, amount_c, merchant, source) VALUES (?, ?, ?, 'bank')").run(
        day(), 100 * (1 + rnd(5)) + rnd(2), names[rnd(5)]);
    }
    for (let i = 0, n = rnd(4); i < n; i++) {
      db.prepare("INSERT INTO incomes (date, amount_c, merchant, source) VALUES (?, ?, ?, 'bank')").run(
        day(), 100 * (1 + rnd(5)), names[rnd(5)]);
    }
    const rows = Array.from({ length: 1 + rnd(15) }, () => ({
      date: day(),
      amount_c: (rnd(5) === 0 ? 1 : -1) * 100 * (1 + rnd(5)),
      merchant: names[rnd(5)],
      own_transfer: false,
    }));
    const dates = rows.map((r) => r.date).sort();
    const st = { source: 'bank', from: dates[0], to: dates[dates.length - 1], rows };
    seen.add(JSON.stringify([st, db.prepare('SELECT date, amount_c, merchant FROM payments ORDER BY id').all()]));
    const res = compare(db, st);
    // "no extra entries": the user deleted what is only in the app
    for (const e of res.extra) db.prepare(`DELETE FROM ${e.type === 'payment' ? 'payments' : 'incomes'} WHERE id = ?`).run(e.id);
    const items = res.rows
      .filter((r) => r.state !== 'already')
      .map((r) =>
        r.match
          ? { action: 'match', type: r.match.type, id: r.match.id, row: rows[r.id] }
          : { action: 'add', row: rows[r.id], category_id: null, own_transfer: false },
      );
    confirm(db, { save_id: newSaveId(), source: 'bank', items });
    const again = compare(db, st);
    assert.ok(again.rows.every((r) => r.state === 'already'), `round ${k}`);
    assert.equal(again.extra.length, 0);
    assert.equal(again.difference_c, 0, `round ${k}`);
  }
  assert.equal(seen.size, 1000); // the statements (with the entries in the app) are all different
});

test('C10 a category picked by hand stays, also on an own transfer; notes without a previous merchant stay', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const cats = await (await t.fetch('/api/categories')).json();
    await t.json('/api/rules', 'POST', { pattern: 'billa', category_id: cats[0].id });
    const picked = insertPayment(db, '2026-11-05', 500, 'Billa', { category_id: cats[1].id });
    const own = insertPayment(db, '2026-11-05', 600, 'Billa', { category_id: cats[1].id, own_transfer: 1 });
    const noted = insertPayment(db, '2026-11-05', 700, '', { note: 'lunch' });
    const stars = insertPayment(db, '2026-11-05', 800, '***');
    const r = await confirmReq(t, {
      source: 'bank',
      items: [
        { action: 'match', type: 'payment', id: picked, row: row('2026-11-05', -500, 'Billa') },
        { action: 'match', type: 'payment', id: own, row: row('2026-11-05', -600, 'Billa', true) },
        { action: 'match', type: 'payment', id: noted, row: row('2026-11-05', -700, 'Lidl') },
        { action: 'match', type: 'payment', id: stars, row: row('2026-11-05', -800, '***') },
      ],
    });
    assert.equal((await r.json()).matched, 4);
    assert.equal(getPayment(db, picked).category_id, cats[1].id);
    assert.equal(getPayment(db, own).category_id, cats[1].id);
    assert.equal(getPayment(db, own).own_transfer, 1);
    assert.equal(getPayment(db, noted).note, 'lunch');
    assert.equal(getPayment(db, stars).note, '');
  }));

test('C11/C12 an own-transfer income gets the note; the highest amount is accepted', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const r = await confirmReq(t, {
      source: 'bank',
      items: [{ action: 'add', row: row('2026-11-05', 1_000_000_000, 'Jane', true), own_transfer: true }],
    });
    assert.deepEqual(await r.json(), { matched: 0, added: 1 });
    const i = db.prepare('SELECT * FROM incomes').get();
    assert.deepEqual([i.amount_c, i.note, i.own_transfer], [1_000_000_000, 'transfer to own account', 1]);
  }));

// ---------------------------------------------------------------------------
// C13. The same save only once
// ---------------------------------------------------------------------------

const addItem = (merchant = 'Kiosk') => ({
  action: 'add', row: row('2026-11-04', -700, merchant), category_id: null, own_transfer: false,
});

test('5.3 C13 the same save_id twice, also at once: same answer, rows added once', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const body = { save_id: 'same-save-0000001', source: 'bank', items: [addItem(), addItem('Other')] };
    const first = await confirmReq(t, body);
    assert.deepEqual(await first.json(), { matched: 0, added: 2 });
    const again = await confirmReq(t, body);
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), { matched: 0, added: 2 });
    assert.equal(count(db, 'payments'), 2);

    const both = { ...body, save_id: 'same-save-0000002' };
    const rs = await Promise.all([confirmReq(t, both), confirmReq(t, both), confirmReq(t, both)]);
    for (const r of rs) assert.deepEqual(await r.json(), { matched: 0, added: 2 });
    assert.equal(count(db, 'payments'), 4);
  }));

test('5.3 C13 a new save_id with the same items adds them again', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const items = [addItem()];
    await confirmReq(t, { save_id: 'new-save-00000001', source: 'bank', items });
    const r = await confirmReq(t, { save_id: 'new-save-00000002', source: 'bank', items });
    assert.deepEqual(await r.json(), { matched: 0, added: 1 });
    assert.equal(count(db, 'payments'), 2);
  }));

test('5.3 C13 after a 400 the same save_id with corrected items is saved', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const save_id = 'retry-save-0000001';
    const bad = await confirmReq(t, {
      save_id, source: 'bank', items: [addItem(), { ...addItem(), row: row('2026-02-30', -100, 'x') }],
    });
    assert.equal(bad.status, 400);
    assert.equal(count(db, 'payments'), 0);
    assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'last_save'").get(), undefined);
    const ok = await confirmReq(t, { save_id, source: 'bank', items: [addItem()] });
    assert.deepEqual(await ok.json(), { matched: 0, added: 1 });
    assert.equal(count(db, 'payments'), 1);
  }));

test('5.3 C13 a missing or invalid save_id -> 400 BAD_REQUEST, nothing saved', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const bodies = [
      {}, { save_id: null }, { save_id: 12345678901234567 }, { save_id: 'short' }, { save_id: 'a'.repeat(15) },
      { save_id: 'a'.repeat(65) }, { save_id: 'has space in it 123' }, { save_id: 'semi;colon-1234567' },
      { save_id: ['abcdefghijklmnop'] },
    ];
    for (const extra of bodies) {
      const r = await t.json('/api/statement/confirm', 'POST', { source: 'bank', items: [addItem()], ...extra });
      assert.equal(r.status, 400, JSON.stringify(extra));
      assert.equal((await r.json()).code, 'BAD_REQUEST');
    }
    assert.equal(count(db, 'payments'), 0);
    for (const save_id of ['a'.repeat(16), `${'-'.repeat(8)}Ab09${'z'.repeat(52)}`]) {
      const r = await t.json('/api/statement/confirm', 'POST', { save_id, source: 'bank', items: [] });
      assert.equal(r.status, 200, save_id);
    }
  }));

test('5.3 C13 only the last save is remembered; last_save is in neither the backup nor GET /api/settings', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    await confirmReq(t, { save_id: 'order-save-0000001', source: 'bank', items: [addItem()] });
    await confirmReq(t, { save_id: 'order-save-0000002', source: 'bank', items: [addItem('B')] });
    const stored = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'last_save'").get().value);
    assert.deepEqual(stored, { id: 'order-save-0000002', matched: 0, added: 1 });
    const backup = await (await t.fetch('/api/backup')).text();
    assert.ok(!backup.includes('last_save'));
    assert.ok(!backup.includes('order-save-0000002'));
    assert.deepEqual(await (await t.fetch('/api/settings')).json(), { owner_name: '' });
  }));

test('5.3 C13 the stored answer is returned without any write (a changed body is ignored)', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const save_id = 'quiet-save-0000001';
    await confirmReq(t, { save_id, source: 'bank', items: [addItem()] });
    const r = await confirmReq(t, { save_id, source: 'bank', items: [addItem('A'), addItem('B')] });
    assert.deepEqual(await r.json(), { matched: 0, added: 1 });
    assert.equal(count(db, 'payments'), 1);
  }));
