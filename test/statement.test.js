import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';
import { compare } from '../src/services/matching.js';
import { parseCsv, parseSignedCents, readStatement } from '../src/services/statement.js';

async function withApp(fn) {
  const t = await startApp();
  try {
    await fn(t);
  } finally {
    await t.close();
  }
}

const csv = (lines) => Buffer.from(lines.join('\n'), 'utf8');
const upload = (t, body, name = 'a.csv') =>
  t.fetch(`/api/statement/upload?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body,
  });
const pay = (t, body) =>
  t.json('/api/payments', 'POST', { date: '2026-11-04', category_id: null, ...body });
const inc = (t, body) => t.json('/api/incomes', 'POST', { date: '2026-11-04', ...body });
const byId = (res) => Object.fromEntries(res.rows.map((r) => [r.id, r]));

test('5.1 CSV: formats, separators, header, quotes, signs', () => {
  const rows = parseCsv(
    csv([
      'date;amount;description',
      '2026-11-04;-12,50;Billa',
      '5.11.2026;1 234,56;"Salary; November"',
      '2026-11-06\t-3.2\tLidl\tignored',
      '2026-11-07;0;zero',
      '2026-02-30;-1;bad date',
      '2026-11-08;abc;bad amount',
    ]),
    '',
  );
  assert.deepEqual(
    rows.map((r) => [r.date, r.amount_c, r.merchant]),
    [
      ['2026-11-04', -1250, 'Billa'],
      ['2026-11-05', 123456, 'Salary; November'],
      ['2026-11-06', -320, 'Lidl'],
    ],
  );
});

test('5.1 CSV: UTF-8 with BOM and Windows-1250', () => {
  const utf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('2026-11-04;-5,00;Železiarstvo', 'utf8')]);
  assert.equal(parseCsv(utf, '')[0].merchant, 'Železiarstvo');
  assert.equal(parseCsv(utf, '')[0].date, '2026-11-04');
  // "Železiarstvo" in Windows-1250: Ž = 0x8E
  const win = Buffer.concat([Buffer.from('2026-11-04;-5,00;', 'latin1'), Buffer.from([0x8e]), Buffer.from('eleziarstvo', 'latin1')]);
  assert.equal(parseCsv(win, '')[0].merchant, 'Železiarstvo');
});

test('5.1/5.6 CSV own transfer needs "revolut" and the owner name', () => {
  const b = csv(['2026-11-04;-10,00;Prevod Revolut Jane Novak']);
  assert.equal(parseCsv(b, 'Novák Jane')[0].own_transfer, true);
  assert.equal(parseCsv(b, '')[0].own_transfer, false);
  assert.equal(parseCsv(csv(['2026-11-04;-10,00;Prevod Jane Novak']), 'Jane Novak')[0].own_transfer, false);
});

test('V1/V3 readStatement: period, unknown and empty', () => {
  const s = readStatement(csv(['2026-11-09;-1;A', '2026-11-02;-1;B']), 'X.CSV', '');
  assert.deepEqual([s.source, s.from, s.to], ['bank', '2026-11-02', '2026-11-09']);
  assert.throws(() => readStatement(csv(['x']), 'a.csv', ''), { code: 'EMPTY_STATEMENT' });
  assert.throws(() => readStatement(csv(['2026-11-09;-1;A']), 'a.pdf', ''), { code: 'UNKNOWN_STATEMENT' });
});

test('upload API: needs login, errors, writes nothing', () =>
  withApp(async (t) => {
    const noLogin = await startApp({ login: false });
    assert.equal((await upload(noLogin, csv(['2026-11-04;-1;A']))).status, 401);
    await noLogin.close();

    let r = await upload(t, csv(['nothing here']));
    assert.equal(r.status, 400);
    assert.equal((await r.json()).code, 'EMPTY_STATEMENT');
    r = await upload(t, Buffer.from([1, 2, 3]), 'a.pdf');
    assert.equal(r.status, 400);
    assert.equal((await r.json()).code, 'UNKNOWN_STATEMENT');
    r = await upload(t, Buffer.alloc(21 * 1024 * 1024, 65));
    assert.equal(r.status, 413);
    assert.equal((await r.json()).code, 'FILE_TOO_LARGE');

    await pay(t, { amount: '12.50', merchant: 'Billa' });
    r = await upload(t, csv(['2026-11-04;-12,50;Billa']));
    assert.equal(r.status, 200);
    const list = await (await t.fetch('/api/payments?month=2026-11')).json();
    assert.equal(list.length, 1);
    assert.equal(list[0].reconciled, false);
  }));

test('5.2 match: similar merchant within 4 days, different merchant only within 1 day', () =>
  withApp(async (t) => {
    await pay(t, { amount: '10', merchant: 'BILLA s.r.o. 123', date: '2026-11-07' });
    await pay(t, { amount: '20', merchant: 'Shell', date: '2026-11-05' });
    await pay(t, { amount: '30', merchant: 'Shell', date: '2026-11-03' });
    const res = await (
      await upload(t, csv(['2026-11-04;-10,00;Billa', '2026-11-04;-20,00;Lidl', '2026-11-04;-30,00;Lidl']))
    ).json();
    const r = byId(res);
    assert.equal(r[0].state, 'match');
    assert.equal(r[1].state, 'match'); // 1 day, different merchant
    assert.equal(r[2].state, 'match'); // 1 day
    // same amount 3 days apart with a different merchant -> possible
    await pay(t, { amount: '40', merchant: 'Shell', date: '2026-11-07' });
    const res2 = await (await upload(t, csv(['2026-11-04;-40,00;Lidl']))).json();
    assert.equal(res2.rows[0].state, 'possible');
  }));

test('5.2 C4 examples: closer date wins and the order of rows does not matter', () =>
  withApp(async (t) => {
    await pay(t, { amount: '2.50', merchant: 'Lidl', date: '2026-11-03' });
    for (const lines of [
      ['2026-11-01;-2,50;Lidl', '2026-11-03;-2,50;Lidl'],
      ['2026-11-03;-2,50;Lidl', '2026-11-01;-2,50;Lidl'],
    ]) {
      const res = await (await upload(t, csv(lines))).json();
      const states = Object.fromEntries(res.rows.map((x) => [x.date, x.state]));
      assert.equal(states['2026-11-03'], 'match');
      assert.equal(states['2026-11-01'], 'missing');
    }
  }));

test('5.2 C4 example 2: similar merchant beats a closer date', () =>
  withApp(async (t) => {
    await pay(t, { amount: '2.50', merchant: 'Billa', date: '2026-11-04' });
    const res = await (await upload(t, csv(['2026-11-04;-2,50;Lidl', '2026-11-05;-2,50;Billa']))).json();
    assert.equal(res.rows[0].state, 'missing');
    assert.equal(res.rows[1].state, 'match');
    assert.equal(res.rows[1].match.merchant, 'Billa');
  }));

test('5.2 possible match (amount +1 EUR), missing with suggestion, similarity limit', () =>
  withApp(async (t) => {
    const cats = await (await t.fetch('/api/categories')).json();
    const groceries = cats.find((c) => c.name.includes('Groceries')).id;
    await t.json('/api/rules', 'POST', { pattern: 'lidl', category_id: groceries });
    await pay(t, { amount: '11', merchant: 'Kaufland Zilina', date: '2026-11-04' });
    await pay(t, { amount: '50', merchant: 'Lidl', date: '2026-11-04' });
    const res = await (
      await upload(t, csv(['2026-11-04;-10,00;Kaufland Bratislava', '2026-11-04;-99,00;Lidl Nitra', '2026-11-04;-8,00;Lidl']))
    ).json();
    assert.equal(res.rows[0].state, 'possible'); // similarity exactly 0.5
    assert.equal(res.rows[1].state, 'missing');
    assert.equal(res.rows[1].suggested_category_id, groceries);
    assert.equal(res.rows[2].state, 'missing');
    assert.deepEqual(res.counts, { already: 0, match: 0, possible: 1, missing: 2, extra: 1 });
    // below 0.5 is missing
    const res2 = await (await upload(t, csv(['2026-11-04;-10,00;Shell']))).json();
    assert.equal(res2.rows[0].state, 'missing');
  }));

test('5.2 possible match carries a suggested category', () =>
  withApp(async (t) => {
    const cats = await (await t.fetch('/api/categories')).json();
    await t.json('/api/rules', 'POST', { pattern: 'billa', category_id: cats[0].id });
    await pay(t, { amount: '11', merchant: 'Billa', date: '2026-11-04' });
    const res = await (await upload(t, csv(['2026-11-04;-10,00;Billa']))).json();
    assert.equal(res.rows[0].state, 'possible');
    assert.equal(res.rows[0].suggested_category_id, cats[0].id);
  }));

test('5.2 already reconciled goes first, extra, one entry never twice', () =>
  withApp(async (t) => {
    const a = await (await pay(t, { amount: '5', merchant: 'Billa', date: '2026-11-10' })).json();
    await pay(t, { amount: '5', merchant: 'Billa', date: '2026-11-12' });
    // reconcile the first one directly
    t.app.locals.db.prepare('UPDATE payments SET reconciled = 1 WHERE id = ?').run(a.id);
    await pay(t, { amount: '7', merchant: 'Old', date: '2026-11-02' });
    t.app.locals.db.prepare('UPDATE payments SET reconciled = 1 WHERE amount_c = 700').run();
    const res = await (
      await upload(t, csv(['2026-11-10;-5,00;Billa', '2026-11-12;-5,00;Billa', '2026-11-20;-1,00;Zzz']))
    ).json();
    assert.equal(res.rows[0].state, 'already');
    assert.equal(res.rows[1].state, 'match');
    const ids = res.rows.filter((r) => r.match).map((r) => r.match.id);
    assert.equal(new Set(ids).size, ids.length);
    // period 10-20 Nov: the reconciled 2 Nov payment is outside, nothing extra
    assert.equal(res.extra.length, 0);
    // period 1-30 Nov in the uploaded file: the 2 Nov payment is in extra
    const res2 = await (await upload(t, csv(['2026-11-01;-9,00;Q', '2026-11-05;-9,00;Q', '2026-11-30;-9,00;Q']))).json();
    assert.deepEqual(res2.extra.map((c) => c.amount_c).sort(), [500, 500, 700].sort());
    assert.ok(res2.extra.some((c) => c.reconciled));
  }));

const ins = (db, date, cents, merchant, type = 'payments') =>
  db.prepare(`INSERT INTO ${type} (date, amount_c, merchant, source) VALUES (?, ?, ?, 'bank')`).run(date, cents, merchant)
    .lastInsertRowid;
const row = (date, cents, merchant) => ({ date, amount_c: cents, merchant, own_transfer: false });

test('12.3 extra uses the period from/to, not the first and last row', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    ins(db, '2026-11-02', 700, 'Old'); // before the first row, inside the period
    ins(db, '2026-11-29', 800, 'Late'); // after the last row, inside the period
    const res = compare(db, {
      source: 'bank',
      from: '2026-11-01',
      to: '2026-11-30',
      rows: [row('2026-11-05', -900, 'Q'), row('2026-11-06', -900, 'Q')],
    });
    assert.deepEqual(res.extra.map((c) => c.amount_c).sort(), [700, 800]);
  }));

test('12.3 C1 candidates are loaded 4 days around the period', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    ins(db, '2026-11-06', 1000, 'Billa');
    ins(db, '2026-11-18', 2000, 'Lidl');
    const res = compare(db, {
      source: 'bank',
      from: '2026-11-10',
      to: '2026-11-14',
      rows: [row('2026-11-10', -1000, 'Billa'), row('2026-11-14', -2000, 'Lidl')],
    });
    assert.equal(res.rows[0].state, 'match'); // 4 days before from
    assert.equal(res.rows[1].state, 'match'); // 4 days after to
  }));

test('12.3 C4 limits: 4 days, empty merchant, closer date, date before similarity', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const run = (cands, r) => {
      db.prepare('DELETE FROM payments').run();
      const ids = cands.map(([d, c, m]) => Number(ins(db, d, c, m)));
      return { res: compare(db, { source: 'bank', from: r.date, to: r.date, rows: [r] }), ids };
    };
    // similar merchant: 4 days matches, 5 days does not
    assert.equal(run([['2026-11-08', 1000, 'Billa']], row('2026-11-04', -1000, 'Billa')).res.rows[0].state, 'match');
    assert.equal(run([['2026-11-09', 1000, 'Billa']], row('2026-11-04', -1000, 'Billa')).res.rows[0].state, 'missing');
    // empty merchant in the app matches at 3 days (a different merchant would only be possible)
    assert.equal(run([['2026-11-07', 1000, '']], row('2026-11-04', -1000, 'Lidl')).res.rows[0].state, 'match');
    assert.equal(run([['2026-11-07', 1000, 'Shell']], row('2026-11-04', -1000, 'Lidl')).res.rows[0].state, 'possible');
    // two equally similar candidates: the closer date wins
    let x = run([['2026-11-07', 1000, 'Billa'], ['2026-11-05', 1000, 'Billa']], row('2026-11-04', -1000, 'Billa'));
    assert.equal(x.res.rows[0].match.id, x.ids[1]);
    x = run([['2026-11-05', 1000, 'Billa'], ['2026-11-07', 1000, 'Billa']], row('2026-11-04', -1000, 'Billa'));
    assert.equal(x.res.rows[0].match.id, x.ids[0]);
    // both similar: the closer date beats the better similarity
    x = run([['2026-11-07', 1000, 'Billa Kaufland'], ['2026-11-05', 1000, 'Billa Shell']], row('2026-11-04', -1000, 'Billa Kaufland'));
    assert.equal(x.res.rows[0].state, 'match');
    assert.equal(x.res.rows[0].match.id, x.ids[1]);
  }));

test('12.3 C5 limits: days, amount difference and the 30 % rule', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const state = (date, cents, merchant, r) => {
      db.prepare('DELETE FROM payments').run();
      ins(db, date, cents, merchant);
      return compare(db, { source: 'bank', from: r.date, to: r.date, rows: [r] }).rows[0].state;
    };
    // (a) same amount, different merchant: 4 days possible, 5 days missing
    assert.equal(state('2026-11-08', 1000, 'Shell', row('2026-11-04', -1000, 'Lidl')), 'possible');
    assert.equal(state('2026-11-09', 1000, 'Shell', row('2026-11-04', -1000, 'Lidl')), 'missing');
    // (b) similar merchant, amount differs: 3 days possible, 4 days missing
    assert.equal(state('2026-11-07', 1100, 'Billa', row('2026-11-04', -1000, 'Billa')), 'possible');
    assert.equal(state('2026-11-08', 1100, 'Billa', row('2026-11-04', -1000, 'Billa')), 'missing');
    // (b) different merchant and amount differs: missing
    assert.equal(state('2026-11-04', 1100, 'Shell', row('2026-11-04', -1000, 'Billa')), 'missing');
    // (b) the limit is the larger of 2 EUR and 30 %: 30 % of 100 EUR is 30 EUR, of 5 EUR only 2 EUR
    assert.equal(state('2026-11-04', 13000, 'Billa', row('2026-11-04', -10000, 'Billa')), 'possible');
    assert.equal(state('2026-11-04', 13100, 'Billa', row('2026-11-04', -10000, 'Billa')), 'missing');
    assert.equal(state('2026-11-04', 700, 'Billa', row('2026-11-04', -500, 'Billa')), 'possible');
    assert.equal(state('2026-11-04', 701, 'Billa', row('2026-11-04', -500, 'Billa')), 'missing');
  }));

test('V6 parseSignedCents rejects malformed double signs', () => {
  assert.equal(parseSignedCents('-5'), -500);
  assert.equal(parseSignedCents('+5'), 500);
  assert.equal(parseSignedCents('--5'), null);
  assert.equal(parseSignedCents('+-5'), null);
  assert.equal(parseSignedCents('-+5'), null);
  const rows = parseCsv(csv(['2026-11-04;--5;A', '2026-11-04;+-5;B', '2026-11-04;-5;C']), '');
  assert.deepEqual(rows.map((r) => r.merchant), ['C']);
});

test('5.4 totals: statement, app, difference; payment before from is counted', () =>
  withApp(async (t) => {
    await pay(t, { amount: '10', merchant: 'Billa', date: '2026-11-08' }); // 2 days before from
    await pay(t, { amount: '3', merchant: 'Extra', date: '2026-11-12' });
    await inc(t, { amount: '100', merchant: 'Boss', date: '2026-11-14' });
    const res = await (
      await upload(t, csv(['2026-11-10;-10,00;Billa', '2026-11-11;-4,00;Lidl', '2026-11-15;100,00;Boss']))
    ).json();
    assert.equal(res.rows[0].state, 'match');
    assert.equal(res.rows[2].state, 'match');
    assert.equal(res.statementTotal_c, 1400);
    assert.equal(res.appTotal_c, 1300); // 1000 matched + 300 extra, income in neither
    assert.equal(res.difference_c, 100);
    assert.deepEqual(res.extra.map((c) => c.merchant), ['Extra']);
  }));

test('5.6 Revolut own transfer rules (C6, C7)', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    // marked in the app, missing in the statement: not in extra, not in appTotal
    db.prepare("INSERT INTO payments (date, amount_c, merchant, source, own_transfer) VALUES ('2026-11-05', 900, 'Topup', 'revolut', 1)").run();
    const base = { source: 'revolut', from: '2026-11-01', to: '2026-11-30' };
    let res = compare(db, { ...base, rows: [{ date: '2026-11-06', amount_c: -100, merchant: 'x', own_transfer: false }] });
    assert.equal(res.extra.length, 0);
    assert.equal(res.appTotal_c, 0);
    // in the statement, missing in the app: not returned
    res = compare(db, { ...base, rows: [{ date: '2026-11-20', amount_c: -777, merchant: 'Topup', own_transfer: true }] });
    assert.equal(res.rows.length, 0);
    // paired one is returned
    res = compare(db, { ...base, rows: [{ date: '2026-11-05', amount_c: -900, merchant: 'Topup', own_transfer: true }] });
    assert.equal(res.rows[0].state, 'match');
  }));

test('5.4 / 5.2 random statements: matching never uses an entry twice, totals consistent', async () => {
  let seed = 12345;
  const rnd = (n) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  const t = await startApp();
  try {
    const db = t.app.locals.db;
    const names = ['Billa', 'Lidl', 'Shell', 'Kaufland Zilina', ''];
    for (let i = 0; i < 40; i++) {
      db.prepare("INSERT INTO payments (date, amount_c, merchant, source) VALUES (?, ?, ?, 'bank')").run(
        `2026-11-${String(1 + rnd(28)).padStart(2, '0')}`, 100 * (1 + rnd(5)), names[rnd(5)]);
    }
    for (let k = 0; k < 100; k++) {
      const rows = Array.from({ length: 1 + rnd(15) }, () => ({
        date: `2026-11-${String(1 + rnd(28)).padStart(2, '0')}`,
        amount_c: -100 * (1 + rnd(5)),
        merchant: names[rnd(5)],
        own_transfer: false,
      }));
      const dates = rows.map((r) => r.date).sort();
      const res = compare(db, { source: 'bank', from: dates[0], to: dates[dates.length - 1], rows });
      const used = res.rows.filter((r) => r.match).map((r) => r.match.id);
      assert.equal(new Set(used).size, used.length);
      assert.ok(!res.extra.some((c) => used.includes(c.id)));
      assert.equal(res.difference_c, res.statementTotal_c - res.appTotal_c);
    }
  } finally {
    await t.close();
  }
});

test('V1 the first separator in a row decides; V6 the euro sign only at the edges', () => {
  const rows = parseCsv(csv(['2026-11-06\t-3,20\tLidl; Nitra', '2026-11-06\t-3,20\t"Lidl; Nitra"', '2026-11-06;-3,20;Lidl\tNitra']), '');
  assert.deepEqual(rows.map((r) => r.merchant), ['Lidl; Nitra', 'Lidl; Nitra', 'Lidl\tNitra']);
  for (const ok of ['-5 €', '-5€', '-€5', '€-5']) assert.equal(parseSignedCents(ok), -500, ok);
  assert.equal(parseSignedCents('5€0'), null);
});

// Each case: entries in the app, rows of the statement (period 1-30 Nov) and the result.
// A row's result is [state, index of the paired entry or null]; extra lists entry indexes.
const B = { date: '2026-11-10', c: 1000, m: 'Billa' };
const CASES = [
  ['C1 another source does not match and is not extra', [{ ...B, source: 'cash' }], [B], [['missing', null]], []],
  ['C2 spending never matches an income', [{ ...B, type: 'income' }], [B], [['missing', null]], [0]],
  ['C2 income never matches a payment', [B], [{ ...B, income: true }], [['missing', null]], [0]],
  ['C3 a reconciled entry needs the same date', [{ ...B, date: '2026-11-11', rec: 1 }], [B], [['missing', null]], [0]],
  ['C3 a reconciled entry needs the same amount', [{ ...B, c: 1100, rec: 1 }], [B], [['missing', null]], [0]],
  ['C3 higher similarity first', [{ ...B, rec: 1 }], [{ ...B, m: 'Shell' }, B], [['missing', null], ['already', 0]], []],
  ['C3 a row that is not a Revolut own transfer first', [{ ...B, source: 'revolut', rec: 1 }],
    [{ ...B, own: true }, B], [['already', 0]], [], 'revolut'],
  ['C5 an entry without a merchant is possible', [{ ...B, c: 1100, m: '' }], [B], [['possible', 0]], []],
  ['C5 higher similarity before a smaller difference', [{ ...B, c: 1050, m: '' }, { ...B, c: 1150 }], [B], [['possible', 1]], [0]],
  ['C5 smaller difference before fewer days', [{ ...B, c: 1150 }, { ...B, c: 1100, date: '2026-11-12' }], [B], [['possible', 1]], [0]],
  ['C5 fewer days', [{ ...B, c: 1100, date: '2026-11-13' }, { ...B, c: 1100, date: '2026-11-11' }], [B], [['possible', 1]], [0]],
  ['C6 a bank own transfer stays missing', [], [{ ...B, own: true }], [['missing', null]], []],
  ['C7 an entry before the period is not extra', [{ ...B, date: '2026-10-30' }], [B], [['missing', null]], []],
  ['C7 an entry after the period is not extra', [{ ...B, date: '2026-12-02' }], [B], [['missing', null]], []],
];

for (const [name, entries, rows, expected, extra, source = 'bank'] of CASES) {
  test(`5.2 ${name}`, () =>
    withApp(async (t) => {
      const db = t.app.locals.db;
      const ids = entries.map((e) => {
        const table = e.type === 'income' ? 'incomes' : 'payments';
        const info = db
          .prepare(`INSERT INTO ${table} (date, amount_c, merchant, source, reconciled) VALUES (?, ?, ?, ?, ?)`)
          .run(e.date, e.c, e.m, e.source ?? 'bank', e.rec ?? 0);
        return `${e.type ?? 'payment'} ${info.lastInsertRowid}`;
      });
      const index = (x) => ids.indexOf(`${x.type} ${x.id}`);
      const res = compare(db, {
        source,
        from: '2026-11-01',
        to: '2026-11-30',
        rows: rows.map((r) => ({ date: r.date, amount_c: r.income ? r.c : -r.c, merchant: r.m, own_transfer: !!r.own })),
      });
      assert.deepEqual(res.rows.map((r) => [r.state, r.match ? index(r.match) : null]), expected);
      assert.deepEqual(res.extra.map(index), extra);
    }));
}

test('5.2 C6 a suggestion only for spending that is not an own transfer and not reconciled yet', () =>
  withApp(async (t) => {
    const db = t.app.locals.db;
    const { id } = (await (await t.fetch('/api/categories')).json())[0];
    await t.json('/api/rules', 'POST', { pattern: 'billa', category_id: id });
    db.prepare("INSERT INTO payments (date, amount_c, merchant, source, reconciled) VALUES ('2026-11-10', 1000, 'Billa', 'bank', 1)").run();
    const r = (amount_c, own_transfer = false) => ({ date: '2026-11-10', amount_c, merchant: 'Billa', own_transfer });
    const res = compare(db, { source: 'bank', from: '2026-11-01', to: '2026-11-30', rows: [r(-1000), r(-5000), r(5000), r(-7000, true)] });
    assert.deepEqual(res.rows.map((x) => x.state), ['already', 'missing', 'missing', 'missing']);
    assert.deepEqual(res.rows.map((x) => x.suggested_category_id), [null, id, null, null]);
    assert.deepEqual(res.counts, { already: 1, match: 0, possible: 0, missing: 3, extra: 0 });
  }));
