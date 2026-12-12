// O1. The single function that calculates every total (4.4). Amounts are whole cents.
export function calculate(db) {
  const months = db
    .prepare(
      `SELECT m FROM (
         SELECT DISTINCT substr(date, 1, 7) AS m FROM payments
         UNION SELECT DISTINCT substr(date, 1, 7) AS m FROM incomes
       ) ORDER BY m`,
    )
    .all()
    .map((r) => r.m);
  const categories = db
    .prepare('SELECT id, name FROM categories ORDER BY position, id')
    .all()
    .map((c) => ({ id: c.id, name: c.name }));

  const zeros = () => Object.fromEntries(months.map((m) => [m, 0]));
  const matrix = {};
  for (const c of categories) matrix[c.id] = zeros();
  const none = zeros();
  const spending = zeros();
  const income = zeros();
  const own_transfers = zeros();
  const balance = zeros();
  const uncategorised = zeros();

  // Spending = not (own transfer without a category) (4.4).
  const rows = db
    .prepare(
      `SELECT substr(date, 1, 7) AS m, category_id, own_transfer, SUM(amount_c) AS total, COUNT(*) AS n
       FROM payments GROUP BY m, category_id, own_transfer`,
    )
    .all();
  for (const r of rows) {
    const total = Number(r.total);
    if (r.category_id === null && r.own_transfer) {
      own_transfers[r.m] += total;
      continue;
    }
    spending[r.m] += total;
    if (r.category_id === null) {
      none[r.m] += total;
      uncategorised[r.m] += Number(r.n);
    } else {
      matrix[r.category_id][r.m] += total;
    }
  }

  const incomeRows = db
    .prepare(
      `SELECT substr(date, 1, 7) AS m, SUM(amount_c) AS total FROM incomes
       WHERE own_transfer = 0 GROUP BY m`,
    )
    .all();
  for (const r of incomeRows) income[r.m] += Number(r.total);

  for (const m of months) balance[m] = income[m] - spending[m];

  // Multiplying first keeps an exact half exact, so it rounds up.
  const pct = (c, m) => (spending[m] ? Math.round((c * 1000) / spending[m]) / 10 : 0);
  const share = { none: {} };
  for (const c of categories) {
    share[c.id] = {};
    for (const m of months) share[c.id][m] = pct(matrix[c.id][m], m);
  }
  for (const m of months) share.none[m] = pct(none[m], m);

  const sum = (map) => Object.values(map).reduce((a, b) => a + b, 0);
  const totals = {
    categories: Object.fromEntries(categories.map((c) => [c.id, sum(matrix[c.id])])),
    none: sum(none),
    spending: sum(spending),
    income: sum(income),
    balance: sum(balance),
  };

  return { months, categories, matrix, none, spending, income, own_transfers, balance, share, totals, uncategorised };
}
