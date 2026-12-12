import { DatabaseSync } from 'node:sqlite';

// Opens the database ('...spendly.db' file or ':memory:') with foreign keys on.
export function openDb(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON');
  return db;
}

// Runs fn in one transaction: COMMIT when it returns, ROLLBACK when it throws.
export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // SQLite has already rolled back by itself (e.g. full disk); err below is the real cause.
    }
    throw err;
  }
}
