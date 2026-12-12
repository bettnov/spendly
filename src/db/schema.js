// Creates the tables if they do not exist yet, so starting again breaks nothing (4.3).
const SCHEMA = `
CREATE TABLE IF NOT EXISTS categories (
  id       INTEGER PRIMARY KEY,
  name     TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS payments (
  id           INTEGER PRIMARY KEY,
  date         TEXT NOT NULL,
  amount_c     INTEGER NOT NULL CHECK (typeof(amount_c) = 'integer' AND amount_c > 0),
  merchant     TEXT NOT NULL DEFAULT '',
  note         TEXT NOT NULL DEFAULT '',
  category_id  INTEGER REFERENCES categories(id) ON DELETE RESTRICT,
  source       TEXT NOT NULL CHECK (source IN ('bank', 'revolut', 'cash')),
  reconciled   INTEGER NOT NULL DEFAULT 0 CHECK (reconciled IN (0, 1)),
  own_transfer INTEGER NOT NULL DEFAULT 0 CHECK (own_transfer IN (0, 1)),
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(date);
CREATE INDEX IF NOT EXISTS idx_payments_category ON payments(category_id);

CREATE TABLE IF NOT EXISTS incomes (
  id           INTEGER PRIMARY KEY,
  date         TEXT NOT NULL,
  amount_c     INTEGER NOT NULL CHECK (typeof(amount_c) = 'integer' AND amount_c > 0),
  merchant     TEXT NOT NULL DEFAULT '',
  note         TEXT NOT NULL DEFAULT '',
  source       TEXT NOT NULL CHECK (source IN ('bank', 'revolut', 'cash')),
  reconciled   INTEGER NOT NULL DEFAULT 0 CHECK (reconciled IN (0, 1)),
  own_transfer INTEGER NOT NULL DEFAULT 0 CHECK (own_transfer IN (0, 1))
);
CREATE INDEX IF NOT EXISTS idx_incomes_date ON incomes(date);

CREATE TABLE IF NOT EXISTS rules (
  id          INTEGER PRIMARY KEY,
  pattern     TEXT NOT NULL UNIQUE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export function initSchema(db) {
  db.exec(SCHEMA);
}
