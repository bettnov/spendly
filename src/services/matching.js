import { tx } from '../db/connection.js';
import { daysBetween, isDate } from '../lib/date.js';
import { ValidationError } from '../lib/errors.js';
import { MAX_AMOUNT_C } from '../lib/money.js';
import { SIMILAR, similarity } from '../lib/text.js';
import { cleanSource } from '../models/Payment.js';
import { SettingModel } from '../models/Setting.js';
import { learn, suggest } from './categorize.js';

function shiftDate(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function candidateJson(c) {
  const out = {
    type: c.type,
    id: c.id,
    date: c.date,
    amount_c: c.amount_c,
    merchant: c.merchant,
    note: c.note,
    source: c.source,
    reconciled: !!c.reconciled,
    own_transfer: !!c.own_transfer,
  };
  if (c.type === 'payment') out.category_id = c.category_id;
  return out;
}

function loadCandidates(db, source, from, to) {
  const lo = shiftDate(from, -4);
  const hi = shiftDate(to, 4);
  const out = [];
  for (const [type, table] of [['payment', 'payments'], ['income', 'incomes']]) {
    const sql = `SELECT * FROM ${table} WHERE source = ? AND date >= ? AND date <= ? ORDER BY id`;
    for (const r of db.prepare(sql).all(source, lo, hi)) out.push({ ...r, type });
  }
  return out;
}

function cmpKeys(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

// C1. All pairs are sorted by `keys` (then lower row index, lower candidate id); taken from
// the first one, skipping pairs whose row or candidate is already used.
function assign(pairs, state, usedRows, usedCands, result) {
  for (const p of pairs) p.k = [...p.keys, p.row.id, p.cand.id];
  pairs.sort((x, y) => cmpKeys(x.k, y.k));
  for (const p of pairs) {
    if (usedRows.has(p.row.id) || usedCands.has(p.cand)) continue;
    usedRows.add(p.row.id);
    usedCands.add(p.cand);
    result.set(p.row.id, { state, cand: p.cand });
  }
}

// 5.8. Compares statement rows with the app. Writes nothing.
export function compare(db, { source, from, to, rows }) {
  const cands = loadCandidates(db, source, from, to);
  const all = rows.map((r, i) => ({ ...r, id: i, abs: Math.abs(r.amount_c) }));
  const isRevolutOwn = (r) => source === 'revolut' && r.own_transfer;
  const type = (r) => (r.amount_c < 0 ? 'payment' : 'income'); // C2
  const sim = (r, c) => similarity(r.merchant, c.merchant);
  const pairsOf = (rowsLeft, candOk, make) => {
    const pairs = [];
    for (const row of rowsLeft) {
      for (const cand of cands) {
        if (cand.type !== type(row) || !candOk(cand)) continue;
        const keys = make(row, cand);
        if (keys) pairs.push({ row, cand, keys });
      }
    }
    return pairs;
  };

  const usedRows = new Set();
  const usedCands = new Set();
  const result = new Map();
  const left = () => all.filter((r) => !usedRows.has(r.id));
  const free = (c) => !usedCands.has(c);

  // C3. Already reconciled.
  assign(
    pairsOf(all, (c) => free(c) && c.reconciled === 1, (r, c) =>
      c.amount_c === r.abs && c.date === r.date ? [-sim(r, c), isRevolutOwn(r) ? 1 : 0] : null),
    'already', usedRows, usedCands, result,
  );

  // C4. Match.
  assign(
    pairsOf(left(), (c) => free(c) && c.reconciled === 0, (r, c) => {
      if (c.amount_c !== r.abs) return null;
      const days = daysBetween(r.date, c.date);
      const s = sim(r, c);
      const similar = s >= SIMILAR;
      if (days > 4 || !(similar || c.merchant === '' || days <= 1)) return null;
      return [similar ? 0 : 1, days, -s];
    }),
    'match', usedRows, usedCands, result,
  );

  // C5. Possible match.
  assign(
    pairsOf(left(), (c) => free(c) && c.reconciled === 0, (r, c) => {
      const days = daysBetween(r.date, c.date);
      const diff = Math.abs(c.amount_c - r.abs);
      const a = diff === 0 && days <= 4;
      const cheapB = diff * 10 <= Math.max(2000, r.abs * 3) && days <= 3;
      if (!a && !cheapB) return null; // similarity is the slow part: only when needed
      const s = sim(r, c);
      const b = cheapB && (s >= SIMILAR || c.merchant === '');
      return a || b ? [-s, diff, days] : null;
    }),
    'possible', usedRows, usedCands, result,
  );

  // C6. Missing; a Revolut own transfer that ends here is not returned.
  const out = [];
  for (const r of all) {
    const hit = result.get(r.id);
    if (!hit && isRevolutOwn(r)) continue;
    const state = hit ? hit.state : 'missing';
    const suggestable = state !== 'already' && r.amount_c < 0 && !r.own_transfer;
    out.push({
      id: r.id,
      date: r.date,
      amount_c: r.amount_c,
      merchant: r.merchant,
      own_transfer: r.own_transfer,
      state,
      match: hit ? candidateJson(hit.cand) : null,
      suggested_category_id: suggestable ? suggest(db, r.merchant) : null,
    });
  }

  // C7. Extra: unused candidates within the period, except Revolut own transfers.
  const extra = cands
    .filter((c) => !usedCands.has(c) && c.date >= from && c.date <= to)
    .filter((c) => !(source === 'revolut' && c.own_transfer))
    .map(candidateJson);

  // C8.
  const statementTotal_c = out.filter((r) => r.amount_c < 0).reduce((s, r) => s + -r.amount_c, 0);
  const appTotal_c =
    out.filter((r) => r.match && r.match.type === 'payment').reduce((s, r) => s + r.match.amount_c, 0) +
    extra.filter((c) => c.type === 'payment').reduce((s, c) => s + c.amount_c, 0);

  const counts = { already: 0, match: 0, possible: 0, missing: 0, extra: extra.length };
  for (const r of out) counts[r.state]++;

  return {
    source,
    from,
    to,
    rows: out,
    extra,
    statementTotal_c,
    appTotal_c,
    difference_c: statementTotal_c - appTotal_c,
    counts,
  };
}

const bad = () => new ValidationError('BAD_REQUEST', 'Invalid request.');
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// C12. The row from the client is validated again. amount_c is already in cents (no M1).
function checkRow(db, row, categoryId) {
  if (!isObj(row)) throw bad();
  const { amount_c, date, merchant } = row;
  if (!Number.isSafeInteger(amount_c) || amount_c === 0) {
    throw new ValidationError('INVALID_AMOUNT', 'Amount must be a positive number.');
  }
  if (Math.abs(amount_c) > MAX_AMOUNT_C) {
    throw new ValidationError('INVALID_AMOUNT', 'Amount is too high (max €10,000,000).');
  }
  if (!isDate(date)) throw new ValidationError('INVALID_DATE', 'Invalid date.');
  if (typeof merchant !== 'string') throw bad();
  if (categoryId !== null) {
    const found = Number.isSafeInteger(categoryId) && db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId);
    if (!found) throw new ValidationError('CATEGORY_NOT_FOUND', 'Category not found.');
  }
  return { amount_c, date, merchant: merchant.trim() };
}

// C10. Match an existing entry with a statement row. `done` holds the entries matched so far.
function applyMatch(db, item, source, done) {
  const row = checkRow(db, item.row, null);
  if (item.type !== 'payment' && item.type !== 'income') throw bad();
  if (!Number.isSafeInteger(item.id)) throw bad();
  const table = item.type === 'payment' ? 'payments' : 'incomes';
  const old = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(item.id);
  if (!old) return false; // a non-existent id is skipped
  // C12. The sign of the row fits the type, the source fits the request, no entry twice.
  if ((item.type === 'payment') !== (row.amount_c < 0)) throw bad();
  if (old.source !== source) throw bad();
  const key = `${item.type}:${old.id}`;
  if (done.has(key)) throw bad();
  done.add(key);

  let own = old.own_transfer;
  let categoryId = item.type === 'payment' ? old.category_id : null;
  if (item.row.own_transfer === true && !own) {
    own = 1;
    categoryId = null;
  }
  let note = old.note;
  if (old.merchant !== '' && old.merchant !== row.merchant && similarity(old.merchant, row.merchant) < SIMILAR) {
    note = old.note ? `${old.merchant} – ${old.note}` : old.merchant;
  }
  if (item.type === 'payment') {
    if (categoryId === null && !own) categoryId = suggest(db, row.merchant);
    db.prepare(
      `UPDATE payments SET amount_c = ?, date = ?, merchant = ?, note = ?, category_id = ?,
         own_transfer = ?, reconciled = 1 WHERE id = ?`,
    ).run(Math.abs(row.amount_c), row.date, row.merchant, note, categoryId, own, old.id);
  } else {
    db.prepare(
      `UPDATE incomes SET amount_c = ?, date = ?, merchant = ?, note = ?, own_transfer = ?,
         reconciled = 1 WHERE id = ?`,
    ).run(Math.abs(row.amount_c), row.date, row.merchant, note, own, old.id);
  }
  return true;
}

// C11. Add a missing row as a new, already reconciled entry.
function applyAdd(db, item, source) {
  const categoryId = item.category_id === undefined ? null : item.category_id;
  const row = checkRow(db, item.row, categoryId);
  const own = item.own_transfer === undefined ? item.row.own_transfer === true : item.own_transfer === true;
  const note = own ? 'transfer to own account' : '';
  const abs = Math.abs(row.amount_c);
  if (row.amount_c < 0) {
    db.prepare(
      `INSERT INTO payments (date, amount_c, merchant, note, category_id, source, reconciled, own_transfer)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(row.date, abs, row.merchant, note, categoryId, source, own ? 1 : 0);
    if (categoryId !== null && !own) learn(db, row.merchant, categoryId);
  } else {
    db.prepare(
      `INSERT INTO incomes (date, amount_c, merchant, note, source, reconciled, own_transfer)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
    ).run(row.date, abs, row.merchant, note, source, own ? 1 : 0);
  }
}

// 5.9. Saves the answers of the user in one transaction; any invalid item rolls back all.
export function confirm(db, body) {
  if (!isObj(body) || !Array.isArray(body.items)) throw bad();
  // C13. One random id per comparison; the same id again returns the stored answer.
  if (typeof body.save_id !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(body.save_id)) throw bad();
  const saveId = body.save_id;
  const source = cleanSource(body.source);
  const settings = new SettingModel(db);
  return tx(db, () => {
    try {
      const last = JSON.parse(settings.get('last_save', 'null'));
      if (last && last.id === saveId) return { matched: last.matched, added: last.added };
    } catch {
      // an unreadable stored value counts as no earlier save
    }
    let matched = 0;
    let added = 0;
    const done = new Set();
    for (const item of body.items) {
      if (!isObj(item)) throw bad();
      if (item.action === 'match') {
        if (applyMatch(db, item, source, done)) matched++;
      } else if (item.action === 'add') {
        applyAdd(db, item, source);
        added++;
      } else {
        throw bad();
      }
    }
    settings.set('last_save', JSON.stringify({ id: saveId, matched, added }));
    return { matched, added };
  });
}
