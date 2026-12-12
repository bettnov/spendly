import { tx } from './connection.js';

// 4.5. The 12 default categories on an empty categories table. Demo data comes in step 9.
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

export function seedDefaults(db) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM categories').get();
  if (n > 0) return;
  const ins = db.prepare('INSERT INTO categories (name, position) VALUES (?, ?)');
  tx(db, () => DEFAULT_CATEGORIES.forEach((name, i) => ins.run(name, i)));
}
