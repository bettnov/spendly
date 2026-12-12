import { tx } from '../db/connection.js';
import { ValidationError } from '../lib/errors.js';
import { isDate } from '../lib/date.js';
import { MAX_AMOUNT_C } from '../lib/money.js';
import { norm } from '../lib/text.js';
import { SettingModel } from '../models/Setting.js';

const SOURCES = ['bank', 'revolut', 'cash'];

const invalid = () => new ValidationError('INVALID_BACKUP', 'This is not a backup from this app.');

// Z1. Everything except the secret. Categories are referred to by name, because ids change
// when restoring. Payments and income are ordered by id.
export function createBackup(db, nowMs = Date.now()) {
  const createdAt = new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const categories = db.prepare('SELECT name FROM categories ORDER BY position, id').all();
  const payments = db
    .prepare(
      `SELECT p.date, p.amount_c, p.merchant, p.note, c.name AS category, p.source,
              p.reconciled, p.own_transfer, p.created_at
       FROM payments p LEFT JOIN categories c ON c.id = p.category_id
       ORDER BY p.id`,
    )
    .all();
  const incomes = db
    .prepare(
      `SELECT date, amount_c, merchant, note, source, reconciled, own_transfer
       FROM incomes ORDER BY id`,
    )
    .all();
  const rules = db
    .prepare(
      `SELECT r.pattern, c.name AS category FROM rules r
       JOIN categories c ON c.id = r.category_id
       ORDER BY c.position, c.id, r.pattern`,
    )
    .all();
  const flags = (r) => ({ ...r, reconciled: r.reconciled === 1, own_transfer: r.own_transfer === 1 });
  return {
    version: 1,
    created_at: createdAt,
    categories: categories.map((c) => c.name),
    payments: payments.map((p) => ({ ...flags(p), category: p.category ?? null })),
    incomes: incomes.map(flags),
    rules: rules.map((r) => ({ pattern: r.pattern, category: r.category })),
    settings: { owner_name: new SettingModel(db).get('owner_name') },
  };
}

export function backupFileName(nowMs = Date.now()) {
  return `spendly-backup-${new Date(nowMs).toISOString().slice(0, 10)}.json`;
}

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
// A category name as K1 saves it: trimmed, 1-60 characters.
const isName = (x) =>
  typeof x === 'string' && x !== '' && x === x.trim() && [...x].length <= 60 && x.isWellFormed();
const CREATED_AT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

// Checks one payment or income entry against the rules of 4.1.
function checkEntry(e, withCategory) {
  if (!isObject(e)) throw invalid();
  if (!isDate(e.date)) throw invalid();
  if (!Number.isInteger(e.amount_c) || e.amount_c <= 0 || e.amount_c > MAX_AMOUNT_C) throw invalid();
  if (typeof e.merchant !== 'string' || typeof e.note !== 'string') throw invalid();
  if (!SOURCES.includes(e.source)) throw invalid();
  if (typeof e.reconciled !== 'boolean' || typeof e.own_transfer !== 'boolean') throw invalid();
  if (withCategory) {
    if (e.category !== null && !isName(e.category)) throw invalid();
    if (e.created_at !== undefined && !CREATED_AT.test(e.created_at)) throw invalid();
  }
}

function validate(data) {
  if (!isObject(data) || data.version !== 1) throw invalid();
  if (!Array.isArray(data.payments)) throw invalid();
  const categories = data.categories ?? [];
  const incomes = data.incomes ?? [];
  const rules = data.rules ?? [];
  if (!Array.isArray(categories) || !Array.isArray(incomes) || !Array.isArray(rules)) throw invalid();
  if (!categories.every(isName) || new Set(categories).size !== categories.length) throw invalid();
  data.payments.forEach((p) => checkEntry(p, true));
  incomes.forEach((i) => checkEntry(i, false));
  for (const r of rules) {
    if (!isObject(r) || typeof r.pattern !== 'string' || !isName(r.category)) throw invalid();
    if (!r.pattern || r.pattern !== norm(r.pattern)) throw invalid();
  }
  const s = data.settings;
  if (s !== undefined && !isObject(s)) throw invalid();
  if (s?.owner_name !== undefined && (typeof s.owner_name !== 'string' || [...s.owner_name].length > 100)) throw invalid();
  return { categories, incomes, rules, ownerName: s?.owner_name };
}

// Z2. Replaces payments, incomes, rules and categories in one transaction; the secret stays.
// Any error changes nothing. Also used to load the demo data.
export function restoreBackup(db, data) {
  const { categories, incomes, rules, ownerName } = validate(data);
  tx(db, () => {
    db.exec('DELETE FROM payments; DELETE FROM incomes; DELETE FROM rules; DELETE FROM categories');
    const byName = new Map();
    let position = 0;
    const insCat = db.prepare('INSERT INTO categories (name, position) VALUES (?, ?)');
    const addCategory = (name) => {
      if (!byName.has(name)) {
        byName.set(name, Number(insCat.run(name, position++).lastInsertRowid));
      }
      return byName.get(name);
    };
    categories.forEach(addCategory);

    const insPay = db.prepare(
      `INSERT INTO payments (date, amount_c, merchant, note, category_id, source, reconciled, own_transfer, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`,
    );
    for (const p of data.payments) {
      insPay.run(
        p.date,
        p.amount_c,
        p.merchant,
        p.note,
        p.category === null ? null : addCategory(p.category),
        p.source,
        p.reconciled ? 1 : 0,
        p.own_transfer ? 1 : 0,
        p.created_at ?? null,
      );
    }
    const insInc = db.prepare(
      `INSERT INTO incomes (date, amount_c, merchant, note, source, reconciled, own_transfer)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const i of incomes) {
      insInc.run(i.date, i.amount_c, i.merchant, i.note, i.source, i.reconciled ? 1 : 0, i.own_transfer ? 1 : 0);
    }
    const insRule = db.prepare(
      'INSERT INTO rules (pattern, category_id) VALUES (?, ?) ON CONFLICT(pattern) DO UPDATE SET category_id = excluded.category_id',
    );
    for (const r of rules) {
      if (byName.has(r.category)) insRule.run(r.pattern, byName.get(r.category));
    }
    if (ownerName !== undefined) new SettingModel(db).set('owner_name', ownerName.trim());
  });
}
