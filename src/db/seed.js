import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tx } from './connection.js';
import { RuleModel } from '../models/Rule.js';
import { restoreBackup } from '../services/backup.js';

// 4.5. The 12 default categories on an empty categories table.
export const DEFAULT_CATEGORIES = [
  '🛒 Groceries',
  '🚗 Transport / Car',
  '📞 Subscriptions',
  '☕ Eating out / Coffee',
  '👗 Clothes',
  '🫧 Cosmetics & Drugstore',
  '🍿 Entertainment',
  '✈️ Travel',
  '💪 Health & Fitness',
  '🎁 Gifts',
  '🏠 Housing',
  '📂 Other',
];

// Returns true when it inserted them (there were no categories).
export function seedDefaults(db) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM categories').get();
  if (n > 0) return false;
  const ins = db.prepare('INSERT INTO categories (name, position) VALUES (?, ?)');
  tx(db, () => DEFAULT_CATEGORIES.forEach((name, i) => ins.run(name, i)));
  return true;
}

// Demo data replaces everything, so it must never be loaded over existing payments or income.
export function hasEntries(db) {
  return !!db.prepare('SELECT 1 FROM payments UNION ALL SELECT 1 FROM incomes LIMIT 1').get();
}

const DEMO_FILE = fileURLToPath(new URL('../../seed/demo.json', import.meta.url));

// 4.5. Loads seed/demo.json (made-up data, same format as a backup) and derives rules (R4).
export function seedDemoData(db, file = DEMO_FILE) {
  restoreBackup(db, JSON.parse(fs.readFileSync(file, 'utf8')));
  new RuleModel(db).deriveFromHistory();
}
