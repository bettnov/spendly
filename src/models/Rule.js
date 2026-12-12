import { NotFound, ValidationError } from '../lib/errors.js';
import { norm } from '../lib/text.js';

// SQL over the rules table plus suggestion and learning (5.4).
export class RuleModel {
  constructor(db) {
    this.db = db;
  }

  toJson(row) {
    return { id: row.id, pattern: row.pattern, category_id: row.category_id };
  }

  // By category order, then pattern.
  all() {
    return this.db
      .prepare(
        `SELECT r.id, r.pattern, r.category_id FROM rules r
         JOIN categories c ON c.id = r.category_id
         ORDER BY c.position, c.id, r.pattern`,
      )
      .all()
      .map((r) => this.toJson(r));
  }

  // Creates the rule or overwrites the category of the existing one.
  upsert(pattern, categoryId) {
    this.db
      .prepare(
        'INSERT INTO rules (pattern, category_id) VALUES (?, ?) ON CONFLICT(pattern) DO UPDATE SET category_id = excluded.category_id',
      )
      .run(pattern, categoryId);
  }

  // R3. `pattern` is normalised here; empty pattern or unknown category -> INVALID_RULE.
  save(pattern, categoryId) {
    const p = typeof pattern === 'string' ? norm(pattern) : '';
    const exists =
      Number.isInteger(categoryId) &&
      this.db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId);
    if (!p || !exists) {
      throw new ValidationError('INVALID_RULE', 'Fill in both the merchant and the category.');
    }
    this.upsert(p, categoryId);
  }

  remove(id) {
    const info = this.db.prepare('DELETE FROM rules WHERE id = ?').run(id);
    if (!info.changes) throw new NotFound();
  }

  // R1. The longest matching pattern wins. A pattern matches as whole words, or, with at
  // least 5 characters, as the beginning of the normalised merchant.
  suggest(merchant) {
    const n = norm(merchant);
    if (!n) return null;
    const padded = ` ${n} `;
    let best = null;
    for (const r of this.db.prepare('SELECT pattern, category_id FROM rules').all()) {
      const p = r.pattern;
      const matches = padded.includes(` ${p} `) || (p.length >= 5 && n.startsWith(p));
      if (matches && (!best || p.length > best.pattern.length)) best = r;
    }
    return best ? best.category_id : null;
  }

  // R2. Remember the category for this merchant, unless suggest() already returns it.
  learn(merchant, categoryId) {
    const n = norm(merchant);
    if (!n || categoryId == null) return;
    if (this.suggest(merchant) === categoryId) return;
    this.upsert(n, categoryId);
  }

  // R4. Rules from payments that have a category and a merchant. Existing rules stay.
  deriveFromHistory() {
    const rows = this.db
      .prepare("SELECT merchant, category_id FROM payments WHERE category_id IS NOT NULL AND merchant <> ''")
      .all();
    const byFirst = new Map(); // first word -> Set of category ids
    const byWhole = new Map(); // whole norm(merchant) -> Map(category id -> count)
    for (const row of rows) {
      const n = norm(row.merchant);
      if (!n) continue;
      const first = n.split(' ')[0];
      if (!/^\d+$/.test(first)) {
        if (!byFirst.has(first)) byFirst.set(first, new Set());
        byFirst.get(first).add(row.category_id);
      }
      if (!byWhole.has(n)) byWhole.set(n, new Map());
      const counts = byWhole.get(n);
      counts.set(row.category_id, (counts.get(row.category_id) || 0) + 1);
    }
    const insert = this.db.prepare('INSERT OR IGNORE INTO rules (pattern, category_id) VALUES (?, ?)');
    const usedFirst = new Set();
    let created = 0;
    for (const [first, cats] of byFirst) {
      if (cats.size !== 1) continue;
      usedFirst.add(first);
      created += Number(insert.run(first, [...cats][0]).changes);
    }
    for (const [whole, counts] of byWhole) {
      if (usedFirst.has(whole.split(' ')[0])) continue;
      let bestCat = null;
      let bestN = 0;
      for (const [cat, count] of counts) {
        if (count > bestN || (count === bestN && cat < bestCat)) {
          bestCat = cat;
          bestN = count;
        }
      }
      created += Number(insert.run(whole, bestCat).changes);
    }
    return created;
  }
}
