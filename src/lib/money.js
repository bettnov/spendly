import { ValidationError } from './errors.js';

function invalid() {
  return new ValidationError('INVALID_AMOUNT', 'Amount must be a positive number.');
}

// M1. Number or text ("12.5", "12,50", "1 234,56") -> whole cents (positive integer).
// Works on the text only, no decimal arithmetic.
export function parseAmount(x) {
  let s;
  if (typeof x === 'number') {
    if (!Number.isFinite(x)) throw invalid();
    s = String(x);
  } else if (typeof x === 'string') {
    s = x;
  } else {
    throw invalid();
  }
  s = s.replace(/[\s\u00a0]/g, '');
  const m = /^[-+]?(\d+)(?:[.,](\d{1,2}))?$/.exec(s);
  if (!m) throw invalid();
  const cents = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0);
  if (!Number.isSafeInteger(cents) || cents <= 0) throw invalid();
  return cents;
}
