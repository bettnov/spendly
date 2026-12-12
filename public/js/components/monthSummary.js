import { h } from '../dom.js';
import { eur } from '../format.js';

// Spending, income and balance of a month from the /api/overview response (O1).
// A month without data shows zeros. The numbers are only formatted here (4.1).
export function monthSummary(overview, month) {
  const spending = overview?.spending?.[month] ?? 0;
  const income = overview?.income?.[month] ?? 0;
  const balance = overview?.balance?.[month] ?? 0;
  const balanceText = balance >= 0 ? `+${eur(balance)}` : eur(balance);
  const cell = (label, text, cls = '') => h('div', { class: 'summary-cell' },
    h('span', { class: 'muted' }, label), h('strong', { class: cls }, text));
  return h('div', { class: 'month-summary card' },
    cell('Spending', eur(spending)),
    cell('Income', eur(income)),
    cell('Balance', balanceText, balance >= 0 ? 'positive' : 'negative'));
}
