import { daysBetween } from '../lib/date.js';
import { SIMILAR, similarity } from '../lib/text.js';
import { suggest } from './categorize.js';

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
