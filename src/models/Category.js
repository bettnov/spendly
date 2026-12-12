import { NotFound, ValidationError } from '../lib/errors.js';

// SQL over the categories table (5.3).
export class CategoryModel {
  constructor(db) {
    this.db = db;
  }

  toJson(row) {
    return { id: row.id, name: row.name, position: row.position };
  }

  // K5. Always ordered by position, then id.
  all() {
    return this.db
      .prepare('SELECT id, name, position FROM categories ORDER BY position, id')
      .all()
      .map((r) => this.toJson(r));
  }

  find(id) {
    const row = this.db.prepare('SELECT id, name, position FROM categories WHERE id = ?').get(id);
    return row ? this.toJson(row) : null;
  }

  exists(id) {
    return Number.isInteger(id) && !!this.db.prepare('SELECT 1 FROM categories WHERE id = ?').get(id);
  }

  // K1. Trimmed, 1-60 characters, unique (exact match). `selfId` is the category being renamed.
  cleanName(name, selfId = null) {
    const clean = typeof name === 'string' ? name.trim() : '';
    if (!clean) throw new ValidationError('NAME_EMPTY', 'Name is empty.');
    if ([...clean].length > 60) {
      throw new ValidationError('BAD_REQUEST', 'Name is too long (max 60 characters).');
    }
    const other = this.db.prepare('SELECT id FROM categories WHERE name = ?').get(clean);
    if (other && other.id !== selfId) {
      throw new ValidationError('CATEGORY_EXISTS', 'You already have this category.');
    }
    return clean;
  }

  // K2. A new category goes to the end.
  create(name) {
    const clean = this.cleanName(name);
    const { next } = this.db
      .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM categories')
      .get();
    const info = this.db
      .prepare('INSERT INTO categories (name, position) VALUES (?, ?)')
      .run(clean, next);
    return Number(info.lastInsertRowid);
  }

  rename(id, name) {
    if (!this.find(id)) throw new NotFound();
    const clean = this.cleanName(name, id);
    this.db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(clean, id);
  }

  // K3. `ids` must be a permutation of all existing ids; the caller runs this in a transaction.
  setOrder(ids) {
    const existing = this.all().map((c) => c.id);
    const ok =
      Array.isArray(ids) &&
      ids.length === existing.length &&
      ids.every((i) => Number.isInteger(i)) &&
      new Set(ids).size === ids.length &&
      ids.every((i) => existing.includes(i));
    if (!ok) throw new ValidationError('INVALID_ORDER', 'Invalid category order.');
    const upd = this.db.prepare('UPDATE categories SET position = ? WHERE id = ?');
    ids.forEach((id, index) => upd.run(index, id));
  }

  // K4. A category used by payments cannot be deleted; its rules go with it (cascade).
  remove(id) {
    if (!this.find(id)) throw new NotFound();
    const { n } = this.db
      .prepare('SELECT COUNT(*) AS n FROM payments WHERE category_id = ?')
      .get(id);
    if (n > 0) {
      throw new ValidationError(
        'CATEGORY_IN_USE',
        n === 1
          ? 'This category has 1 payment. Move it to another category first.'
          : `This category has ${n} payments. Move them to another category first.`,
      );
    }
    this.db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  }
}
