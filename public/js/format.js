// Formatting helpers. No DOM, so they can be tested in Node.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

// Cents -> "€1,234.56" (a negative amount gets "-€1.00").
export function eur(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const euros = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}€${euros}.${String(abs % 100).padStart(2, '0')}`;
}

function splitMonth(m) {
  const [y, mo] = m.split('-').map(Number);
  return [y, mo];
}

// '2026-11' -> "November 2026"
export function monthName(m) {
  const [y, mo] = splitMonth(m);
  return `${MONTHS[mo - 1]} ${y}`;
}

// '2026-11' -> "Nov 26"
export function monthShort(m) {
  const [y, mo] = splitMonth(m);
  return `${MONTHS[mo - 1].slice(0, 3)} ${String(y % 100).padStart(2, '0')}`;
}

// ('2026-12', 1) -> '2027-01'
export function shiftMonth(m, delta) {
  const [y, mo] = splitMonth(m);
  const index = y * 12 + (mo - 1) + delta;
  const ny = Math.floor(index / 12);
  return `${String(ny).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

// '2026-11-03' -> "3 Nov"
export function dateShort(d) {
  const [, mo, day] = d.split('-').map(Number);
  return `${day} ${MONTHS[mo - 1].slice(0, 3)}`;
}

const pad = (n) => String(n).padStart(2, '0');

// Today as 'YYYY-MM-DD' in the browser's time zone.
export function today(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// The current month as 'YYYY-MM'.
export function currentMonth(now = new Date()) {
  return today(now).slice(0, 7);
}

// One emoji at the very start of a string: a flag (two regional indicators), a keycap
// (1️⃣ #️⃣), or a pictograph with emoji presentation (or followed by U+FE0F) with an optional
// skin tone or tag sequence, joined by U+200D (👨‍👩‍👧). Plain digits, #, © and similar
// symbols without emoji presentation do not match.
// With a skin tone (✌🏽) no U+FE0F is needed, and after U+200D it may be missing too.
const TAGS = '(?:[\\u{E0020}-\\u{E007E}]+\\u{E007F})?';
const UNIT = '(?:\\p{Emoji_Modifier_Base}\\p{Emoji_Modifier}|\\p{Emoji_Presentation}|\\p{Extended_Pictographic}\\uFE0F)' + TAGS;
const JOINED = '\\u200D\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?';
const LEADING_EMOJI = new RegExp(
  `^(?:\\p{Regional_Indicator}{2}|[0-9#*]\\uFE0F?\\u20E3|${UNIT}(?:${JOINED})*)`, 'u');

function leadingEmoji(name) {
  const m = LEADING_EMOJI.exec(name);
  return m ? m[0] : '';
}

// '🛒 Groceries' -> '🛒'; without an emoji -> '🏷️'
export function emoji(name) {
  return leadingEmoji(name) || '🏷️';
}

// '🛒 Groceries' -> 'Groceries'; without an emoji the whole name;
// a name that is only an emoji stays whole, so it is never empty
export function withoutEmoji(name) {
  const icon = leadingEmoji(name);
  if (!icon) return name;
  return name.slice(icon.length).trim() || name;
}
