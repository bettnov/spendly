import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

async function withApp(fn) {
  const t = await startApp();
  try {
    await fn(t);
  } finally {
    await t.close();
  }
}

const overview = async (t) => (await t.fetch('/api/overview')).json();
const catId = async (t, name) =>
  (await (await t.fetch('/api/categories')).json()).find((c) => c.name.includes(name)).id;
const pay = (t, body) => t.json('/api/payments', 'POST', { date: '2026-11-04', ...body });

test('overview needs login', async () => {
  const t = await startApp({ login: false });
  try {
    assert.equal((await t.fetch('/api/overview')).status, 401);
  } finally {
    await t.close();
  }
});

test('empty database: no months, zero totals', () =>
  withApp(async (t) => {
    const o = await overview(t);
    assert.deepEqual(o.months, []);
    assert.equal(o.categories.length, 12);
    assert.deepEqual(o.totals.spending, 0);
    assert.deepEqual(o.totals.categories[o.categories[0].id], 0);
  }));

test('4.1-4.4 O2 invariant, totals, balance, share, uncategorised', () =>
  withApp(async (t) => {
    const g = await catId(t, 'Groceries');
    const tr = await catId(t, 'Transport');
    await pay(t, { amount: 10, category_id: g });
    await pay(t, { amount: 20, category_id: tr });
    await pay(t, { amount: 5, merchant: 'X' });
    await pay(t, { amount: 7, date: '2026-12-01', category_id: g });
    await t.json('/api/incomes', 'POST', { amount: 100, date: '2026-11-07' });
    await t.json('/api/incomes', 'POST', { amount: 50, date: '2026-11-08', own_transfer: true });
    await t.json('/api/incomes', 'POST', { amount: 1, date: '2027-01-02' });
    const o = await overview(t);
    assert.deepEqual(o.months, ['2026-11', '2026-12', '2027-01']);
    for (const m of o.months) {
      const sum = Object.values(o.matrix).reduce((a, c) => a + c[m], 0) + o.none[m];
      assert.equal(sum, o.spending[m]);
      assert.equal(o.balance[m], o.income[m] - o.spending[m]);
    }
    assert.equal(o.spending['2026-11'], 3500);
    assert.equal(o.income['2026-11'], 10000);
    assert.equal(o.balance['2026-11'], 6500);
    assert.equal(o.none['2026-11'], 500);
    assert.equal(o.uncategorised['2026-11'], 1);
    assert.equal(o.uncategorised['2026-12'], 0);
    // a month with no payments has zeros everywhere
    assert.equal(o.spending['2027-01'], 0);
    assert.equal(o.matrix[g]['2027-01'], 0);
    assert.equal(o.share[g]['2027-01'], 0);
    assert.equal(o.balance['2027-01'], 100);
    assert.equal(o.totals.categories[g], 1700);
    assert.equal(o.totals.none, 500);
    assert.equal(o.totals.spending, 4200);
    assert.equal(o.totals.income, 10100);
    assert.equal(o.totals.balance, 5900);
    assert.equal(o.share[g]['2026-11'], 28.6);
    assert.equal(o.share[tr]['2026-11'], 57.1);
    assert.equal(o.share.none['2026-11'], 14.3);
  }));

test('4.2 share: spending 1000 + 2000 gives 33.3 and 66.7', () =>
  withApp(async (t) => {
    const g = await catId(t, 'Groceries');
    const tr = await catId(t, 'Transport');
    await pay(t, { amount: 10, category_id: g });
    await pay(t, { amount: 20, category_id: tr });
    const o = await overview(t);
    assert.equal(o.share[g]['2026-11'], 33.3);
    assert.equal(o.share[tr]['2026-11'], 66.7);
  }));

test('4.2 share: an exact half rounds up (2.01 of 4.00 is 50.25 %)', () =>
  withApp(async (t) => {
    const g = await catId(t, 'Groceries');
    await pay(t, { amount: '2.01', category_id: g });
    await pay(t, { amount: '1.99' });
    const o = await overview(t);
    assert.equal(o.share[g]['2026-11'], 50.3);
    assert.equal(o.share.none['2026-11'], 49.8);
  }));

test('9.1 three payments of 0.10 are exactly 30 cents; 0.10 + 0.20 = 30', () =>
  withApp(async (t) => {
    for (let i = 0; i < 3; i++) await pay(t, { amount: '0.10' });
    assert.equal((await overview(t)).spending['2026-11'], 30);
    await t.json('/api/incomes', 'POST', { amount: '0.10', date: '2026-11-01' });
    await t.json('/api/incomes', 'POST', { amount: '0.20', date: '2026-11-01' });
    assert.equal((await overview(t)).income['2026-11'], 30);
  }));

test('2.6 own transfer without a category is not spending, with a category it is', () =>
  withApp(async (t) => {
    const g = await catId(t, 'Groceries');
    await pay(t, { amount: 40, own_transfer: true });
    let o = await overview(t);
    assert.equal(o.own_transfers['2026-11'], 4000);
    assert.equal(o.spending['2026-11'], 0);
    assert.equal(o.uncategorised['2026-11'], 0);
    await pay(t, { amount: 8, own_transfer: true, category_id: g });
    o = await overview(t);
    assert.equal(o.spending['2026-11'], 800);
    assert.equal(o.matrix[g]['2026-11'], 800);
    assert.equal(o.own_transfers['2026-11'], 4000);
  }));

test('2.2 overview follows edit and delete, also across months', () =>
  withApp(async (t) => {
    const { id } = await (await pay(t, { amount: 10 })).json();
    await t.json(`/api/payments/${id}`, 'PUT', { amount: '12,50', date: '2026-12-02' });
    let o = await overview(t);
    assert.equal(o.spending['2026-12'], 1250);
    assert.equal(o.spending['2026-11'], undefined);
    await t.fetch(`/api/payments/${id}`, { method: 'DELETE' });
    o = await overview(t);
    assert.deepEqual(o.months, []);
  }));

test('2.5 own-transfer income is not counted as income; edits and deletes follow', () =>
  withApp(async (t) => {
    const a = await (await t.json('/api/incomes', 'POST', { amount: 10, date: '2026-11-01' })).json();
    const b = await (await t.json('/api/incomes', 'POST', { amount: 5, date: '2026-11-02', own_transfer: true })).json();
    let o = await overview(t);
    assert.equal(o.income['2026-11'], 1000);
    await t.json(`/api/incomes/${b.id}`, 'PUT', { own_transfer: false });
    o = await overview(t);
    assert.equal(o.income['2026-11'], 1500);
    await t.fetch(`/api/incomes/${a.id}`, { method: 'DELETE' });
    o = await overview(t);
    assert.equal(o.income['2026-11'], 500);
  }));
