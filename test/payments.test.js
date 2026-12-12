import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

const cats = async (t) => (await t.fetch('/api/categories')).json();
const groceries = async (t) => (await cats(t)).find((c) => c.name.includes('Groceries')).id;
const other = async (t) => (await cats(t)).find((c) => c.name.includes('Other')).id;
const list = async (t, q) => (await t.fetch('/api/payments?' + q)).json();
const rules = async (t) => (await t.fetch('/api/rules')).json();

async function withApp(fn) {
  const t = await startApp();
  try {
    await fn(t);
  } finally {
    await t.close();
  }
}

test('2.1 amounts are parsed to cents, invalid ones and dates are 400', () =>
  withApp(async (t) => {
    for (const [amount, cents] of [['12,5', 1250], ['12.50', 1250], [-3, 300], ['1 234,56', 123456], [12.5, 1250]]) {
      const r = await t.json('/api/payments', 'POST', { amount, date: '2026-11-04' });
      assert.equal(r.status, 201);
      const { id } = await r.json();
      const p = (await list(t, 'month=2026-11')).find((x) => x.id === id);
      assert.equal(p.amount_c, cents);
    }
    for (const amount of [0, '', 'abc', '1.234', undefined]) {
      const r = await t.json('/api/payments', 'POST', { amount, date: '2026-11-04' });
      assert.equal(r.status, 400);
      assert.equal((await r.json()).code, 'INVALID_AMOUNT');
    }
    const r = await t.json('/api/payments', 'POST', { amount: 1, date: '2026-02-30' });
    assert.deepEqual(await r.json(), { error: 'Invalid date.', code: 'INVALID_DATE' });
  }));

test('2.1 category suggestion, own-transfer default, explicit null', () =>
  withApp(async (t) => {
    const g = await groceries(t);
    await t.json('/api/rules', 'POST', { pattern: 'billa', category_id: g });
    let r = await t.json('/api/payments', 'POST', { amount: 5, date: '2026-11-04', merchant: 'BILLA 123' });
    assert.deepEqual(await r.json(), { id: 1, category_id: g });

    r = await t.json('/api/payments', 'POST', { amount: 5, date: '2026-11-04', merchant: 'Billa', category_id: null });
    assert.equal((await r.json()).category_id, null);

    r = await t.json('/api/payments', 'POST', { amount: 5, date: '2026-11-04', merchant: 'Billa', note: 'Transfer to OWN account' });
    assert.equal((await r.json()).category_id, null);
    r = await t.json('/api/payments', 'POST', {
      amount: 5, date: '2026-11-04', merchant: 'Billa', note: 'Transfer to OWN account', own_transfer: false,
    });
    const body = await r.json();
    assert.equal(body.category_id, g);
    const items = await list(t, 'month=2026-11');
    assert.equal(items.find((p) => p.id === 3).own_transfer, true);
    assert.equal(items.find((p) => p.id === 4).own_transfer, false);
    assert.equal(items.find((p) => p.id === 1).reconciled, false);
  }));

test('P1 unknown category 400, bad source becomes bank', () =>
  withApp(async (t) => {
    let r = await t.json('/api/payments', 'POST', { amount: 5, date: '2026-11-04', category_id: 9999 });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).code, 'CATEGORY_NOT_FOUND');
    r = await t.json('/api/payments', 'POST', { amount: 5, date: '2026-11-04', source: 'paypal' });
    const { id } = await r.json();
    assert.equal((await list(t, 'month=2026-11')).find((p) => p.id === id).source, 'bank');
  }));

test('2.2 edit, delete, reconciled reset, own transfer clears category', () =>
  withApp(async (t) => {
    const g = await groceries(t);
    const { id } = await (await t.json('/api/payments', 'POST', { amount: 5, date: '2026-11-04', merchant: 'Shop', category_id: g })).json();
    t.app.locals.db.prepare('UPDATE payments SET reconciled = 1').run();
    const get = async () => (await list(t, 'month=2026-11')).find((p) => p.id === id);

    let r = await t.json(`/api/payments/${id}`, 'PUT', { note: 'hello' });
    assert.deepEqual(await r.json(), { ok: true });
    assert.equal((await get()).reconciled, true);
    assert.equal((await get()).merchant, 'Shop');
    for (const body of [{ amount: '6' }, { date: '2026-11-05' }, { source: 'cash' }]) {
      t.app.locals.db.prepare('UPDATE payments SET reconciled = 1').run();
      await t.json(`/api/payments/${id}`, 'PUT', body);
      assert.equal((await get()).reconciled, false, JSON.stringify(body));
    }
    await t.json(`/api/payments/${id}`, 'PUT', { date: '2026-12-01' });
    assert.equal((await get()), undefined);
    assert.equal((await list(t, 'month=2026-12')).length, 1);

    r = await t.json(`/api/payments/${id}`, 'PUT', { own_transfer: true });
    assert.equal((await list(t, 'month=2026-12'))[0].category_id, null);
    await t.json(`/api/payments/${id}`, 'PUT', { own_transfer: false, category_id: g });
    r = await t.json(`/api/payments/${id}`, 'PUT', { own_transfer: true, category_id: g });
    assert.equal((await list(t, 'month=2026-12'))[0].category_id, g);

    r = await t.json('/api/payments/999', 'PUT', { note: 'x' });
    assert.equal(r.status, 404);
    assert.equal((await t.fetch(`/api/payments/${id}`, { method: 'DELETE' })).status, 204);
    assert.equal((await list(t, 'month=2026-12')).length, 0);
    assert.equal((await t.fetch(`/api/payments/${id}`, { method: 'DELETE' })).status, 404);
  }));

test('2.2 an invalid edit is 400 and changes nothing, not even the rules', () =>
  withApp(async (t) => {
    const g = await groceries(t);
    const { id } = await (await t.json('/api/payments', 'POST', { amount: 5, date: '2026-11-04', merchant: 'Shop' })).json();
    const before = await list(t, 'month=2026-11');
    for (const [body, code] of [
      [{ amount: '1.234' }, 'INVALID_AMOUNT'],
      [{ amount: 0, category_id: g }, 'INVALID_AMOUNT'],
      [{ date: '2026-02-30', category_id: g }, 'INVALID_DATE'],
      [{ note: 'x', category_id: 9999 }, 'CATEGORY_NOT_FOUND'],
    ]) {
      const r = await t.json(`/api/payments/${id}`, 'PUT', body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.equal((await r.json()).code, code);
    }
    assert.deepEqual(await list(t, 'month=2026-11'), before);
    assert.deepEqual(await rules(t), []);
  }));

test('2.3 sorting and month required, 2.4 category filter', () =>
  withApp(async (t) => {
    const g = await groceries(t);
    const add = (b) => t.json('/api/payments', 'POST', { amount: 1, ...b });
    await add({ date: '2026-11-02', category_id: g });
    await add({ date: '2026-11-09' });
    await add({ date: '2026-11-09', own_transfer: true });
    await add({ date: '2026-11-05', own_transfer: true, category_id: g });
    await add({ date: '2026-10-31' });
    const all = await list(t, 'month=2026-11');
    assert.deepEqual(all.map((p) => p.id), [3, 2, 4, 1]);
    assert.deepEqual((await list(t, 'month=2026-11&category=none')).map((p) => p.id), [2]);
    assert.deepEqual((await list(t, `month=2026-11&category=${g}`)).map((p) => p.id), [4, 1]);
    for (const c of ['category=abc', 'category=', 'category=none&category=1']) {
      const r = await t.fetch('/api/payments?month=2026-11&' + c);
      assert.equal(r.status, 400, c);
      assert.equal((await r.json()).code, 'BAD_REQUEST');
    }
    for (const q of ['', 'month=2026-13', 'month=abc']) {
      const r = await t.fetch('/api/payments?' + q);
      assert.equal(r.status, 400);
      assert.equal((await r.json()).code, 'MONTH_REQUIRED');
    }
  }));

test('3.3 learning from a picked category', () =>
  withApp(async (t) => {
    const g = await groceries(t);
    const o = await other(t);
    await t.json('/api/payments', 'POST', { amount: 1, date: '2026-11-02', merchant: 'Fresh Market', category_id: g });
    assert.equal((await rules(t)).length, 1);
    let r = await t.json('/api/payments', 'POST', { amount: 1, date: '2026-11-03', merchant: 'Fresh Market' });
    assert.equal((await r.json()).category_id, g);
    // accepted suggestion creates no extra rule
    await t.json('/api/payments', 'POST', { amount: 1, date: '2026-11-03', merchant: 'Fresh Market', category_id: g });
    assert.equal((await rules(t)).length, 1);
    // own transfer creates no rule
    await t.json('/api/payments', 'POST', { amount: 1, date: '2026-11-03', merchant: 'Own Bank', category_id: g, own_transfer: true });
    assert.equal((await rules(t)).length, 1);
    // category change on edit overwrites the rule
    const { id } = await (await t.json('/api/payments', 'POST', { amount: 1, date: '2026-11-03', merchant: 'Kiosk', category_id: null })).json();
    assert.equal((await rules(t)).length, 1);
    await t.json(`/api/payments/${id}`, 'PUT', { category_id: o });
    const rs = await rules(t);
    assert.equal(rs.length, 2);
    assert.equal(rs.find((x) => x.pattern === 'kiosk').category_id, o);
    await t.json(`/api/payments/${id}`, 'PUT', { category_id: g });
    assert.equal((await rules(t)).find((x) => x.pattern === 'kiosk').category_id, g);
    // a change without a category does not learn
    await t.json(`/api/payments/${id}`, 'PUT', { amount: 3 });
    assert.equal((await rules(t)).length, 2);
  }));

test('2.5 income CRUD, source, own transfer, reconciled reset', () =>
  withApp(async (t) => {
    let r = await t.json('/api/incomes', 'POST', { amount: '15,00', date: '2026-11-07', merchant: ' Maria ', source: 'revolut' });
    assert.equal(r.status, 201);
    const { id } = await r.json();
    r = await t.json('/api/incomes', 'POST', { amount: 10, date: '2026-11-08', note: 'from own account' });
    const id2 = (await r.json()).id;
    const get = async () => (await (await t.fetch('/api/incomes?month=2026-11')).json());
    let items = await get();
    assert.deepEqual(items.map((i) => i.id), [id2, id]);
    assert.deepEqual(items[1], {
      id, date: '2026-11-07', amount_c: 1500, merchant: 'Maria', note: '', source: 'revolut', reconciled: false, own_transfer: false,
    });
    assert.equal(items[0].own_transfer, true);
    assert.equal(items[0].source, 'bank');
    assert.equal('category_id' in items[0], false);

    t.app.locals.db.prepare('UPDATE incomes SET reconciled = 1').run();
    await t.json(`/api/incomes/${id}`, 'PUT', { note: 'x' });
    assert.equal((await get()).find((i) => i.id === id).reconciled, true);
    await t.json(`/api/incomes/${id}`, 'PUT', { source: 'bank' });
    const after = (await get()).find((i) => i.id === id);
    assert.equal(after.reconciled, false);
    assert.equal(after.source, 'bank');
    await t.json(`/api/incomes/${id}`, 'PUT', { amount: 'x' }).then(async (x) => assert.equal(x.status, 400));
    assert.equal((await t.json('/api/incomes/999', 'PUT', { note: 'x' })).status, 404);
    assert.equal((await t.fetch(`/api/incomes/${id}`, { method: 'DELETE' })).status, 204);
    assert.equal((await t.fetch(`/api/incomes/${id}`, { method: 'DELETE' })).status, 404);
    assert.equal((await get()).length, 1);
    assert.equal((await t.fetch('/api/incomes')).status, 400);
  }));

test('P6 merchants by frequency, empty ones left out', () =>
  withApp(async (t) => {
    const add = (merchant) => t.json('/api/payments', 'POST', { amount: 1, date: '2026-11-02', merchant });
    for (const m of ['Lidl', 'Billa', 'Billa', '', 'Shell', 'Billa', 'Lidl']) await add(m);
    assert.deepEqual(await (await t.fetch('/api/merchants')).json(), ['Billa', 'Lidl', 'Shell']);
  }));

test('payment routes need login', async () => {
  const t = await startApp({ login: false });
  try {
    for (const p of ['/api/payments?month=2026-11', '/api/incomes?month=2026-11', '/api/merchants']) {
      assert.equal((await t.fetch(p)).status, 401);
    }
  } finally {
    await t.close();
  }
});
