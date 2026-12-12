import { ValidationError } from './errors.js';

// M2. Only real dates in the form YYYY-MM-DD.
export function isDate(s) {
  if (typeof s !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

export function assertDate(s) {
  if (!isDate(s)) throw new ValidationError('INVALID_DATE', 'Invalid date.');
  return s;
}

// M3. YYYY-MM
export function isMonth(s) {
  return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

// X3. Number of days between two dates (YYYY-MM-DD), always >= 0.
export function daysBetween(a, b) {
  const t = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round(Math.abs(t(b) - t(a)) / 86400000);
}
