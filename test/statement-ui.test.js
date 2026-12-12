import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildItems, groupRows, newSaveId, pickCategory, prepareRows, setOwn } from '../public/js/views/statement.js';

// Made-up comparison result, as POST /api/statement/upload returns it.
function sample() {
  const entry = (type, id, extra = {}) => ({
    type, id, date: '2026-11-04', amount_c: 1250, merchant: 'Billa', note: '', source: 'revolut',
    reconciled: false, own_transfer: false, ...extra,
  });
  return {
    source: 'revolut',
    from: '2026-11-01',
    to: '2026-11-30',
    rows: [
      { id: 0, date: '2026-11-04', amount_c: -1250, merchant: 'Billa', own_transfer: false, state: 'match', match: entry('payment', 7), suggested_category_id: 1 },
      { id: 1, date: '2026-11-05', amount_c: -800, merchant: 'Lidl', own_transfer: false, state: 'possible', match: entry('payment', 8, { amount_c: 900 }), suggested_category_id: 2 },
      { id: 2, date: '2026-11-06', amount_c: -500, merchant: 'Shell', own_transfer: false, state: 'missing', match: null, suggested_category_id: 3 },
      { id: 3, date: '2026-11-07', amount_c: 1500, merchant: 'Maria', own_transfer: false, state: 'missing', match: null, suggested_category_id: null },
      { id: 4, date: '2026-11-08', amount_c: -3000, merchant: 'NOVAK JANE', own_transfer: true, state: 'match', match: entry('payment', 9, { amount_c: 3000 }), suggested_category_id: null },
      { id: 5, date: '2026-11-09', amount_c: -100, merchant: 'Old', own_transfer: false, state: 'already', match: entry('payment', 10, { reconciled: true }), suggested_category_id: null },
    ],
    extra: [entry('payment', 11, { date: '2026-11-02' })],
  };
}

test('statement UI: rows go to the five groups', () => {
  const r = sample();
  const g = groupRows(prepareRows(r), r.extra, r.source);
  assert.deepEqual(g.auto.map((x) => x.id), [0, 4]);
  assert.deepEqual(g.possible.map((x) => x.id), [1]);
  assert.deepEqual(g.missing.map((x) => x.id), [2, 3]);
  assert.deepEqual(g.already.map((x) => x.id), [5]);
  assert.deepEqual(g.extra.map((x) => x.id), [11]);
});

test('statement UI: "No" and "Not this one" move the row and the payment; a Revolut own transfer only moves the payment', () => {
  const r = sample();
  const rows = prepareRows(r);
  rows[1].demoted = true; // No
  rows[0].demoted = true; // Not this one
  rows[4].demoted = true; // an own transfer
  const g = groupRows(rows, r.extra, r.source);
  assert.deepEqual(g.missing.map((x) => x.id), [0, 1, 2, 3]);
  assert.deepEqual(g.extra.map((x) => x.id).sort((a, b) => a - b), [7, 8, 9, 11]);
  assert.equal(g.auto.length + g.possible.length, 0);
  // the same row from a CSV is not hidden
  const csv = groupRows(rows, r.extra, 'bank');
  assert.deepEqual(csv.missing.map((x) => x.id), [0, 1, 2, 3, 4]);
});

test('statement UI: only what the user decided is saved', () => {
  const r = sample();
  const rows = prepareRows(r);
  let g = groupRows(rows, r.extra, r.source);
  // matched automatically are saved, an unanswered question and unticked rows are not
  assert.deepEqual(buildItems(g).map((i) => i.id ?? i.row.merchant), [7, 9]);
  rows[1].answer = 'yes';
  rows[2].ticked = true;
  rows[3].ticked = true;
  pickCategory(rows[2], 5);
  g = groupRows(rows, r.extra, r.source);
  const items = buildItems(g);
  assert.deepEqual(items.map((i) => i.action), ['match', 'match', 'match', 'add', 'add']);
  assert.deepEqual(items[2], {
    action: 'match', type: 'payment', id: 8,
    row: { amount_c: -800, date: '2026-11-05', merchant: 'Lidl', own_transfer: false },
  });
  assert.deepEqual(items[3], {
    action: 'add',
    row: { amount_c: -500, date: '2026-11-06', merchant: 'Shell', own_transfer: false },
    category_id: 5,
    own_transfer: false,
  });
  assert.equal(items[4].category_id, null); // income has no category
});

test('statement UI: the "Own transfer" switch clears the category and keeps one picked afterwards', () => {
  const row = prepareRows(sample())[2];
  assert.equal(row.category, 3);
  setOwn(row, true);
  assert.equal(row.category, null);
  pickCategory(row, 4);
  setOwn(row, false);
  assert.equal(row.category, 4);
  setOwn(row, true);
  setOwn(row, false);
  assert.equal(row.category, 4, 'the category picked by hand comes back');
});

test('statement UI: turning the switch off brings back the cleared suggestion', () => {
  const row = prepareRows(sample())[2];
  setOwn(row, true);
  setOwn(row, false);
  assert.equal(row.category, 3);
});

test('C13 newSaveId makes a valid, random id each time', () => {
  const ids = new Set();
  for (let i = 0; i < 50; i++) {
    const id = newSaveId();
    assert.match(id, /^[A-Za-z0-9-]{16,64}$/);
    ids.add(id);
  }
  assert.equal(ids.size, 50);
});
