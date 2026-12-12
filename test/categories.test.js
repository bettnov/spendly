import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';
import { openDb } from '../src/db/connection.js';
import { initSchema } from '../src/db/schema.js';
import { DEFAULT_CATEGORIES, seedDefaults } from '../src/db/seed.js';
import { RuleModel } from '../src/models/Rule.js';

const cats = async (t) => (await t.fetch('/api/categories')).json();
const byName = (list, part) => list.find((c) => c.name.includes(part));

function addPayment(db, merchant, categoryId, date = '2026-11-04') {
  db.prepare(
    "INSERT INTO payments (date, amount_c, merchant, category_id, source) VALUES (?, 100, ?, ?, 'bank')",
  ).run(date, merchant, categoryId);
}

test('4.5 the 12 default categories are created', async () => {
  const t = await startApp();
  try {
    const list = await cats(t);
    assert.deepEqual(list.map((c) => c.name), DEFAULT_CATEGORIES);
    assert.equal(list.length, 12);
    assert.deepEqual(list.map((c) => c.position), [...Array(12).keys()]);
  } finally {
    await t.close();
  }
});

test('4.5 seeding runs only on an empty table and is all or nothing', () => {
  const db = openDb(':memory:');
  initSchema(db);
  const names = () => db.prepare('SELECT name FROM categories ORDER BY position').all().map((r) => r.name);
  // an error in the middle leaves the table empty, so the next start adds all 12
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON categories WHEN NEW.position = 5 BEGIN SELECT RAISE(ABORT, 'boom'); END");
  assert.throws(() => seedDefaults(db), /boom/);
  assert.deepEqual(names(), []);
  db.exec('DROP TRIGGER fail');
  seedDefaults(db);
  assert.deepEqual(names(), DEFAULT_CATEGORIES);
  // the next start changes nothing, also after a rename and a delete
  db.exec("UPDATE categories SET name = 'Food' WHERE position = 0; DELETE FROM categories WHERE position = 11");
  seedDefaults(db);
  assert.deepEqual(names(), ['Food', ...DEFAULT_CATEGORIES.slice(1, 11)]);
});

test('3.1 duplicate and empty names are 400, new category goes last', async () => {
  const t = await startApp();
  try {
    let r = await t.json('/api/categories', 'POST', { name: '🛒 Groceries' });
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: 'You already have this category.', code: 'CATEGORY_EXISTS' });
    r = await t.json('/api/categories', 'POST', { name: '   ' });
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: 'Name is empty.', code: 'NAME_EMPTY' });
    r = await t.json('/api/categories', 'POST', {});
    assert.equal((await r.json()).code, 'NAME_EMPTY');
    r = await t.json('/api/categories', 'POST', { name: '  Pets ' });
    assert.equal(r.status, 201);
    const { id } = await r.json();
    const last = (await cats(t)).at(-1);
    assert.deepEqual(last, { id, name: 'Pets', position: 12 });
    r = await t.json(`/api/categories/${id}`, 'PUT', { name: '🛒 Groceries' });
    assert.equal((await r.json()).code, 'CATEGORY_EXISTS');
    r = await t.json(`/api/categories/${id}`, 'PUT', { name: 'Pets' }); // same name is fine
    assert.equal(r.status, 200);
    r = await t.json('/api/categories/9999', 'PUT', { name: 'X' });
    assert.equal(r.status, 404);
  } finally {
    await t.close();
  }
});

test('3.1 renaming keeps payments; deleting a used category is 400 with the count', async () => {
  const t = await startApp();
  try {
    const db = t.app.locals.db;
    const g = byName(await cats(t), 'Groceries');
    addPayment(db, 'Billa', g.id);
    let r = await t.fetch(`/api/categories/${g.id}`, { method: 'DELETE' });
    assert.equal((await r.json()).error, 'This category has 1 payment. Move it to another category first.');
    addPayment(db, 'Lidl', g.id);
    r = await t.json(`/api/categories/${g.id}`, 'PUT', { name: '🥦 Food' });
    assert.deepEqual(await r.json(), { ok: true });
    const row = db.prepare('SELECT category_id FROM payments WHERE merchant = ?').get('Billa');
    assert.equal(row.category_id, g.id);
    r = await t.fetch(`/api/categories/${g.id}`, { method: 'DELETE' });
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), {
      error: 'This category has 2 payments. Move them to another category first.',
      code: 'CATEGORY_IN_USE',
    });
    assert.equal((await cats(t)).length, 12);
    // an unused category can be deleted, and its rules go with it
    const o = byName(await cats(t), 'Other');
    await t.json('/api/rules', 'POST', { pattern: 'ikea', category_id: o.id });
    r = await t.fetch(`/api/categories/${o.id}`, { method: 'DELETE' });
    assert.equal(r.status, 204);
    assert.deepEqual(await (await t.fetch('/api/rules')).json(), []);
    r = await t.fetch(`/api/categories/${o.id}`, { method: 'DELETE' });
    assert.equal(r.status, 404);
  } finally {
    await t.close();
  }
});

test('3.1 reordering, and an invalid permutation is 400', async () => {
  const t = await startApp();
  try {
    const list = await cats(t);
    const ids = list.map((c) => c.id);
    const reversed = [...ids].reverse();
    let r = await t.json('/api/categories/order', 'POST', { ids: reversed });
    assert.deepEqual(await r.json(), { ok: true });
    assert.deepEqual((await cats(t)).map((c) => c.id), reversed);
    for (const bad of [ids.slice(1), [...ids, 9999], [...ids.slice(1), ids[1]], 'x', undefined, [...ids.slice(1), '1']]) {
      r = await t.json('/api/categories/order', 'POST', { ids: bad });
      assert.equal(r.status, 400);
      assert.equal((await r.json()).code, 'INVALID_ORDER');
    }
    assert.deepEqual((await cats(t)).map((c) => c.id), reversed);
  } finally {
    await t.close();
  }
});

test('3.2 longest pattern wins, prefix needs 5 characters, diacritics are ignored', async () => {
  const t = await startApp();
  try {
    const list = await cats(t);
    const g = byName(list, 'Groceries').id;
    const e = byName(list, 'Eating').id;
    const tr = byName(list, 'Transport').id;
    for (const [pattern, category_id] of [
      ['billa', g],
      ['billa cafe', e],
      ['kaufland zilina', g],
      ['shell', tr],
      ['abcd', e],
    ]) {
      assert.equal((await t.json('/api/rules', 'POST', { pattern, category_id })).status, 200);
    }
    const sug = async (m) =>
      (await (await t.fetch('/api/suggest?merchant=' + encodeURIComponent(m))).json()).category_id;
    assert.equal(await sug('BILLA 123'), g);
    assert.equal(await sug('Billa Cafe Zilina'), e); // longest wins
    assert.equal(await sug('Kaufland Žilina'), g);
    assert.equal(await sug('Kaufland Zilina centrum'), g);
    assert.equal(await sug('Shellfish'), tr); // 5-character pattern matches as a prefix
    assert.equal(await sug('Platba Shell'), tr); // whole word inside
    assert.equal(await sug('abcdef'), null); // 4-character pattern is not a prefix
    assert.equal(await sug('abcd ef'), e); // but matches as a whole word
    assert.equal(await sug('Lidl'), null);
    assert.equal(await sug(''), null);
    assert.equal(await sug('!!!'), null);
    assert.equal((await t.fetch('/api/suggest')).status, 200);
  } finally {
    await t.close();
  }
});

test('3.4 rules: an existing pattern is overwritten, invalid input is 400, delete', async () => {
  const t = await startApp();
  try {
    const list = await cats(t);
    const g = byName(list, 'Groceries').id;
    const e = byName(list, 'Eating').id;
    await t.json('/api/rules', 'POST', { pattern: '  BILLA s.r.o. ', category_id: g });
    await t.json('/api/rules', 'POST', { pattern: 'billa s r o', category_id: e });
    let rules = await (await t.fetch('/api/rules')).json();
    assert.equal(rules.length, 1);
    assert.equal(rules[0].pattern, 'billa s r o');
    assert.equal(rules[0].category_id, e);
    for (const body of [
      { pattern: '', category_id: g },
      { pattern: '!!', category_id: g },
      { pattern: 'x', category_id: 9999 },
      { pattern: 'x' },
      { pattern: {}, category_id: g },
      { pattern: true, category_id: g },
      { pattern: { toString: 1, valueOf: 1 }, category_id: g },
      {},
    ]) {
      const r = await t.json('/api/rules', 'POST', body);
      assert.equal(r.status, 400);
      assert.deepEqual(await r.json(), { error: 'Fill in both the merchant and the category.', code: 'INVALID_RULE' });
    }
    // listing: by category order, then pattern
    await t.json('/api/rules', 'POST', { pattern: 'zzz', category_id: g });
    await t.json('/api/rules', 'POST', { pattern: 'aaa', category_id: e });
    rules = await (await t.fetch('/api/rules')).json();
    assert.deepEqual(rules.map((r) => r.pattern), ['zzz', 'aaa', 'billa s r o']);
    let r = await t.fetch(`/api/rules/${rules[0].id}`, { method: 'DELETE' });
    assert.equal(r.status, 204);
    r = await t.fetch(`/api/rules/${rules[0].id}`, { method: 'DELETE' });
    assert.equal(r.status, 404);
  } finally {
    await t.close();
  }
});

test('3.3 deriveFromHistory: first word with one category, else the most frequent', async () => {
  const t = await startApp();
  try {
    const db = t.app.locals.db;
    const list = await cats(t);
    const g = byName(list, 'Groceries').id;
    const e = byName(list, 'Eating').id;
    const o = byName(list, 'Other').id;
    addPayment(db, 'Billa Zilina', g);
    addPayment(db, 'BILLA 123', g);
    addPayment(db, 'Billa Centrum', g);
    addPayment(db, 'Lidl', g);
    addPayment(db, 'Lidl', g);
    addPayment(db, 'Lidl', e);
    addPayment(db, '123 Shop', o);
    addPayment(db, '', o); // no merchant: ignored
    addPayment(db, 'Existing', o);
    db.prepare('INSERT INTO rules (pattern, category_id) VALUES (?, ?)').run('existing', g);
    db.prepare("INSERT INTO payments (date, amount_c, merchant, category_id, source) VALUES ('2026-11-04', 5, 'Nocat', NULL, 'bank')").run();
    new RuleModel(db).deriveFromHistory();
    const rules = Object.fromEntries((await (await t.fetch('/api/rules')).json()).map((r) => [r.pattern, r.category_id]));
    assert.equal(rules.billa, g);
    assert.equal(rules.lidl, g); // whole merchant, most frequent
    assert.equal(rules['123 shop'], o); // first word is only a number -> whole merchant
    assert.equal(rules.existing, g); // never overwritten
    assert.equal(rules.nocat, undefined);
    assert.equal(rules['billa zilina'], undefined);
  } finally {
    await t.close();
  }
});

test('3.3 learn: saves a rule, skips an accepted suggestion', async () => {
  const t = await startApp();
  try {
    const db = t.app.locals.db;
    const list = await cats(t);
    const g = byName(list, 'Groceries').id;
    const e = byName(list, 'Eating').id;
    const rm = new RuleModel(db);
    rm.learn('Tesco Express', g);
    assert.equal(rm.suggest('TESCO express'), g);
    rm.learn('Tesco Express', g);
    rm.learn('', g);
    rm.learn('Foo', null);
    assert.equal(rm.all().length, 1);
    rm.learn('Tesco Express', e); // overwrite
    assert.equal(rm.all().length, 1);
    assert.equal(rm.suggest('tesco express'), e);
  } finally {
    await t.close();
  }
});

test('N1 settings: owner_name get and put, secret is never returned', async () => {
  const t = await startApp();
  try {
    assert.deepEqual(await (await t.fetch('/api/settings')).json(), { owner_name: '' });
    let r = await t.json('/api/settings', 'PUT', { owner_name: '  Jane Novak ' });
    assert.deepEqual(await r.json(), { owner_name: 'Jane Novak' });
    assert.deepEqual(await (await t.fetch('/api/settings')).json(), { owner_name: 'Jane Novak' });
    r = await t.json('/api/settings', 'PUT', { owner_name: 'x'.repeat(101) });
    assert.equal(r.status, 400);
    r = await t.json('/api/settings', 'PUT', {});
    assert.equal(r.status, 400);
    assert.deepEqual(await (await t.fetch('/api/settings')).json(), { owner_name: 'Jane Novak' });
  } finally {
    await t.close();
  }
});

test('categories, rules and settings routes need login', async () => {
  const t = await startApp({ login: false });
  try {
    for (const [method, url] of [
      ['GET', '/api/categories'],
      ['POST', '/api/categories/order'],
      ['GET', '/api/rules'],
      ['GET', '/api/suggest?merchant=a'],
      ['PUT', '/api/settings'],
    ]) {
      const r = await t.fetch(url, { method });
      assert.equal(r.status, 401, `${method} ${url}`);
    }
  } finally {
    await t.close();
  }
});
