// Generates seed/demo.json: made-up demo data in the backup format (Z1), always the same.
// Run with `npm run demo`. Nothing here comes from a real bank statement.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CATEGORIES } from '../src/db/seed.js';

const OUT = fileURLToPath(new URL('../seed/demo.json', import.meta.url));

// Seeded random generator (mulberry32). rnd(n) is an integer from 0 to n - 1.
function makeRnd(seed) {
  let s = seed >>> 0;
  return (n) => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}
const rnd = makeRnd(20261101);

const cat = (word) => DEFAULT_CATEGORIES.find((c) => c.includes(word));
const pad = (n) => String(n).padStart(2, '0');
const date = (month, day) => `${month}-${pad(day)}`;

// merchant, category, min and max amount in cents, how many times a month, source
const SHOPS = [
  ['Billa', 'Groceries', 300, 3500, 5, 'revolut'],
  ['Lidl', 'Groceries', 500, 4500, 4, 'revolut'],
  ['Kaufland', 'Groceries', 800, 6000, 2, 'bank'],
  ['Shell', 'Transport', 2500, 6500, 2, 'bank'],
  ['Slovak Rail', 'Transport', 300, 1800, 2, 'revolut'],
  ['Coffee Corner', 'Eating out', 250, 900, 5, 'revolut'],
  ['Pizza Roma', 'Eating out', 900, 2600, 2, 'cash'],
  ['Fashion House', 'Clothes', 1500, 7000, 1, 'bank'],
  ['Drugstore Plus', 'Cosmetics', 400, 2500, 2, 'bank'],
  ['Cinema City', 'Entertainment', 600, 1800, 1, 'bank'],
  ['Gym Fit', 'Health', 3000, 3000, 1, 'bank'],
  ['Pharmacy Green', 'Health', 300, 2200, 1, 'cash'],
];
const FIXED = [
  ['Netflix', 'Subscriptions', 1299, 3, 'revolut'],
  ['Mobile Operator', 'Subscriptions', 1500, 9, 'bank'],
  ['Landlord', 'Housing', 45000, 1, 'bank'],
];

const MONTHS = ['2026-08', '2026-09', '2026-10', '2026-11'];
const payments = [];
const incomes = [];

for (const m of MONTHS) {
  const entries = [];
  for (const [merchant, category, lo, hi, times, source] of SHOPS) {
    for (let i = 0; i < times; i++) {
      const amount = lo + rnd(hi - lo + 1);
      entries.push({ day: 1 + rnd(28), merchant, category: cat(category), amount, source });
    }
  }
  for (const [merchant, category, amount, day, source] of FIXED) {
    entries.push({ day, merchant, category: cat(category), amount, source });
  }
  // A few entries to show the other states: uncategorised, a gift, a travel payment.
  entries.push({ day: 1 + rnd(28), merchant: 'Corner Kiosk', category: null, amount: 200 + rnd(800), source: 'cash' });
  entries.push({ day: 1 + rnd(28), merchant: 'Flower Shop', category: cat('Gifts'), amount: 1500 + rnd(2500), source: 'cash' });
  if (m === '2026-09') {
    entries.push({ day: 14, merchant: 'Sky Airlines', category: cat('Travel'), amount: 12990, source: 'revolut' });
  }
  entries.sort((a, b) => a.day - b.day || a.merchant.localeCompare(b.merchant));
  for (const e of entries) {
    payments.push({
      date: date(m, e.day),
      amount_c: e.amount,
      merchant: e.merchant,
      note: '',
      category: e.category,
      source: e.source,
      reconciled: m !== MONTHS[MONTHS.length - 1] && e.source === 'revolut',
      own_transfer: false,
      created_at: `${date(m, e.day)} 12:00:00`,
    });
  }
  // Own transfer: a card top-up (no category, not counted as spending).
  payments.push({
    date: date(m, 3),
    amount_c: 5000,
    merchant: 'Top-up Google Pay',
    note: 'transfer to own account',
    category: null,
    source: 'revolut',
    reconciled: false,
    own_transfer: true,
    created_at: `${date(m, 3)} 12:00:00`,
  });
  incomes.push({ date: date(m, 10), amount_c: 185000, merchant: 'Acme Employer', note: 'Salary', source: 'bank', reconciled: false, own_transfer: false });
  incomes.push({ date: date(m, 20), amount_c: 1500 + rnd(3000), merchant: 'Maria Horvath', note: '', source: 'revolut', reconciled: false, own_transfer: false });
  incomes.push({ date: date(m, 3), amount_c: 5000, merchant: 'Jane Novak', note: '', source: 'revolut', reconciled: false, own_transfer: true });
}

const demo = {
  version: 1,
  created_at: '2026-11-30T18:00:00Z',
  categories: DEFAULT_CATEGORIES,
  payments,
  incomes,
  rules: [],
  settings: { owner_name: 'Jane Novak' },
};

fs.mkdirSync(new URL('../seed/', import.meta.url), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(demo, null, 1) + '\n');
console.log(`Wrote seed/demo.json: ${payments.length} payments, ${incomes.length} income entries.`);
