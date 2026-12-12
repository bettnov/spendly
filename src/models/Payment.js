import { NotFound, ValidationError } from '../lib/errors.js';
import { assertDate, isMonth } from '../lib/date.js';
import { parseAmount } from '../lib/money.js';
import { learn, suggest } from '../services/categorize.js';
import { CategoryModel } from './Category.js';

const SOURCES = ['bank', 'revolut', 'cash'];

// P1. Any value other than bank / revolut / cash becomes 'bank'.
export function cleanSource(s) {
  return SOURCES.includes(s) ? s : 'bank';
}

export function cleanText(s) {
  return typeof s === 'string' ? s.trim() : '';
}

// The request value of own_transfer, or undefined when it is not in the request.
export function readOwnTransfer(v) {
  if (v === undefined || v === null) return undefined;
  return v === true || v === 1 || v === '1' || v === 'true';
}

// P1. Without the switch, a note containing "own account" turns it on.
export function defaultOwnTransfer(note) {
  return /own account/i.test(note);
}

export function assertMonth(month) {
  if (!isMonth(month)) throw new ValidationError('MONTH_REQUIRED', 'Month is required (YYYY-MM).');
  return month;
}

// SQL over the payments table (5.5).
export class PaymentModel {
  constructor(db) {
    this.db = db;
    this.categories = new CategoryModel(db);
  }

  toJson(row) {
    return {
      id: row.id,
      date: row.date,
      amount_c: row.amount_c,
      merchant: row.merchant,
      note: row.note,
      category_id: row.category_id,
      source: row.source,
      reconciled: !!row.reconciled,
      own_transfer: !!row.own_transfer,
    };
  }

  find(id) {
    return this.db.prepare('SELECT * FROM payments WHERE id = ?').get(id) ?? null;
  }

  // P4. Sorted date DESC, id DESC. A category filter leaves out what is not spending.
  list(month, category) {
    assertMonth(month);
    let sql = 'SELECT * FROM payments WHERE substr(date, 1, 7) = ?';
    const params = [month];
    if (category === 'none') {
      sql += ' AND category_id IS NULL AND own_transfer = 0';
    } else if (category !== undefined) {
      const id = /^\d+$/.test(String(category)) ? Number(category) : NaN;
      if (!Number.isSafeInteger(id)) throw new ValidationError('BAD_REQUEST', 'Invalid request.');
      sql += ' AND category_id = ?';
      params.push(id);
    }
    sql += ' ORDER BY date DESC, id DESC';
    return this.db
      .prepare(sql)
      .all(...params)
      .map((r) => this.toJson(r));
  }

  // category_id from a request: null or an existing id, otherwise CATEGORY_NOT_FOUND.
  checkCategory(id) {
    if (id === null) return null;
    if (!this.categories.exists(id)) {
      throw new ValidationError('CATEGORY_NOT_FOUND', 'Category not found.');
    }
    return id;
  }

  // P1.
  create(body) {
    const amount_c = parseAmount(body.amount);
    const date = assertDate(body.date);
    const merchant = cleanText(body.merchant);
    const note = cleanText(body.note);
    const hasCategory = body.category_id !== undefined;
    let category_id = hasCategory ? this.checkCategory(body.category_id) : null;
    const source = cleanSource(body.source);
    const own = readOwnTransfer(body.own_transfer) ?? defaultOwnTransfer(note);

    if (!hasCategory && merchant && !own) category_id = suggest(this.db, merchant);
    if (hasCategory && category_id !== null && !own) learn(this.db, merchant, category_id);

    const info = this.db
      .prepare(
        `INSERT INTO payments (date, amount_c, merchant, note, category_id, source, reconciled, own_transfer)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(date, amount_c, merchant, note, category_id, source, own ? 1 : 0);
    return { id: Number(info.lastInsertRowid), category_id };
  }

  // P2. Partial edit; missing fields stay as they are.
  update(id, body) {
    const old = this.find(id);
    if (!old) throw new NotFound();
    const amount_c = body.amount !== undefined ? parseAmount(body.amount) : old.amount_c;
    const date = body.date !== undefined ? assertDate(body.date) : old.date;
    const merchant = body.merchant !== undefined ? cleanText(body.merchant) : old.merchant;
    const note = body.note !== undefined ? cleanText(body.note) : old.note;
    const source = body.source !== undefined ? cleanSource(body.source) : old.source;
    const ownReq = readOwnTransfer(body.own_transfer);
    const own = ownReq === undefined ? !!old.own_transfer : ownReq;
    const hasCategory = body.category_id !== undefined;
    let category_id = hasCategory ? this.checkCategory(body.category_id) : old.category_id;
    if (!old.own_transfer && own && !hasCategory) category_id = null;

    let reconciled = old.reconciled;
    if (amount_c !== old.amount_c || date !== old.date || source !== old.source) reconciled = 0;

    if (category_id !== old.category_id && category_id !== null && merchant && !own) {
      learn(this.db, merchant, category_id);
    }

    this.db
      .prepare(
        `UPDATE payments SET date = ?, amount_c = ?, merchant = ?, note = ?, category_id = ?,
           source = ?, reconciled = ?, own_transfer = ? WHERE id = ?`,
      )
      .run(date, amount_c, merchant, note, category_id, source, reconciled, own ? 1 : 0, id);
  }

  // P3.
  remove(id) {
    const info = this.db.prepare('DELETE FROM payments WHERE id = ?').run(id);
    if (!info.changes) throw new NotFound();
  }

  // P6. The 200 most frequent non-empty merchants.
  merchants() {
    return this.db
      .prepare(
        `SELECT merchant FROM payments WHERE merchant <> ''
         GROUP BY merchant ORDER BY COUNT(*) DESC, merchant LIMIT 200`,
      )
      .all()
      .map((r) => r.merchant);
  }
}
