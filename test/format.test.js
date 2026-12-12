import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_CATEGORIES } from '../src/db/seed.js';
import {
  currentMonth, dateShort, emoji, eur, monthName, monthShort, shiftMonth, today, withoutEmoji,
} from '../public/js/format.js';

test('eur formats cents', () => {
  assert.equal(eur(123456), '€1,234.56');
  assert.equal(eur(0), '€0.00');
  assert.equal(eur(5), '€0.05');
  assert.equal(eur(100000000000), '€1,000,000,000.00');
  assert.equal(eur(-1250), '-€12.50');
});

test('month helpers', () => {
  assert.equal(monthName('2026-11'), 'November 2026');
  assert.equal(monthShort('2026-11'), 'Nov 26');
  assert.equal(monthShort('2027-01'), 'Jan 27');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2027-01', -1), '2026-12');
  assert.equal(shiftMonth('2026-11', 0), '2026-11');
  assert.equal(shiftMonth('2026-03', -15), '2024-12');
  assert.equal(shiftMonth('0026-12', -1), '0026-11'); // a mistyped year keeps the YYYY-MM form
});

test('dateShort and today', () => {
  assert.equal(dateShort('2026-11-03'), '3 Nov');
  assert.equal(dateShort('2026-12-25'), '25 Dec');
  const d = new Date(2026, 0, 5, 23, 59);
  assert.equal(today(d), '2026-01-05');
  assert.equal(currentMonth(d), '2026-01');
});

test('emoji helpers', () => {
  assert.equal(emoji('🛒 Groceries'), '🛒');
  assert.equal(emoji('✈️ Travel'), '✈️');
  assert.equal(emoji('Rent'), '🏷️');
  assert.equal(withoutEmoji('🛒 Groceries'), 'Groceries');
  assert.equal(withoutEmoji('☕ Eating out / Coffee'), 'Eating out / Coffee');
  assert.equal(withoutEmoji('Rent'), 'Rent');
  assert.equal(withoutEmoji('Eating out'), 'Eating out');
});

test('emoji helpers: emoji only at the very start', () => {
  assert.equal(emoji('🍕Pizza'), '🍕');
  assert.equal(withoutEmoji('🍕Pizza'), 'Pizza');
  assert.equal(emoji('Rent🏠 x'), '🏷️');
  assert.equal(withoutEmoji('Rent🏠 x'), 'Rent🏠 x');
  assert.equal(emoji('🇸🇰 Trips'), '🇸🇰');
  assert.equal(withoutEmoji('🇸🇰 Trips'), 'Trips');
  assert.equal(emoji('1️⃣ One'), '1️⃣');
  assert.equal(withoutEmoji('1️⃣ One'), 'One');
  assert.equal(withoutEmoji('🍕'), '🍕');
});

test('emoji helpers: multi-part emojis are taken whole', () => {
  for (const e of ['👍🏽', '👨‍👩‍👧', '✈️', '❤️']) {
    assert.equal(emoji(`${e} Name`), e);
    assert.equal(withoutEmoji(`${e} Name`), 'Name');
  }
});

test('emoji helpers: digits and plain symbols are not emojis', () => {
  for (const name of ['1 room', '#tag', '© Rights', '❤ plain', '* star']) {
    assert.equal(emoji(name), '🏷️');
    assert.equal(withoutEmoji(name), name);
  }
});

test('emoji helpers: all default categories', () => {
  const expected = ['🛒', '🚗', '📞', '☕', '👗', '🫧', '🍿', '✈️', '💪', '🎁', '🏠', '📂'];
  DEFAULT_CATEGORIES.forEach((name, i) => {
    assert.equal(emoji(name), expected[i]);
    assert.equal(withoutEmoji(name), name.slice(expected[i].length).trim());
  });
});

test('emoji with a skin tone that needs no variation selector', () => {
  for (const icon of ['🏋🏽', '🏋🏽‍♀️', '🏋🏽‍♀', '✌🏽', '☝🏽', '✍🏽', '🕵🏽', '⛹🏽', '👍🏽', '🏋️‍♀️']) {
    assert.equal(emoji(`${icon} Gym`), icon);
    assert.equal(withoutEmoji(`${icon} Gym`), 'Gym');
  }
});
