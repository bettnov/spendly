import { NotFound } from '../lib/errors.js';
import { assertDate } from '../lib/date.js';
import { parseAmount } from '../lib/money.js';
import { assertMonth, cleanSource, cleanText, defaultOwnTransfer, readOwnTransfer } from './Payment.js';

// SQL over the incomes table (P5): the rules of payments without a category.
export class IncomeModel {
  constructor(db) {
    this.db = db;
  }

  toJson(row) {
    return {
      id: row.id,
      date: row.date,
      amount_c: row.amount_c,
      merchant: row.merchant,
      note: row.note,
      source: row.source,
      reconciled: !!row.reconciled,
      own_transfer: !!row.own_transfer,
    };
  }

  find(id) {
    return this.db.prepare('SELECT * FROM incomes WHERE id = ?').get(id) ?? null;
  }

  list(month) {
    assertMonth(month);
    return this.db
      .prepare('SELECT * FROM incomes WHERE substr(date, 1, 7) = ? ORDER BY date DESC, id DESC')
      .all(month)
      .map((r) => this.toJson(r));
  }

  create(body) {
    const amount_c = parseAmount(body.amount);
    const date = assertDate(body.date);
    const merchant = cleanText(body.merchant);
    const note = cleanText(body.note);
    const source = cleanSource(body.source);
    const own = readOwnTransfer(body.own_transfer) ?? defaultOwnTransfer(note);
    const info = this.db
      .prepare(
        `INSERT INTO incomes (date, amount_c, merchant, note, source, reconciled, own_transfer)
         VALUES (?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(date, amount_c, merchant, note, source, own ? 1 : 0);
    return { id: Number(info.lastInsertRowid) };
  }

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
    let reconciled = old.reconciled;
    if (amount_c !== old.amount_c || date !== old.date || source !== old.source) reconciled = 0;
    this.db
      .prepare(
        `UPDATE incomes SET date = ?, amount_c = ?, merchant = ?, note = ?, source = ?,
           reconciled = ?, own_transfer = ? WHERE id = ?`,
      )
      .run(date, amount_c, merchant, note, source, reconciled, own ? 1 : 0, id);
  }

  remove(id) {
    const info = this.db.prepare('DELETE FROM incomes WHERE id = ?').run(id);
    if (!info.changes) throw new NotFound();
  }
}
