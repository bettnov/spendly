import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount } from '../src/lib/money.js';
import { isDate, isMonth, daysBetween } from '../src/lib/date.js';
import { norm, similarity, SIMILAR } from '../src/lib/text.js';

test('M1 parseAmount accepts valid amounts', () => {
  assert.equal(parseAmount('12,5'), 1250);
  assert.equal(parseAmount('12.50'), 1250);
  assert.equal(parseAmount(12.5), 1250);
  assert.equal(parseAmount('12.5'), 1250);
  assert.equal(parseAmount('1 234,56'), 123456);
  assert.equal(parseAmount(-3), 300);
  assert.equal(parseAmount('-3,00'), 300);
  assert.equal(parseAmount('0.10') + parseAmount('0.20'), 30);
  assert.equal(parseAmount(0.1) + parseAmount(0.2), 30);
  assert.equal(parseAmount(19.99), 1999);
});

test('M1 parseAmount rejects invalid amounts', () => {
  for (const bad of [0, '0', '0,00', '', '  ', 'abc', '1.234', '1,234', NaN, Infinity, null, undefined, {}, '12.', '1e3', '--3']) {
    assert.throws(() => parseAmount(bad), (e) => e.code === 'INVALID_AMOUNT' && e.message === 'Amount must be a positive number.', String(bad));
  }
});

test('M1 the highest amount is 10 000 000 euros', () => {
  assert.equal(parseAmount('10 000 000,00'), 1_000_000_000);
  for (const big of ['10000000.01', 10000001, '90071992547409.91', '9'.repeat(400)]) {
    assert.throws(() => parseAmount(big), (e) => e.code === 'INVALID_AMOUNT' && e.message === 'Amount is too high (max €10,000,000).', String(big));
  }
});

test('M2 isDate', () => {
  assert.equal(isDate('2026-11-04'), true);
  assert.equal(isDate('2024-02-29'), true);
  assert.equal(isDate('2026-02-30'), false);
  assert.equal(isDate('2026-02-29'), false);
  assert.equal(isDate('2026-13-01'), false);
  assert.equal(isDate('2026-00-10'), false);
  assert.equal(isDate('2026-11-00'), false);
  assert.equal(isDate('2026-1-4'), false);
  assert.equal(isDate('4.11.2026'), false);
  assert.equal(isDate(20261104), false);
  assert.equal(isDate(null), false);
});

test('M3 isMonth', () => {
  assert.equal(isMonth('2026-11'), true);
  assert.equal(isMonth('2026-12'), true);
  assert.equal(isMonth('2026-13'), false);
  assert.equal(isMonth('2026-00'), false);
  assert.equal(isMonth('2026-11-01'), false);
  assert.equal(isMonth(undefined), false);
});

test('X1 norm', () => {
  assert.equal(norm('Kaufland Žilina'), 'kaufland zilina');
  assert.equal(norm('  BILLA s.r.o.,  123 '), 'billa s r o 123');
  assert.equal(norm('Železiarstvo'), 'zeleziarstvo');
  assert.equal(norm('☕ Café'), 'cafe');
  assert.equal(norm(''), '');
  assert.equal(norm(null), '');
});

test('X2 similarity', () => {
  assert.equal(similarity('Billa', 'BILLA s.r.o. 123'), 1);
  assert.equal(similarity('Decath', 'Decathlon Žilina'), 0.8);
  assert.equal(similarity('Kaufland Žilina', 'Kaufland Bratislava'), 0.5);
  assert.equal(similarity('Lidl', 'Shell'), 0);
  assert.equal(similarity('', 'Billa'), 0);
  assert.equal(similarity('Billa', ''), 0);
  assert.equal(similarity('', ''), 0);
  assert.equal(SIMILAR, 0.5);
  // a merchant with no usable words keeps all of them
  assert.equal(similarity('12', '12'), 1);
  // prefix rule needs at least 4 characters in the shorter word
  assert.equal(similarity('abc', 'abcdef'), 0);
});

test('X3 daysBetween', () => {
  assert.equal(daysBetween('2026-11-01', '2026-11-05'), 4);
  assert.equal(daysBetween('2026-11-05', '2026-11-01'), 4);
  assert.equal(daysBetween('2026-11-03', '2026-11-03'), 0);
  assert.equal(daysBetween('2026-02-28', '2026-03-01'), 1);
  assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
});

test('X2 similarity does not depend on word order', () => {
  assert.equal(similarity('abcd abcdef', 'abcdefg abcdx'), 0.8);
  assert.equal(similarity('abcdef abcd', 'abcdefg abcdx'), 0.8);
});
